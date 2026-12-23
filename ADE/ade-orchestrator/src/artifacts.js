/**
 * Task Artifact Management Module (Phase 10.3)
 * Safely persists and retrieves large task artifacts (Git diffs, test logs, contract specs).
 * Enforces strict filesystem confinement to prevent path traversal.
 */

const fs = require('fs');
const path = require('path');
const { saveTaskArtifact, getTaskArtifact, listTaskArtifacts } = require('./db');

const ARTIFACTS_BASE_DIR = path.resolve(__dirname, '..', 'data', 'artifacts');

class ArtifactSecurityError extends Error {
  constructor(message) {
    super(`ARTIFACT SECURITY VIOLATION: ${message}`);
    this.name = 'ArtifactSecurityError';
  }
}

/**
 * Ensures the target artifact directory exists inside data/artifacts/<taskId>.
 */
function getTaskArtifactsDir(taskId) {
  // Disallow path traversal characters in taskId
  if (!taskId || typeof taskId !== 'string' || taskId.includes('..') || taskId.includes('/') || taskId.includes('\\')) {
    throw new ArtifactSecurityError(`Invalid taskId for artifact storage: "${taskId}"`);
  }

  const taskDir = path.join(ARTIFACTS_BASE_DIR, taskId);
  if (!fs.existsSync(taskDir)) {
    fs.mkdirSync(taskDir, { recursive: true });
  }

  return taskDir;
}

/**
 * Validates that an artifact file path strictly resides within the authorized task directory.
 */
function validateArtifactPath(taskDir, targetFilePath) {
  const normTaskDir = path.normalize(taskDir).toLowerCase();
  const normTarget = path.normalize(targetFilePath).toLowerCase();

  if (!normTarget.startsWith(normTaskDir + path.sep) && normTarget !== normTaskDir) {
    throw new ArtifactSecurityError(`Artifact path "${targetFilePath}" escapes authorized task boundary.`);
  }

  return targetFilePath;
}

/**
 * Saves an artifact to disk and records metadata in SQLite.
 *
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} params.artifactType 'diff' | 'test_output' | 'plan' | 'log' | 'report'
 * @param {string} params.name e.g. 'changes.diff'
 * @param {string|Buffer} params.content
 * @param {string} [params.mimeType='text/plain']
 * @returns {object} Artifact reference descriptor
 */
function saveArtifact({ taskId, artifactType, name, content, mimeType = 'text/plain' }) {
  const taskDir = getTaskArtifactsDir(taskId);

  // Reject path traversal attempts in artifact name
  if (!name || typeof name !== 'string' || name.includes('..') || name.includes('/') || name.includes('\\')) {
    throw new ArtifactSecurityError(`Artifact path "${name}" escapes authorized task boundary.`);
  }

  // Sanitize filename
  const safeName = path.basename(name).replace(/[^a-zA-Z0-9_\-\.]/g, '_');
  const filePath = path.join(taskDir, safeName);
  validateArtifactPath(taskDir, filePath);

  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content || '', 'utf8');
  fs.writeFileSync(filePath, buffer);

  const artifactRecord = saveTaskArtifact({
    taskId,
    artifactType,
    name: safeName,
    filePath,
    sizeBytes: buffer.length,
    mimeType
  });

  return {
    id: artifactRecord.id,
    type: artifactType,
    name: safeName,
    path: filePath,
    sizeBytes: buffer.length,
    mimeType
  };
}

/**
 * Retrieves artifact record and raw content with strict validation.
 *
 * @param {string} taskId
 * @param {string} artifactId
 * @returns {{ record: object, content: string }}
 */
function getArtifact(taskId, artifactId) {
  const record = getTaskArtifact(artifactId);
  if (!record || record.taskId !== taskId) {
    return null;
  }

  const taskDir = getTaskArtifactsDir(taskId);
  validateArtifactPath(taskDir, record.filePath);

  if (!fs.existsSync(record.filePath)) {
    return null;
  }

  const content = fs.readFileSync(record.filePath, 'utf8');
  return {
    record,
    content
  };
}

module.exports = {
  saveArtifact,
  getArtifact,
  listTaskArtifacts,
  validateArtifactPath,
  ArtifactSecurityError,
  ARTIFACTS_BASE_DIR
};
