/**
 * Canonical Validation Result Model (Phase 10.11.3)
 * Provides the authoritative, standardized validation schema across all ADE test runners and adapters.
 */

const crypto = require('crypto');

const VALIDATION_CLASSIFICATIONS = {
  PASSED: 'PASSED',
  FAILED: 'FAILED',
  TEST_ENVIRONMENT_ERROR: 'TEST_ENVIRONMENT_ERROR',
  NOT_EXECUTED: 'NOT_EXECUTED',
  BLOCKED: 'BLOCKED',
  SKIPPED_NOT_APPLICABLE: 'SKIPPED_NOT_APPLICABLE',
  UNKNOWN: 'UNKNOWN'
};

/**
 * Creates a standardized, canonical ValidationResult object.
 *
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} [params.attemptId]
 * @param {string} [params.runId]
 * @param {string} params.strategy
 * @param {string} params.command
 * @param {number} [params.exitCode=0]
 * @param {number} [params.durationMs=0]
 * @param {string} params.resultClassification
 * @param {boolean} [params.isMandatory=true]
 * @param {object|string} [params.executionEnvironment]
 * @param {string[]} [params.evidenceReferences=[]]
 * @param {string} [params.failureReason=null]
 * @param {string} [params.artifactSnapshotHash=null]
 * @param {string} [params.output='']
 * @param {string[]} [params.relevantCriteria=[]]
 * @param {string} [params.runnerIdentity='automated_validator']
 * @param {string} [params.startedAt]
 * @param {string} [params.completedAt]
 * @returns {object} Canonical ValidationResult
 */
function createValidationResult(params) {
  const now = new Date().toISOString();
  const id = `VRUN-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const runId = params.runId || id;

  // Normalize classification
  let classification = params.resultClassification || params.classification;
  if (!classification) {
    if (params.passed === true) {
      classification = VALIDATION_CLASSIFICATIONS.PASSED;
    } else {
      classification = VALIDATION_CLASSIFICATIONS.UNKNOWN;
    }
  }
  if (classification === 'TEST_PASSED' || classification === 'passed') classification = VALIDATION_CLASSIFICATIONS.PASSED;
  if (classification === 'TEST_FAILED' || classification === 'failed') classification = VALIDATION_CLASSIFICATIONS.FAILED;
  if (classification === 'ENVIRONMENT_ERROR' || classification === 'TEST_ENVIRONMENT_ERROR') {
    classification = VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR;
  }
  if (classification === 'TEST_NOT_CONFIGURED' || classification === 'not_configured') {
    classification = VALIDATION_CLASSIFICATIONS.SKIPPED_NOT_APPLICABLE;
  }

  // Ensure passed status strictly adheres to requirements
  // Note: SKIPPED_NOT_APPLICABLE is NOT passed; NOT_EXECUTED is NOT passed
  const isPassed = classification === VALIDATION_CLASSIFICATIONS.PASSED;

  return {
    id,
    taskId: params.taskId,
    attemptId: params.attemptId || null,
    runId,
    strategy: params.strategy || 'unknown_strategy',
    command: params.command || 'none',
    exitCode: typeof params.exitCode === 'number' ? params.exitCode : (isPassed ? 0 : 1),
    durationMs: typeof params.durationMs === 'number' ? params.durationMs : 0,
    resultClassification: classification,
    classification, // alias for consistency
    isMandatory: params.isMandatory !== undefined ? Boolean(params.isMandatory) : true,
    passed: isPassed,
    executionEnvironment: params.executionEnvironment
      ? (typeof params.executionEnvironment === 'string' ? params.executionEnvironment : JSON.stringify(params.executionEnvironment))
      : JSON.stringify({ platform: process.platform, arch: process.arch, nodeVersion: process.version }),
    evidenceReferences: Array.isArray(params.evidenceReferences) ? params.evidenceReferences : [],
    failureReason: params.failureReason || null,
    artifactSnapshotHash: params.artifactSnapshotHash || null,
    output: params.output || '',
    relevantCriteria: Array.isArray(params.relevantCriteria) ? params.relevantCriteria : [],
    runnerIdentity: params.runnerIdentity || 'automated_validator',
    startedAt: params.startedAt || now,
    completedAt: params.completedAt || now,
    createdAt: now
  };
}

module.exports = {
  VALIDATION_CLASSIFICATIONS,
  createValidationResult
};
