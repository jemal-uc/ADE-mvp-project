/**
 * Resume Eligibility Evaluator
 * Evaluates whether an interrupted, timed-out, or failed task can safely resume execution.
 * Enforces all 13 safety, boundary, lock, snapshot, and provider checks.
 */

const fs = require('fs');
const path = require('path');
const { getTask, getLatestTaskCheckpoint, getHumanDecisions } = require('./db');
const { defaultWorkspaceRegistry } = require('./workspace-registry');
const { defaultWorkspaceLockManager } = require('./workspace-lock');
const { captureWorkspaceSnapshot, compareSnapshots } = require('./checkpoint-service');
const { AGY_EXE, CODEX_EXE } = require('./config');

const RESUME_ELIGIBILITY_STATUS = {
  AVAILABLE: 'RESUME_AVAILABLE',
  RESUME_AVAILABLE: 'RESUME_AVAILABLE',
  REQUIRES_RECONCILIATION: 'RESUME_REQUIRES_RECONCILIATION',
  RESUME_REQUIRES_RECONCILIATION: 'RESUME_REQUIRES_RECONCILIATION',
  BLOCKED: 'RESUME_BLOCKED',
  RESUME_BLOCKED: 'RESUME_BLOCKED',
  UNSUPPORTED: 'RESUME_UNSUPPORTED',
  RESUME_UNSUPPORTED: 'RESUME_UNSUPPORTED'
};

class ResumeEligibilityEvaluator {
  constructor(options = {}) {
    this.registry = options.registry || defaultWorkspaceRegistry;
    this.lockManager = options.lockManager || defaultWorkspaceLockManager;
  }

  /**
   * Evaluates task resume eligibility across 13 safety and state checks.
   *
   * @param {string|object} taskIdOrTask
   * @param {object} [options]
   * @returns {object} Evaluation outcome
   */
  evaluate(taskIdOrTask, options = {}) {
    const task = typeof taskIdOrTask === 'string' ? getTask(taskIdOrTask) : taskIdOrTask;
    if (!task) {
      return {
        eligibility: RESUME_ELIGIBILITY_STATUS.BLOCKED,
        reasons: [`Task "${taskIdOrTask}" does not exist in persistence.`],
        canResume: false,
        recommendedStrategy: 'CHECKPOINT'
      };
    }

    const reasons = [];
    let eligibility = RESUME_ELIGIBILITY_STATUS.AVAILABLE;
    let recommendedStrategy = 'CHECKPOINT';

    // 1. Task Status & Failure Reason Check
    const RESUMABLE_STATUSES = new Set(['TIMED_OUT', 'INTERRUPTED', 'FAILED', 'CANCELED']);
    const ACTIVE_STATUSES = new Set(['PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVIEWING', 'REVISING']);

    if (task.status === 'COMPLETED') {
      return {
        eligibility: RESUME_ELIGIBILITY_STATUS.UNSUPPORTED,
        reasons: ['Task is already COMPLETED. Resume is not supported for finished tasks.'],
        canResume: false,
        recommendedStrategy: 'CHECKPOINT'
      };
    }

    if (ACTIVE_STATUSES.has(task.status)) {
      return {
        eligibility: RESUME_ELIGIBILITY_STATUS.BLOCKED,
        reasons: [`Task is currently actively running in state "${task.status}". Concurrent resume is prohibited.`],
        canResume: false,
        recommendedStrategy: 'CHECKPOINT'
      };
    }

    if (!RESUMABLE_STATUSES.has(task.status) && task.status !== 'QUEUED') {
      return {
        eligibility: RESUME_ELIGIBILITY_STATUS.UNSUPPORTED,
        reasons: [`Task status "${task.status}" is not eligible for execution resume.`],
        canResume: false,
        recommendedStrategy: 'CHECKPOINT'
      };
    }

    // 2. Authorized Workspace Check
    try {
      this.registry.validateWorkspace(task.workspace);
    } catch (err) {
      reasons.push(`Workspace "${task.workspace}" is not authorized: ${err.message}`);
      eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
    }

    // 3. Canonical Filesystem Containment & Project Root
    const workspaceRoot = path.resolve(task.workspace);
    const projectRoot = task.projectRoots?.projectRoot
      ? path.resolve(task.projectRoots.projectRoot)
      : (task.contract?.projectRoot ? path.resolve(task.contract.projectRoot) : workspaceRoot);

    const rel = path.relative(workspaceRoot, projectRoot);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      reasons.push(`Project root "${projectRoot}" escapes authorized workspace root "${workspaceRoot}".`);
      eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
    }

    // 4. Symlinks & NTFS Junction Safety
    try {
      if (fs.existsSync(projectRoot)) {
        const real = fs.realpathSync(projectRoot);
        const relReal = path.relative(workspaceRoot, real);
        if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
          reasons.push(`Project directory traverses symlink/junction outside authorized workspace boundary.`);
          eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
        }
      }
    } catch (err) {
      reasons.push(`Failed to verify filesystem junction safety: ${err.message}`);
      eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
    }

    // 5. Original Immutable Contract Check & Checkpoint Retrieval
    const latestCheckpoint = options.checkpoint || getLatestTaskCheckpoint(task.id);
    const contract = task.contract || latestCheckpoint?.contract;
    const contractHash = contract?.contractHash || latestCheckpoint?.contractHash;

    if (!contract || (!contractHash && !contract.targetFiles)) {
      reasons.push('Task lacks an immutable contract. Checkpoint continuation requires an established contract.');
      if (eligibility !== RESUME_ELIGIBILITY_STATUS.BLOCKED) {
        eligibility = RESUME_ELIGIBILITY_STATUS.REQUIRES_RECONCILIATION;
      }
    }

    // 6. Project Directory Existence
    const projectDirExists = fs.existsSync(projectRoot);
    if (!projectDirExists) {
      reasons.push(`Project root directory "${projectRoot}" does not exist on disk.`);
      if (eligibility !== RESUME_ELIGIBILITY_STATUS.BLOCKED) {
        eligibility = RESUME_ELIGIBILITY_STATUS.REQUIRES_RECONCILIATION;
      }
    }

    // 7. Checkpoint Snapshot Integrity & 8. External File Modifications
    let drift = null;
    let preservedDeliverables = [];

    if (projectDirExists) {
      const currentSnapshot = captureWorkspaceSnapshot(projectRoot);

      if (latestCheckpoint?.preservedDeliverables && Array.isArray(latestCheckpoint.preservedDeliverables)) {
        preservedDeliverables = latestCheckpoint.preservedDeliverables.filter(f => {
          try {
            return fs.existsSync(path.resolve(projectRoot, f));
          } catch {
            return false;
          }
        });
      } else if (contract?.targetFiles && Array.isArray(contract.targetFiles)) {
        preservedDeliverables = contract.targetFiles.filter(f => {
          try {
            return fs.existsSync(path.resolve(projectRoot, f));
          } catch {
            return false;
          }
        });
      } else {
        preservedDeliverables = Object.keys(currentSnapshot.files || {});
      }

      if (latestCheckpoint?.workspaceSnapshot) {
        drift = compareSnapshots(latestCheckpoint.workspaceSnapshot, currentSnapshot);
        if (drift.modified.length > 0 || drift.deleted.length > 0 || drift.added.length > 0) {
          reasons.push(
            `Filesystem drift detected: ${drift.added.length} files added, ${drift.modified.length} files modified, ${drift.deleted.length} files removed outside ADE since last checkpoint.`
          );
          if (eligibility !== RESUME_ELIGIBILITY_STATUS.BLOCKED) {
            eligibility = RESUME_ELIGIBILITY_STATUS.REQUIRES_RECONCILIATION;
          }
        }
      }
    }

    // 9. Provider Availability Check
    let workerExeExists = fs.existsSync(AGY_EXE);
    if (!workerExeExists && !AGY_EXE.includes('/') && !AGY_EXE.includes('\\')) {
      try {
        const { execSync } = require('child_process');
        execSync(process.platform === 'win32' ? `where "${AGY_EXE}"` : `which "${AGY_EXE}"`, { stdio: 'ignore' });
        workerExeExists = true;
      } catch {}
    }
    if (!workerExeExists) {
      reasons.push(`Implementation worker executable not available on PATH or disk: ${AGY_EXE}`);
      eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
    }

    // 10. Human Review Conflicts Check
    const decisions = getHumanDecisions(task.id);
    if (decisions.length > 0) {
      const lastDecision = decisions[decisions.length - 1];
      if (lastDecision.humanDisposition === 'REJECTED' && !options.override) {
        reasons.push(`Task was rejected by human reviewer (${lastDecision.message}). Explicit override required to resume.`);
        eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
      }
    }

    // 11. Workspace Lock Check
    const currentLock = this.lockManager.getLock(projectRoot);
    if (currentLock && currentLock.taskId !== task.id) {
      reasons.push(`Workspace "${projectRoot}" is currently locked by active task "${currentLock.taskId}".`);
      eligibility = RESUME_ELIGIBILITY_STATUS.BLOCKED;
    }

    // 12. Evaluate Strategy (Native Session vs Checkpoint vs Retry from Validated Plan)
    if (latestCheckpoint?.executionId && latestCheckpoint?.resumeStrategy === 'NATIVE_SESSION') {
      recommendedStrategy = 'NATIVE_SESSION';
    } else if (preservedDeliverables.length === 0) {
      recommendedStrategy = 'RETRY_FROM_VALIDATED_PLAN';
    } else {
      recommendedStrategy = 'CHECKPOINT';
    }

    // 13. Remaining Acceptance Criteria
    const allCriteria = contract?.acceptanceCriteria || task.plan?.acceptanceCriteria || [];
    const pendingCriteria = latestCheckpoint?.pendingCriteria?.length > 0
      ? latestCheckpoint.pendingCriteria
      : allCriteria;

    if (reasons.length === 0) {
      if (recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN') {
        reasons.push('Contract and plan are validated. Zero files were preserved; task is eligible to retry execution from established plan.');
      } else {
        reasons.push('All 13 security, boundary, lock, and snapshot checks satisfied. Task is eligible for resume.');
      }
    }

    // Phase 10.11.2: Reconcile stale stored eligibility in persistence if requested
    if (options.reconcile && task.id && task.resumeEligibility !== eligibility) {
      try {
        const { upsertTask } = require('./db');
        upsertTask({
          id: task.id,
          resumeEligibility: eligibility
        });
      } catch {}
    }

    return {
      taskId: task.id,
      eligibility,
      canResume: eligibility === RESUME_ELIGIBILITY_STATUS.AVAILABLE,
      reasons,
      recommendedStrategy,
      projectRoot,
      workspaceRoot,
      preservedDeliverables,
      pendingCriteria,
      latestCheckpoint: latestCheckpoint || null,
      drift
    };
  }
}

const defaultResumeEligibilityEvaluator = new ResumeEligibilityEvaluator();

module.exports = {
  ResumeEligibilityEvaluator,
  defaultResumeEligibilityEvaluator,
  RESUME_ELIGIBILITY_STATUS
};
