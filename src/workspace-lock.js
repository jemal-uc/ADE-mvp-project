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
}

const defaultWorkspaceLockManager = new WorkspaceLockManager();

module.exports = {
  WorkspaceLockManager,
  defaultWorkspaceLockManager
};
