/**
 * Workspace Mutex & Project Lock Manager (Phase 10.10)
 * Prevents concurrent filesystem mutations on the same canonical project root
 * while permitting concurrent read-only queries and inspections.
 */

const path = require('path');

class WorkspaceLockManager {
  constructor() {
    // Map<canonicalProjectRoot, { taskId, operationType, acquiredAt, details }>
    this.locks = new Map();
  }

  /**
   * Normalizes path to lowercase canonical representation for Windows path comparison.
   */
  normalizePath(dirPath) {
    if (!dirPath) return '';
    try {
      return path.resolve(dirPath).toLowerCase();
    } catch {
      return String(dirPath).toLowerCase();
    }
  }

  /**
   * Attempts to acquire an exclusive mutation lock on a project root.
   * Throws an error if another mutating task currently holds the lock.
   */
  acquireMutationLock(projectRoot, taskId, details = {}) {
    if (!projectRoot) {
      throw new Error('Project root is required for workspace locking.');
    }
    const key = this.normalizePath(projectRoot);

    if (this.locks.has(key)) {
      const existing = this.locks.get(key);
      if (existing.taskId !== taskId) {
        // Safe lock handover for continuation child tasks
        const isAuthorizedContinuationChild = Boolean(
          (existing.details?.authorizedChildTaskId && existing.details.authorizedChildTaskId === taskId) ||
          (details.continuationId && existing.taskId === details.continuationId && (!existing.details?.authorizedChildTaskId || existing.details.authorizedChildTaskId === taskId)) ||
          (details.authorizedChildTaskId && existing.taskId === details.continuationId)
        );

        if (isAuthorizedContinuationChild) {
          existing.previousTaskId = existing.taskId;
          existing.taskId = taskId;
          existing.acquiredAt = Date.now();
          existing.details = {
            ...existing.details,
            ...details,
            transferredFrom: existing.previousTaskId,
            transferredAt: Date.now()
          };
          return existing;
        }

        const elapsedSec = Math.round((Date.now() - existing.acquiredAt) / 1000);
        const err = new Error(
          `Conflict: Workspace project root "${projectRoot}" is currently locked by active mutating task "${existing.taskId}" (${elapsedSec}s ago). Concurrent file mutations are prohibited.`
        );
        err.statusCode = 409;
        err.code = 'WORKSPACE_LOCKED';
        err.holderTaskId = existing.taskId;
        throw err;
      }
      // Re-entrant lock for same task
      return existing;
    }

    const lock = {
      projectRoot,
      canonicalKey: key,
      taskId,
      operationType: 'MUTATION',
      acquiredAt: Date.now(),
      details
    };

    this.locks.set(key, lock);
    return lock;
  }

  acquireLock(projectRoot, taskId, details = {}) {
    return this.acquireMutationLock(projectRoot, taskId, typeof details === 'string' ? { reason: details } : details);
  }

  releaseLock(projectRoot, taskId) {
    return this.releaseMutationLock(projectRoot, taskId);
  }

  /**
   * Atomically transfers exclusive lock ownership from an active holder to an authorized new task ID.
   * Prevents unauthorized lock stealing by strictly verifying the current holder identity.
   */
  transferLock(projectRoot, currentHolderTaskId, newTaskId, details = {}) {
    if (!projectRoot) {
      throw new Error('Project root is required for workspace locking.');
    }
    const key = this.normalizePath(projectRoot);
    if (!this.locks.has(key)) {
      const err = new Error(`Cannot transfer lock: Project root "${projectRoot}" is not currently locked.`);
      err.statusCode = 404;
      err.code = 'LOCK_NOT_FOUND';
      throw err;
    }

    const existing = this.locks.get(key);
    if (existing.taskId !== currentHolderTaskId) {
      const err = new Error(
        `Unauthorized lock transfer: Lock on "${projectRoot}" is held by "${existing.taskId}", not "${currentHolderTaskId}".`
      );
      err.statusCode = 403;
      err.code = 'UNAUTHORIZED_LOCK_TRANSFER';
      throw err;
    }

    existing.previousTaskId = existing.taskId;
    existing.taskId = newTaskId;
    existing.acquiredAt = Date.now();
    existing.details = {
      ...existing.details,
      ...details,
      transferredFrom: currentHolderTaskId,
      transferredAt: Date.now()
    };

    return existing;
  }

  /**
   * Releases an exclusive mutation lock held by a task.
   */
  releaseMutationLock(projectRoot, taskId) {
    if (!projectRoot) return false;
    const key = this.normalizePath(projectRoot);
    if (this.locks.has(key)) {
      const existing = this.locks.get(key);
      if (!taskId || existing.taskId === taskId) {
        this.locks.delete(key);
        return true;
      }
    }
    return false;
  }

  /**
   * Releases all locks held by a specific task ID (useful during process cleanup or cancellation).
   */
  releaseAllByTaskId(taskId) {
    let released = 0;
    for (const [key, lock] of this.locks.entries()) {
      if (lock.taskId === taskId) {
        this.locks.delete(key);
        released++;
      }
    }
    return released;
  }

  /**
   * Checks if a project root is currently locked by a mutating task.
   */
  isLocked(projectRoot) {
    if (!projectRoot) return false;
    const key = this.normalizePath(projectRoot);
    return this.locks.has(key);
  }

  /**
   * Alias for isLocked to check active mutation state.
   */
  isMutating(projectRoot) {
    return this.isLocked(projectRoot);
  }

  /**
   * Gets the active task ID holding the mutation lock for a project root.
   */
  getActiveTaskId(projectRoot) {
    const lock = this.getLock(projectRoot);
    return lock ? lock.taskId : null;
  }

  /**
   * Gets lock details for a project root if one exists.
   */
  getLock(projectRoot) {
    if (!projectRoot) return null;
    const key = this.normalizePath(projectRoot);
    return this.locks.get(key) || null;
  }

  /**
   * Reconciles in-memory locks against known active task IDs.
   * Stale locks whose holder task is no longer running are safely evicted.
   */
  reconcileStaleLocks(activeTaskIds = []) {
    const activeSet = new Set(activeTaskIds);
    let evicted = 0;
    for (const [key, lock] of this.locks.entries()) {
      if (!activeSet.has(lock.taskId)) {
        this.locks.delete(key);
        evicted++;
      }
    }
    return evicted;
  }

  /**
   * Safely clears all locks (useful for test isolation or server reset).
   */
  clear() {
    this.locks.clear();
  }
}

const defaultWorkspaceLockManager = new WorkspaceLockManager();

module.exports = {
  WorkspaceLockManager,
  defaultWorkspaceLockManager
};
