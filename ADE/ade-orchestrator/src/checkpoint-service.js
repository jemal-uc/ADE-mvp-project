/**
 * Checkpoint Service
 * Manages atomic snapshot capture, file hashing, checkpoint persistence,
 * artifact cataloging, and filesystem drift comparison.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createTaskCheckpoint, getTaskCheckpoint, getLatestTaskCheckpoint, listTaskCheckpoints } = require('./db');

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  'dist',
  'build',
  '.orchestrator',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'tmp',
  'temp'
]);

/**
 * Computes sha256 hash of a file on disk.
 */
function computeFileHash(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buffer).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Scans a directory recursively (excluding dependency/build dirs) and builds a file snapshot with hashes.
 *
 * @param {string} rootDir Canonical directory path
 * @returns {{ timestamp: string, fileCount: number, files: Object.<string, { size: number, hash: string, mtime: string }> }}
 */
function captureWorkspaceSnapshot(rootDir) {
  const result = {
    timestamp: new Date().toISOString(),
    fileCount: 0,
    files: {}
  };

  if (!rootDir || !fs.existsSync(rootDir)) {
    return result;
  }

  function walk(currentDir) {
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env') {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
      }
      if (EXCLUDED_DIRS.has(entry.name)) continue;

      const fullPath = path.join(currentDir, entry.name);
      const relativePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

      try {
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.isFile()) {
          const stat = fs.statSync(fullPath);
          const hash = computeFileHash(fullPath);
          result.files[relativePath] = {
            size: stat.size,
            hash,
            sha256: hash,
            mtime: stat.mtime.toISOString()
          };
          result.fileCount++;
        }
      } catch {}
    }
  }

  walk(rootDir);
  return result;
}

/**
 * Compares two snapshots to detect changes (added, modified, deleted).
 *
 * @param {object} baselineSnapshot
 * @param {object} currentSnapshot
 * @returns {{ added: string[], modified: string[], deleted: string[], hasChanges: boolean }}
 */
function compareSnapshots(baselineSnapshot, currentSnapshot) {
  const baseFiles = baselineSnapshot?.files || {};
  const currFiles = currentSnapshot?.files || {};

  const added = [];
  const modified = [];
  const deleted = [];

  for (const [relPath, info] of Object.entries(currFiles)) {
    if (!baseFiles[relPath]) {
      added.push(relPath);
    } else if (baseFiles[relPath].hash !== info.hash) {
      modified.push(relPath);
    }
  }

  for (const relPath of Object.keys(baseFiles)) {
    if (!currFiles[relPath]) {
      deleted.push(relPath);
    }
  }

  return {
    added,
    modified,
    deleted,
    hasChanges: added.length > 0 || modified.length > 0 || deleted.length > 0
  };
}

/**
 * Creates and persists a durable execution checkpoint.
 */
function saveExecutionCheckpoint(params) {
  const {
    taskId,
    attemptId = null,
    checkpointType = 'STAGE_BOUNDARY',
    stage = 'IMPLEMENTING',
    projectRoot,
    workspaceRoot = null,
    intentHash = null,
    contractHash = null,
    contract = null,
    artifacts = [],
    lastMilestone = null,
    pendingCriteria = [],
    verifiedOutput = null,
    resumeStrategy = 'CHECKPOINT',
    resumeEligibility = 'RESUME_AVAILABLE',
    eligibilityReasons = [],
    evidenceReference = null
  } = params;

  const snapshot = captureWorkspaceSnapshot(projectRoot);

  return createTaskCheckpoint({
    taskId,
    attemptId,
    checkpointType,
    stage,
    projectRoot,
    workspaceRoot,
    intentHash,
    contractHash,
    workspaceSnapshot: snapshot,
    artifacts,
    lastMilestone,
    pendingCriteria: pendingCriteria.length > 0 ? pendingCriteria : (contract?.acceptanceCriteria || []),
    verifiedOutput,
    resumeStrategy,
    resumeEligibility,
    eligibilityReasons,
    evidenceReference
  });
}

module.exports = {
  captureWorkspaceSnapshot,
  compareSnapshots,
  computeFileHash,
  saveExecutionCheckpoint,
  getTaskCheckpoint,
  getLatestTaskCheckpoint,
  listTaskCheckpoints,
  EXCLUDED_DIRS
};
