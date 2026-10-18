/**
 * Safe Revalidation Coordinator (Phase 10.11.3)
 * Orchestrates read-only revalidation of existing tasks and deliverables.
 * Executes validation only without invoking planner or worker agents.
 * Verifies single-use tokens, acquires locks, persists canonical validation runs,
 * and updates verification assessments without rewriting historical records.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getTask, upsertTask, insertValidationRun, getValidationRuns, createRevalidationConfirmationToken, verifyAndConsumeRevalidationToken, getLatestValidationPolicy, insertValidationPolicy } = require('../db');
const { defaultWorkspaceRegistry } = require('../workspace-registry');
const { WorkspaceLockManager, defaultWorkspaceLockManager } = require('../workspace-lock');
const { executeHtmlValidation, executeTestStrategy } = require('../testing');
const { defaultValidationRouter } = require('./index');
const { createValidationResult, VALIDATION_CLASSIFICATIONS } = require('./result-model');
const { resolveEffectiveValidationPolicy, EFFECTIVE_STRATEGIES } = require('./policy');
const { defaultCompletionGateEvaluator } = require('../completion-gate');
const { recordEvent, EVENT_CLASSES } = require('../events');

class RevalidationCoordinator {
  constructor(options = {}) {
    this.registry = options.registry || defaultWorkspaceRegistry;
    this.lockManager = options.lockManager || defaultWorkspaceLockManager;
    this.gateEvaluator = options.gateEvaluator || defaultCompletionGateEvaluator;
  }

  /**
   * Helper to capture a SHA256 snapshot of project target deliverables.
   */
  captureArtifactSnapshot(projectRoot, targetFiles = []) {
    const fileHashes = {};
    for (const relFile of targetFiles) {
      try {
        const fullPath = path.resolve(projectRoot, relFile);
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          const content = fs.readFileSync(fullPath);
          fileHashes[relFile] = crypto.createHash('sha256').update(content).digest('hex');
        } else {
          fileHashes[relFile] = null;
        }
      } catch {
        fileHashes[relFile] = null;
      }
    }
    const combined = Object.entries(fileHashes).sort().map(([k, v]) => `${k}:${v}`).join('|');
    const snapshotHash = crypto.createHash('sha256').update(combined).digest('hex');
    return {
      snapshotHash,
      fileHashes,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Phase 1: Previews revalidation, verifies workspace security, and issues a single-use token.
   *
   * @param {string} taskId
   * @param {object} [options]
   * @returns {Promise<object>} Preview descriptor
   */
  async previewRevalidation(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.code = 'TASK_NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }

    const contract = task.contract || {};
    const workspaceRoot = path.resolve(task.workspace);

    // 1. Authorized Workspace Boundary Check
    try {
      this.registry.validateWorkspace(workspaceRoot);
    } catch (err) {
      const authErr = new Error(`Workspace boundary validation failed: ${err.message}`);
      authErr.code = 'WORKSPACE_NOT_AUTHORIZED';
      authErr.statusCode = 403;
      throw authErr;
    }

    // 2. Project Root Containment Check
    const projectRoot = contract.projectRoot ? path.resolve(contract.projectRoot) : workspaceRoot;
    const rel = path.relative(workspaceRoot, projectRoot);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      const secErr = new Error(`Project root escapes authorized workspace sandbox: ${projectRoot}`);
      secErr.code = 'SANDBOX_VIOLATION';
      secErr.statusCode = 403;
      throw secErr;
    }

    // 3. Symlink / NTFS Junction Safety
    if (fs.existsSync(projectRoot)) {
      const real = fs.realpathSync(projectRoot);
      const relReal = path.relative(workspaceRoot, real);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        const juncErr = new Error(`Symlink or junction points outside authorized workspace boundary.`);
        juncErr.code = 'SANDBOX_JUNCTION_VIOLATION';
        juncErr.statusCode = 403;
        throw juncErr;
      }
    }

    // 4. Concurrency Check: Verify workspace is not currently locked by an active worker mutation
    const currentLock = this.lockManager.getLock(projectRoot);
    if (currentLock && currentLock.taskId !== taskId) {
      const lockErr = new Error(`Workspace is currently locked by active task "${currentLock.taskId}". Revalidation cannot run concurrently with worker mutations.`);
      lockErr.code = 'WORKSPACE_LOCKED';
      lockErr.statusCode = 409;
      throw lockErr;
    }

    // 5. Target Deliverables & Artifact Snapshot
    const targetFiles = contract.targetFiles || (task.plan?.targetFiles || []);
    const artifactSnapshot = this.captureArtifactSnapshot(projectRoot, targetFiles);

    // 6. Resolve Effective Validation Policy
    let policy = resolveEffectiveValidationPolicy(task, contract, options);

    // If caller explicitly requested a policy switch (e.g. options.adoptStrategy)
    if (options.targetStrategy) {
      policy.effectiveStrategy = options.targetStrategy;
    }

    // Formulate preview checks
    const plannedChecks = [];
    if (policy.effectiveStrategy === EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION) {
      plannedChecks.push('Validate HTML5 document structure (<!DOCTYPE html>, <html>, <head>, <body>)');
      plannedChecks.push('Validate responsive viewport meta tag configuration');
      plannedChecks.push('Inspect and verify local asset references (styles, scripts, images)');
      plannedChecks.push('Check internal anchor fragment link targets (#id)');
      plannedChecks.push('Check semantic headings and language attribute');
      plannedChecks.push('Verify inline JavaScript and linked script syntax');
    } else if (policy.effectiveStrategy === EFFECTIVE_STRATEGIES.NPM_TEST) {
      plannedChecks.push(`Execute configured test command: ${policy.originalCommand || 'npm test'}`);
    } else {
      plannedChecks.push(`Execute specialized validation adapter for profile: ${contract.projectProfile || 'custom'}`);
    }

    // 7. Generate single-use confirmation token
    const tokenRecord = createRevalidationConfirmationToken({
      taskId,
      policyId: policy.policyId || null,
      artifactSnapshotHash: artifactSnapshot.snapshotHash,
      budgetMs: options.budgetMs || 60000,
      ttlMs: options.ttlMs || 15 * 60 * 1000
    });

    const tokenStr = typeof tokenRecord === 'string' ? tokenRecord : tokenRecord.token;

    return {
      ok: true,
      success: true,
      canRevalidate: true,
      taskId,
      projectRoot,
      targetFiles,
      fileHashes: artifactSnapshot.fileHashes,
      artifactSnapshotHash: artifactSnapshot.snapshotHash,
      policy,
      plannedChecks,
      revalidationToken: tokenStr,
      confirmationToken: tokenStr,
      token: tokenStr,
      readOnlyGuarantees: {
        invokesWorker: false,
        invokesPlanner: false,
        modifiesFiles: false
      },
      expiresAt: tokenRecord.expiresAt || new Date(Date.now() + 900000).toISOString(),
      instructions: 'Review planned verification checks and confirm to execute read-only revalidation without modifying workspace files.'
    };
  }

  /**
   * Phase 2: Verifies single-use token, acquires lock, executes validation only, and updates assessment.
   *
   * @param {string} taskId
   * @param {string} token
   * @param {object} [options]
   * @returns {Promise<object>} Outcome
   */
  async confirmRevalidation(taskId, token, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.code = 'TASK_NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }

    // 1. Atomically consume single-use token
    const tokenData = verifyAndConsumeRevalidationToken(token, taskId);
    if (!tokenData || !tokenData.valid) {
      const err = new Error(tokenData?.message || `Revalidation token invalid: ${tokenData?.reason || 'INVALID_TOKEN'}`);
      err.code = tokenData?.reason || 'INVALID_REVALIDATION_TOKEN';
      err.statusCode = tokenData?.reason === 'TOKEN_ALREADY_USED' ? 409 : 400;
      throw err;
    }

    const contract = task.contract || {};
    const workspaceRoot = path.resolve(task.workspace);
    const projectRoot = contract.projectRoot ? path.resolve(contract.projectRoot) : workspaceRoot;

    // 2. Acquire lock for validation
    this.lockManager.acquireMutationLock(projectRoot, taskId, {
      operation: 'REVALIDATION',
      token,
      timestamp: Date.now()
    });

    const startTime = Date.now();
    try {
      // 3. Verify Artifact Snapshot (detect drift)
      const targetFiles = contract.targetFiles || (task.plan?.targetFiles || []);
      const currentSnapshot = this.captureArtifactSnapshot(projectRoot, targetFiles);
      if (tokenData.artifactSnapshotHash && tokenData.artifactSnapshotHash !== currentSnapshot.snapshotHash) {
        // Files changed between preview and confirm
        recordEvent({
          taskId,
          eventType: EVENT_CLASSES.SYSTEM_EVENT,
          senderAgentId: 'validator',
          senderRole: 'system',
          recipientAgentId: 'orchestrator',
          recipientRole: 'coordinator',
          contractHash: contract.contractHash,
          message: 'Filesystem drift detected between revalidation preview and execution.',
          executionStage: 'REVALIDATING'
        });
      }

      // 4. Resolve or Apply Validation Policy
      let policy = resolveEffectiveValidationPolicy(task, contract, options);

      // If policy switch was authorized in preview
      if (options.adoptStrategy && options.adoptStrategy !== policy.effectiveStrategy) {
        policy = insertValidationPolicy({
          taskId,
          version: (policy.version || 1) + 1,
          originalCommand: task.testCmd || 'npm test',
          effectiveStrategy: options.adoptStrategy,
          provenance: policy.provenance,
          userAuthorized: true,
          changeRationale: options.changeRationale || 'Adopted project-appropriate validation policy via revalidation confirmation.',
          contractHash: contract.contractHash,
          artifactSnapshotHash: currentSnapshot.snapshotHash
        });
      }

      // 5. Execute Validation Only (READ-ONLY)
      let testResult = null;
      if (policy.effectiveStrategy === EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION) {
        testResult = await executeHtmlValidation(projectRoot, targetFiles, {
          projectProfile: 'web-static-html',
          userIntent: task.userIntent
        });
      } else if (policy.effectiveStrategy === EFFECTIVE_STRATEGIES.NPM_TEST) {
        testResult = await executeTestStrategy(projectRoot, contract, policy.originalCommand || 'npm test', {
          timeoutMs: tokenData.budgetMs || 60000,
          projectProfile: contract.projectProfile
        });
      } else {
        testResult = await executeHtmlValidation(projectRoot, targetFiles, {
          projectProfile: contract.projectProfile,
          userIntent: task.userIntent
        });
      }

      const durationMs = Date.now() - startTime;

      // 6. Build Canonical Validation Result
      let classification = VALIDATION_CLASSIFICATIONS.FAILED;
      if (testResult.passed) {
        classification = VALIDATION_CLASSIFICATIONS.PASSED;
      } else if (testResult.status === 'TEST_ENVIRONMENT_ERROR') {
        classification = VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR;
      } else if (testResult.status === 'TEST_NOT_CONFIGURED') {
        classification = VALIDATION_CLASSIFICATIONS.SKIPPED_NOT_APPLICABLE;
      }

      const runRecord = createValidationResult({
        taskId,
        attemptId: task.currentAttemptId || null,
        strategy: policy.effectiveStrategy,
        command: testResult.command || policy.effectiveStrategy,
        exitCode: testResult.exitCode !== undefined ? testResult.exitCode : (testResult.passed ? 0 : 1),
        durationMs,
        resultClassification: classification,
        isMandatory: true,
        output: testResult.output || '',
        artifactSnapshotHash: currentSnapshot.snapshotHash,
        failureReason: testResult.passed ? null : (testResult.output ? testResult.output.slice(0, 200) : 'Validation failed'),
        relevantCriteria: contract.acceptanceCriteria || [],
        runnerIdentity: 'RevalidationCoordinator',
        startedAt: new Date(startTime).toISOString(),
        completedAt: new Date().toISOString()
      });

      // 7. Persist Validation Run to SQLite
      insertValidationRun(runRecord);

      // 8. Re-evaluate Completion Gate with New Evidence
      const allRuns = getValidationRuns(taskId);
      const evalOutcome = this.gateEvaluator.evaluate({
        task,
        contract,
        testResults: testResult,
        validationRuns: allRuns,
        analystVerification: task.analystVerification,
        qaReview: task.review,
        evidenceManifest: task.evidenceManifest,
        scope: task.scope
      });

      // 9. Update Task Record with New Assessment & Latest Results (Preserve task.status)
      upsertTask({
        id: taskId,
        testResults: testResult,
        verificationAssessment: evalOutcome.verificationAssessment,
        validationPolicyId: policy.id || policy.policyId || null
      });

      // 10. Record Inter-Agent Event
      recordEvent({
        taskId,
        eventType: EVENT_CLASSES.SYSTEM_EVENT,
        senderAgentId: 'validator',
        senderRole: 'system',
        recipientAgentId: 'all',
        recipientRole: 'all',
        contractHash: contract.contractHash,
        message: `Task revalidated (${policy.effectiveStrategy}): Result ${classification} (Exit: ${runRecord.exitCode}, Verification: ${evalOutcome.verificationAssessment.status})`,
        payload: {
          validationRunId: runRecord.id,
          strategy: policy.effectiveStrategy,
          classification,
          assessment: evalOutcome.verificationAssessment
        },
        executionStage: 'REVALIDATED'
      });

      return {
        ok: true,
        success: true,
        taskId,
        run: runRecord,
        validationRun: runRecord,
        assessment: evalOutcome.verificationAssessment,
        verificationAssessment: evalOutcome.verificationAssessment,
        gateStatus: evalOutcome.gateStatus,
        policy
      };
    } finally {
      // Ensure lock is released in success, failure, or exception paths
      this.lockManager.releaseMutationLock(projectRoot, taskId);
    }
  }
}

const defaultRevalidationCoordinator = new RevalidationCoordinator();

module.exports = {
  RevalidationCoordinator,
  defaultRevalidationCoordinator
};
