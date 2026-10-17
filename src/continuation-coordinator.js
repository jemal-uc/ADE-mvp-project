/**
 * Continuation Coordinator (Phase 10.10)
 * Orchestrates scoped task revisions, linked follow-up features, and persistent continuations.
 *
 * Invariants:
 * 1. Resumes work against the existing project root WITHOUT wiping, clearing, or regenerating it.
 * 2. Requires explicit user confirmation via a short-lived confirmation token.
 * 3. Enforces single-mutating-execution project mutex via WorkspaceLockManager.
 * 4. Preserves the original parent task's historical records completely.
 * 5. Links child tasks via `task_continuations` and `parent_task_id`.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  getTask,
  upsertTask,
  createTaskContinuation,
  getTaskContinuation,
  getTaskContinuationByToken,
  updateTaskContinuation,
  listTaskContinuations,
  createTaskCheckpoint,
  addTaskEvent
} = require('./db');
const { validateWorkspace } = require('./security');
const { defaultWorkspaceLockManager } = require('./workspace-lock');
const { takeWorkspaceSnapshot } = require('./scope');
const { recordInterAgentEvent, eventBus, EVENT_CLASSES } = require('./events');
const { isTerminalState } = require('./state-machine');

class ContinuationCoordinator {
  constructor(engine, lockManager = defaultWorkspaceLockManager) {
    this.engine = engine;
    this.lockManager = lockManager;
  }

  /**
   * Resolves verified parent lineage by traversing backwards along parentTaskId chains.
   * Extracts verified projectRoots and projectIntelligence from ancestor tasks,
   * avoiding loss of project identity or degradation to generic-polyglot.
   */
  resolveVerifiedParentLineage(startTaskId) {
    let currId = startTaskId;
    const visited = new Set();
    const lineage = [];

    while (currId && !visited.has(currId)) {
      visited.add(currId);
      const t = getTask(currId);
      if (!t) break;
      lineage.push(t);
      if (!t.parentTaskId) break;
      currId = t.parentTaskId;
    }

    let verifiedProjectRoots = null;
    let verifiedProjectIntelligence = null;
    let verifiedWorkspace = null;
    let verifiedUserIntent = null;

    // Search from root ancestor forward to direct parent
    for (let i = lineage.length - 1; i >= 0; i--) {
      const t = lineage[i];
      if (t.projectRoots?.projectRoot && fs.existsSync(t.projectRoots.projectRoot)) {
        verifiedProjectRoots = t.projectRoots;
      }
      if (t.projectIntelligence && t.projectIntelligence.primaryLanguage !== 'unknown' && t.projectIntelligence.profileId !== 'generic-polyglot') {
        verifiedProjectIntelligence = t.projectIntelligence;
      }
      if (t.workspace) {
        verifiedWorkspace = t.workspace;
      }
      if (t.userIntent && t.userIntent.frameworks?.length > 0) {
        verifiedUserIntent = t.userIntent;
      }
    }

    const directParent = lineage[0] || null;
    return {
      directParent,
      rootTask: lineage[lineage.length - 1] || null,
      projectRoots: verifiedProjectRoots || directParent?.projectRoots || null,
      projectIntelligence: verifiedProjectIntelligence || directParent?.projectIntelligence || null,
      userIntent: verifiedUserIntent || directParent?.userIntent || null,
      workspace: verifiedWorkspace || directParent?.workspace || null,
      depth: lineage.length
    };
  }

  /**
   * Previews a scoped continuation plan for user review.
   * Does NOT mutate files.
   */
  async previewRevision(parentTaskId, userInstructions, options = {}) {
    const lineage = this.resolveVerifiedParentLineage(parentTaskId);
    const parentTask = lineage.directParent;
    if (!parentTask) {
      throw new Error(`Parent task "${parentTaskId}" not found.`);
    }

    if (!userInstructions || typeof userInstructions !== 'string' || !userInstructions.trim()) {
      throw new Error('Revision instructions must be a non-empty string.');
    }

    // 1. Revalidate workspace authorization
    const validatedWorkspace = validateWorkspace(lineage.workspace || parentTask.workspace);

    // 2. Resolve project root
    const projectRoot = lineage.projectRoots?.projectRoot || parentTask.projectRoots?.projectRoot || validatedWorkspace;
    if (!fs.existsSync(projectRoot)) {
      throw new Error(`Project root directory does not exist on disk: ${projectRoot}`);
    }

    // 3. Establish baseline snapshot of existing project files
    const snapshot = takeWorkspaceSnapshot(projectRoot);

    // 4. Derive scoped target files based on user instruction and parent contract
    const parentTargetFiles = parentTask.contract?.targetFiles || [];
    let scopedTargetFiles = [...parentTargetFiles];

    const lower = userInstructions.toLowerCase();
    if (lower.includes('css') || lower.includes('style') || lower.includes('layout') || lower.includes('responsive')) {
      const cssCandidates = Object.keys(snapshot.files || {}).filter(f => f.endsWith('.css'));
      if (cssCandidates.length > 0) {
        scopedTargetFiles = cssCandidates;
      }
    }

    // 5. Build scoped plan
    const scopedPlan = {
      parentTaskId,
      projectRoot,
      targetFiles: scopedTargetFiles,
      userInstructions: userInstructions.trim(),
      technicalApproach: `Continuation of task ${parentTaskId}: Focus specifically on requested adjustments (${scopedTargetFiles.join(', ')}) without regenerating the project.`,
      acceptanceCriteria: [
        `Address user revision instruction: "${userInstructions.trim()}"`,
        `Preserve existing project architecture and functioning deliverables in ${projectRoot}`,
        `Ensure modified files (${scopedTargetFiles.join(', ')}) pass syntax and project validation`
      ],
      baselineFileCount: snapshot.fileCount
    };

    // 6. Generate confirmation token with 15-minute TTL
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const continuationRecord = createTaskContinuation({
      parentTaskId,
      continuationType: options.isFollowUp ? 'FOLLOW_UP_FEATURE' : 'REVISION',
      status: options.status || 'PENDING_CONFIRMATION',
      confirmationToken: token,
      confirmationExpiresAt: expiresAt,
      revisionBudget: options.revisionBudget || 2,
      scopedPlan
    });

    // 7. Save checkpoint of the baseline state
    createTaskCheckpoint({
      taskId: parentTaskId,
      projectRoot,
      contractHash: parentTask.contract?.contractHash || null,
      workspaceSnapshot: snapshot,
      evidenceReference: `Continuation preview: ${continuationRecord.id}`
    });

    return {
      success: true,
      continuationId: continuationRecord.id,
      confirmationToken: token,
      expiresAt,
      scopedPlan,
      reusedProjectRoot: projectRoot,
      existingFilesCount: snapshot.fileCount
    };
  }

  /**
   * Confirms and launches execution of a previewed continuation.
   */
  async confirmRevision(token, options = {}) {
    if (!token || typeof token !== 'string') {
      throw new Error('Confirmation token is required.');
    }

    const continuation = getTaskContinuationByToken(token);
    if (!continuation) {
      const err = new Error('Invalid or non-existent confirmation token.');
      err.statusCode = 404;
      err.code = 'INVALID_TOKEN';
      throw err;
    }

    if (continuation.status !== 'PENDING_CONFIRMATION' && continuation.status !== 'AWAITING_CONFIRMATION') {
      const err = new Error(`Continuation is not awaiting confirmation (Current status: ${continuation.status}).`);
      err.statusCode = 409;
      err.code = 'INVALID_STATE';
      throw err;
    }

    if (new Date(continuation.confirmationExpiresAt).getTime() < Date.now()) {
      updateTaskContinuation(continuation.id, { status: 'EXPIRED' });
      const err = new Error('Confirmation token has expired. Please request a new revision preview.');
      err.statusCode = 410;
      err.code = 'EXPIRED_TOKEN';
      throw err;
    }

    const lineage = this.resolveVerifiedParentLineage(continuation.parentTaskId);
    const parentTask = lineage.directParent;
    if (!parentTask) {
      throw new Error(`Parent task "${continuation.parentTaskId}" not found.`);
    }

    validateWorkspace(lineage.workspace || parentTask.workspace);
    const projectRoot = continuation.scopedPlan?.projectRoot || lineage.projectRoots?.projectRoot || parentTask.workspace;

    // 1. Generate child task ID first to authorize lock transfer
    const childTaskId = `TASK-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    // 2. Acquire exclusive workspace mutation lock under continuation.id with authorizedChildTaskId
    this.lockManager.acquireMutationLock(projectRoot, continuation.id, {
      parentTaskId: parentTask.id,
      continuationId: continuation.id,
      authorizedChildTaskId: childTaskId,
      targetFiles: continuation.scopedPlan?.targetFiles
    });

    // 3. Atomically transfer lock ownership from continuation.id to childTaskId
    this.lockManager.transferLock(projectRoot, continuation.id, childTaskId, {
      continuationId: continuation.id,
      parentTaskId: parentTask.id,
      authorizedChildTaskId: childTaskId
    });

    // 4. Update continuation record to ACTIVE with child task ID
    updateTaskContinuation(continuation.id, {
      status: 'ACTIVE',
      childTaskId
    });

    // 5. Create child task inheriting parent's verified project roots & intelligence without wiping folder
    const childPrompt = `${continuation.scopedPlan?.userInstructions} (Continuation of ${parentTask.id})`;
    const childTask = this.engine.createTask({
      taskId: childTaskId,
      task: childPrompt,
      workspace: lineage.workspace || parentTask.workspace,
      testCmd: parentTask.testCmd,
      roles: parentTask.roles,
      timeouts: parentTask.timeouts,
      maxRevisions: continuation.revisionBudget || 2,
      projectRoots: lineage.projectRoots || parentTask.projectRoots,
      projectIntelligence: lineage.projectIntelligence || parentTask.projectIntelligence,
      userIntent: lineage.userIntent || parentTask.userIntent,
      parentTaskId: parentTask.id,
      continuationId: continuation.id
    });

    // Ensure child task references parent, continuation, and verified project roots in DB
    upsertTask({
      id: childTaskId,
      prompt: childPrompt,
      workspace: lineage.workspace || parentTask.workspace,
      parentTaskId: parentTask.id,
      continuationId: continuation.id,
      projectRoots: lineage.projectRoots || parentTask.projectRoots,
      projectIntelligence: lineage.projectIntelligence || parentTask.projectIntelligence
    });

    // Link parent task continuation
    upsertTask({
      id: parentTask.id,
      continuationId: continuation.id
    });

    const eventMsg = `Revision continuation confirmed by user. Spawned linked child task "${childTaskId}" against existing project root.`;
    addTaskEvent(parentTask.id, 'CONTINUATION_CONFIRMED', eventMsg, {
      childTaskId,
      continuationId: continuation.id
    });

    try {
      recordInterAgentEvent({
        taskId: parentTask.id,
        eventType: EVENT_CLASSES.CONTINUATION_EVENT,
        senderAgentId: 'orchestrator',
        senderRole: 'coordinator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: eventMsg,
        payload: {
          continuationId: continuation.id,
          childTaskId,
          scopedPlan: continuation.scopedPlan
        },
        executionStage: 'CONTINUATION'
      });
    } catch {}

    const dispatchExecution = () => {
      if (typeof this.engine?.executeTask === 'function') {
        return this.engine.executeTask(childTaskId, { maxRevisions: continuation.revisionBudget })
          .then((completed) => {
            updateTaskContinuation(continuation.id, { status: completed?.status || 'COMPLETED' });
            this.lockManager.releaseMutationLock(projectRoot, childTaskId);
            this.lockManager.releaseMutationLock(projectRoot, continuation.id);
            return completed;
          })
          .catch((err) => {
            updateTaskContinuation(continuation.id, { status: 'FAILED' });
            // Ensure child task does not remain stranded in QUEUED
            const childCurrent = getTask(childTaskId);
            if (childCurrent && (childCurrent.status === 'QUEUED' || !isTerminalState(childCurrent.status))) {
              upsertTask({
                id: childTaskId,
                status: 'FAILED',
                error: { code: 'EXECUTION_DISPATCH_FAILED', message: err.message },
                completedAt: new Date().toISOString()
              });
              addTaskEvent(childTaskId, 'FAILED', `Child task dispatch failed: ${err.message}`, { error: err.message });
            }
            this.lockManager.releaseMutationLock(projectRoot, childTaskId);
            this.lockManager.releaseMutationLock(projectRoot, continuation.id);
            throw err;
          });
      }
      return Promise.resolve(null);
    };

    // Asynchronously kick off child task execution
    if (options.async !== false) {
      setImmediate(() => {
        dispatchExecution().catch(() => {});
      });

      return {
        success: true,
        continuationId: continuation.id,
        status: 'ACTIVE',
        parentTaskId: parentTask.id,
        childTaskId,
        childTask
      };
    } else {
      try {
        const completed = await dispatchExecution();
        return {
          success: true,
          continuationId: continuation.id,
          status: completed?.status || 'COMPLETED',
          parentTaskId: parentTask.id,
          childTaskId,
          childTask: completed
        };
      } catch (err) {
        throw err;
      }
    }
  }

  /**
   * Cancels a pending or active continuation.
   */
  cancelContinuation(continuationIdOrToken) {
    let continuation = getTaskContinuation(continuationIdOrToken);
    if (!continuation) {
      continuation = getTaskContinuationByToken(continuationIdOrToken);
    }
    if (!continuation) {
      throw new Error(`Continuation "${continuationIdOrToken}" not found.`);
    }

    updateTaskContinuation(continuation.id, { status: 'CANCELLED' });

    const parentTask = getTask(continuation.parentTaskId);
    const projectRoot = continuation.scopedPlan?.projectRoot || parentTask?.workspace;
    if (projectRoot) {
      this.lockManager.releaseMutationLock(projectRoot, continuation.id);
      if (continuation.childTaskId) {
        this.lockManager.releaseMutationLock(projectRoot, continuation.childTaskId);
      }
    }

    if (continuation.childTaskId) {
      try {
        this.engine.cancelTask(continuation.childTaskId, 'Continuation cancelled by user.');
      } catch {}
    }

    return {
      success: true,
      continuationId: continuation.id,
      status: 'CANCELLED'
    };
  }

  /**
   * Retrieves continuation history for a parent task.
   */
  getContinuations(parentTaskId) {
    const parentTask = getTask(parentTaskId);
    if (!parentTask) {
      throw new Error(`Task "${parentTaskId}" not found.`);
    }
    const list = listTaskContinuations(parentTaskId);
    return {
      parentTaskId,
      count: list.length,
      continuations: list
    };
  }
}

module.exports = {
  ContinuationCoordinator
};
