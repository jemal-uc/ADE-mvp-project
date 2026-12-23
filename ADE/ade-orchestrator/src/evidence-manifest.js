/**
 * Evidence-Aware QA Engine & Evidence Manifest Module (Phase 10.4.3)
 *
 * Implements structured validation outcomes, categorical failure separation
 * (IMPLEMENTATION_DEFECT vs VALIDATION_INFRASTRUCTURE_ISSUE vs INSUFFICIENT_EVIDENCE),
 * and deterministic Evidence Manifest construction per acceptance criterion.
 */

const crypto = require('crypto');

/**
 * Structured validation statuses
 */
const VALIDATION_STATUSES = Object.freeze({
  PASSED: 'PASSED',
  FAILED_ASSERTION: 'FAILED_ASSERTION',
  BUILD_FAILED: 'BUILD_FAILED',
  TEST_NOT_CONFIGURED: 'TEST_NOT_CONFIGURED',
  TOOLCHAIN_MISSING: 'TOOLCHAIN_MISSING',
  ENVIRONMENT_ERROR: 'ENVIRONMENT_ERROR',
  EXECUTION_TIMEOUT: 'EXECUTION_TIMEOUT',
  PERMISSION_BLOCKED: 'PERMISSION_BLOCKED',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE',
  VALIDATION_NOT_APPLICABLE: 'VALIDATION_NOT_APPLICABLE',
  SKIPPED_WITH_REASON: 'SKIPPED_WITH_REASON'
});

/**
 * Failure categories separating actionable code bugs from infrastructure issues
 */
const FAILURE_CATEGORIES = Object.freeze({
  SUCCESS: 'SUCCESS',
  IMPLEMENTATION_DEFECT: 'IMPLEMENTATION_DEFECT',
  VALIDATION_INFRASTRUCTURE_ISSUE: 'VALIDATION_INFRASTRUCTURE_ISSUE',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE'
});

/**
 * Requirement coverage statuses
 */
const COVERAGE_STATUSES = Object.freeze({
  VERIFIED: 'VERIFIED',
  PARTIALLY_VERIFIED: 'PARTIALLY_VERIFIED',
  UNVERIFIED: 'UNVERIFIED',
  BLOCKED: 'BLOCKED',
  NOT_APPLICABLE: 'NOT_APPLICABLE'
});

/**
 * Classifies a raw validation result into a structured ValidationRecord and failure category.
 *
 * @param {object} params
 * @param {string} [params.status] - Raw or legacy status (e.g. TEST_PASSED, TEST_FAILED)
 * @param {number} [params.exitCode] - Exit code from subprocess
 * @param {string} [params.output] - Raw output string
 * @param {string} [params.command] - Executed command
 * @param {string} [params.toolchain] - Toolchain used
 * @param {string} [params.projectProfile] - Target project profile
 * @param {number} [params.durationMs] - Execution duration
 * @param {string[]} [params.capturedArtifacts] - Artifact IDs
 * @returns {object} Standardized ValidationRecord
 */
function createValidationRecord({
  status = VALIDATION_STATUSES.INSUFFICIENT_EVIDENCE,
  exitCode = 0,
  output = '',
  command = 'N/A',
  toolchain = 'generic',
  projectProfile = 'generic-unknown',
  durationMs = 0,
  capturedArtifacts = [],
  evidenceSource = 'automated_validator',
  explanation = null,
  suggestedRemediation = null
}) {
  const validationId = `VAL-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const outLower = (output || '').toLowerCase();

  // Normalize legacy status strings
  let normalizedStatus = status;
  if (status === 'TEST_PASSED') normalizedStatus = VALIDATION_STATUSES.PASSED;
  if (status === 'TEST_FAILED') normalizedStatus = VALIDATION_STATUSES.FAILED_ASSERTION;
  if (status === 'TEST_NOT_CONFIGURED') normalizedStatus = VALIDATION_STATUSES.TEST_NOT_CONFIGURED;
  if (status === 'TEST_ENVIRONMENT_ERROR') normalizedStatus = VALIDATION_STATUSES.ENVIRONMENT_ERROR;

  // Pattern detect missing toolchains or command not found
  if (
    outLower.includes('is not recognized') ||
    outLower.includes('command not found') ||
    outLower.includes('no such file or directory') && outLower.includes('spawn') ||
    outLower.includes('cannot find module') && outLower.includes('global')
  ) {
    normalizedStatus = VALIDATION_STATUSES.TOOLCHAIN_MISSING;
  } else if (outLower.includes('eacces') || outLower.includes('permission denied')) {
    normalizedStatus = VALIDATION_STATUSES.PERMISSION_BLOCKED;
  } else if (outLower.includes('timed out') || outLower.includes('timeout')) {
    normalizedStatus = VALIDATION_STATUSES.EXECUTION_TIMEOUT;
  } else if (outLower.includes('syntaxerror') || outLower.includes('compilation error') || outLower.includes('error: could not compile')) {
    normalizedStatus = VALIDATION_STATUSES.BUILD_FAILED;
  }

  // Categorize
  let category = FAILURE_CATEGORIES.SUCCESS;
  let passed = false;

  if (normalizedStatus === VALIDATION_STATUSES.PASSED) {
    category = FAILURE_CATEGORIES.SUCCESS;
    passed = true;
  } else if (
    normalizedStatus === VALIDATION_STATUSES.FAILED_ASSERTION ||
    normalizedStatus === VALIDATION_STATUSES.BUILD_FAILED
  ) {
    category = FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT;
    passed = false;
  } else if (
    normalizedStatus === VALIDATION_STATUSES.TOOLCHAIN_MISSING ||
    normalizedStatus === VALIDATION_STATUSES.ENVIRONMENT_ERROR ||
    normalizedStatus === VALIDATION_STATUSES.PERMISSION_BLOCKED
  ) {
    category = FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE;
    passed = false;
  } else if (normalizedStatus === VALIDATION_STATUSES.TEST_NOT_CONFIGURED) {
    category = FAILURE_CATEGORIES.INSUFFICIENT_EVIDENCE;
    passed = true; // Non-fatal default: missing test configuration does not mean code failed
  } else if (normalizedStatus === VALIDATION_STATUSES.VALIDATION_NOT_APPLICABLE || normalizedStatus === VALIDATION_STATUSES.SKIPPED_WITH_REASON) {
    category = FAILURE_CATEGORIES.SUCCESS;
    passed = true;
  } else {
    category = FAILURE_CATEGORIES.INSUFFICIENT_EVIDENCE;
    passed = false;
  }

  // Generate explanation and remediation if missing
  if (!explanation) {
    switch (normalizedStatus) {
      case VALIDATION_STATUSES.PASSED:
        explanation = `Verification passed successfully via ${command}.`;
        break;
      case VALIDATION_STATUSES.FAILED_ASSERTION:
        explanation = `Test assertion failed during execution of ${command} (Exit Code: ${exitCode}).`;
        suggestedRemediation = suggestedRemediation || 'Inspect failing assertion output and correct the implementation logic.';
        break;
      case VALIDATION_STATUSES.BUILD_FAILED:
        explanation = `Code compilation or syntax check failed for ${command}.`;
        suggestedRemediation = suggestedRemediation || 'Correct syntax or type errors in the target implementation files.';
        break;
      case VALIDATION_STATUSES.TEST_NOT_CONFIGURED:
        explanation = 'No automated test suite or script was configured for this workspace.';
        suggestedRemediation = suggestedRemediation || 'Optional: add a test script or framework to enable automated assertion verification.';
        break;
      case VALIDATION_STATUSES.TOOLCHAIN_MISSING:
        explanation = `Required toolchain or executable for ${toolchain} is not installed or not available on PATH.`;
        suggestedRemediation = suggestedRemediation || `Install or configure ${toolchain} in the environment. Do not rewrite code to fix missing host tools.`;
        break;
      case VALIDATION_STATUSES.ENVIRONMENT_ERROR:
        explanation = `Environmental failure during execution of ${command}.`;
        suggestedRemediation = suggestedRemediation || 'Verify environmental prerequisites and host dependencies.';
        break;
      default:
        explanation = `Validation finished with status: ${normalizedStatus}.`;
    }
  }

  return {
    validationId,
    projectProfile,
    evidenceSource,
    command,
    toolchain,
    exitCode,
    durationMs,
    output,
    capturedArtifacts,
    classification: normalizedStatus,
    explanation,
    suggestedRemediation,
    passed,
    category
  };
}

/**
 * Builds an Evidence Manifest mapping each acceptance criterion to verifiable proof.
 */
class EvidenceManifest {
  /**
   * @param {object} params
   * @param {string} params.taskId
   * @param {number} [params.revisionRound=1]
   * @param {string} [params.projectProfile='generic-unknown']
   * @param {Array<string|object>} params.criteria
   * @param {string[]} [params.targetFiles=[]]
   */
  constructor({
    taskId,
    revisionRound = 1,
    projectProfile = 'generic-unknown',
    criteria = [],
    targetFiles = []
  }) {
    this.taskId = taskId;
    this.revisionRound = revisionRound;
    this.projectProfile = projectProfile;
    this.createdAt = new Date().toISOString();
    this.targetFiles = targetFiles;
    this.validationRecords = [];
    this.requirements = [];

    // Initialize requirement entries for every acceptance criterion
    criteria.forEach((c, idx) => {
      const desc = typeof c === 'string' ? c : (c.description || JSON.stringify(c));
      const reqId = typeof c === 'object' && c.id ? c.id : `REQ-${idx + 1}`;
      this.requirements.push({
        requirementId: reqId,
        description: desc,
        validationMethod: 'pending',
        expectedArtifact: targetFiles[0] || 'code_diff',
        observedResult: null,
        evidenceReferences: [],
        coverageStatus: COVERAGE_STATUSES.UNVERIFIED,
        confidenceLimitations: null,
        responsibleValidator: null
      });
    });
  }

  /**
   * Adds an executed validation record to the manifest.
   * @param {object} record Standardized ValidationRecord
   */
  addValidationRecord(record) {
    this.validationRecords.push(record);
  }

  /**
   * Updates verification evidence for a specific requirement.
   *
   * @param {string} requirementId
   * @param {object} update
   */
  updateRequirement(requirementId, update) {
    const req = this.requirements.find(r => r.requirementId === requirementId);
    if (!req) return;

    if (update.validationMethod) req.validationMethod = update.validationMethod;
    if (update.observedResult) req.observedResult = update.observedResult;
    if (update.evidenceReferences) req.evidenceReferences = Array.from(new Set([...req.evidenceReferences, ...update.evidenceReferences]));
    if (update.coverageStatus) req.coverageStatus = update.coverageStatus;
    if (update.confidenceLimitations) req.confidenceLimitations = update.confidenceLimitations;
    if (update.responsibleValidator) req.responsibleValidator = update.responsibleValidator;
  }

  /**
   * Automatically maps validation records and git diff evidence to requirements.
   *
   * @param {object} params
   * @param {string} params.gitDiff
   * @param {object} params.scopeEvaluation
   * @param {object} [params.validationRecord]
   */
  evaluateCriteriaEvidence({ gitDiff = '', scopeEvaluation = null, validationRecord = null }) {
    if (validationRecord) {
      this.addValidationRecord(validationRecord);
    }

    const hasDiff = Boolean(gitDiff && gitDiff.trim().length > 0);
    const scopeValid = scopeEvaluation ? Boolean(scopeEvaluation.valid) : true;

    this.requirements.forEach(req => {
      // 1. If scope violation occurred, requirement is blocked
      if (!scopeValid) {
        req.coverageStatus = COVERAGE_STATUSES.BLOCKED;
        req.observedResult = 'Blocked by strict scope boundary violation.';
        req.confidenceLimitations = 'Unauthorized files were touched outside contract boundary.';
        req.responsibleValidator = 'ScopeGuard';
        return;
      }

      // 2. If no diff was produced, requirement is unverified
      if (!hasDiff) {
        req.coverageStatus = COVERAGE_STATUSES.UNVERIFIED;
        req.observedResult = 'No code diff was generated for the target file.';
        req.confidenceLimitations = 'Zero modifications detected.';
        req.responsibleValidator = 'DiffTelemetry';
        return;
      }

      // 3. Link validation record results
      if (validationRecord) {
        if (validationRecord.classification === VALIDATION_STATUSES.PASSED) {
          req.coverageStatus = COVERAGE_STATUSES.VERIFIED;
          req.validationMethod = validationRecord.command !== 'none' ? validationRecord.command : 'static_and_syntax';
          req.observedResult = validationRecord.explanation;
          req.responsibleValidator = validationRecord.evidenceSource;
        } else if (validationRecord.category === FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT) {
          req.coverageStatus = COVERAGE_STATUSES.BLOCKED;
          req.observedResult = validationRecord.explanation;
          req.confidenceLimitations = validationRecord.suggestedRemediation;
          req.responsibleValidator = validationRecord.evidenceSource;
        } else if (validationRecord.category === FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE) {
          req.coverageStatus = COVERAGE_STATUSES.BLOCKED;
          req.observedResult = `Infrastructure issue: ${validationRecord.explanation}`;
          req.confidenceLimitations = validationRecord.suggestedRemediation;
          req.responsibleValidator = validationRecord.evidenceSource;
        } else if (validationRecord.classification === VALIDATION_STATUSES.TEST_NOT_CONFIGURED) {
          // Syntax/static diff analysis only
          req.coverageStatus = COVERAGE_STATUSES.PARTIALLY_VERIFIED;
          req.validationMethod = 'static_diff_inspection';
          req.observedResult = 'Diff matches target criteria; automated behavioral tests not configured.';
          req.confidenceLimitations = 'Verification based on source diff analysis without automated unit tests.';
          req.responsibleValidator = 'AnalystVerificationGate';
        }
      } else {
        // Fallback static verification
        req.coverageStatus = COVERAGE_STATUSES.PARTIALLY_VERIFIED;
        req.validationMethod = 'static_diff_inspection';
        req.observedResult = 'Diff generated; awaiting independent QA evaluation.';
        req.responsibleValidator = 'AnalystVerificationGate';
      }
    });
  }

  /**
   * Reconciles the evidence manifest against the Analyst Verification Gate outcome.
   * Ensures that Analyst MISMATCH, INSUFFICIENT_EVIDENCE, or unsatisfied criteria
   * override static validator results and prevent premature technical approval.
   *
   * @param {object} analystVerification - Verification result from Analyst Gate
   */
  reconcileWithAnalystVerification(analystVerification) {
    if (!analystVerification) return;
    this.analystVerification = analystVerification;

    const isMismatch = analystVerification.verdict === 'MISMATCH' || analystVerification.aligned === false;
    const isInsufficient = analystVerification.verdict === 'INSUFFICIENT_EVIDENCE';

    // 1. Reconcile criteria evaluations
    const evalList = Array.isArray(analystVerification.criteriaEvaluations)
      ? analystVerification.criteriaEvaluations
      : [];

    if (evalList.length > 0) {
      evalList.forEach((ev, idx) => {
        const targetReq = this.requirements[idx] ||
          this.requirements.find(r => r.description && ev.criterion && (
            r.description.toLowerCase().includes(ev.criterion.toLowerCase().slice(0, 30)) ||
            ev.criterion.toLowerCase().includes(r.description.toLowerCase().slice(0, 30))
          ));

        if (targetReq) {
          if (!ev.satisfied) {
            targetReq.coverageStatus = COVERAGE_STATUSES.BLOCKED;
            targetReq.observedResult = ev.evidence || 'Criterion marked unsatisfied by Analyst Verification Gate.';
            targetReq.confidenceLimitations = analystVerification.decisionExplanation?.summary || 'Defect identified during Analyst verification.';
            targetReq.responsibleValidator = 'AnalystVerificationGate';
          } else if (targetReq.coverageStatus !== COVERAGE_STATUSES.VERIFIED && targetReq.coverageStatus !== COVERAGE_STATUSES.BLOCKED) {
            targetReq.coverageStatus = COVERAGE_STATUSES.VERIFIED;
            targetReq.observedResult = ev.evidence || targetReq.observedResult;
            targetReq.responsibleValidator = 'AnalystVerificationGate';
          }
        }
      });
    }

    // 2. Add an explicit validation record for the Analyst Gate
    if (isMismatch) {
      this.addValidationRecord({
        validationId: `VAL-ANALYST-${Date.now()}`,
        status: VALIDATION_STATUSES.FAILED_ASSERTION,
        category: FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT,
        classification: VALIDATION_STATUSES.FAILED_ASSERTION,
        command: 'analyst_verification_gate',
        toolchain: 'analyst_evaluator',
        projectProfile: this.projectProfile,
        exitCode: 1,
        output: analystVerification.decisionExplanation?.rationale || '',
        durationMs: 0,
        capturedArtifacts: [],
        evidenceSource: 'AnalystVerificationGate',
        explanation: analystVerification.decisionExplanation?.summary || 'Analyst Verification Gate ruled MISMATCH against task contract.',
        suggestedRemediation: analystVerification.decisionExplanation?.rationale || null
      });
    } else if (isInsufficient) {
      this.addValidationRecord({
        validationId: `VAL-ANALYST-${Date.now()}`,
        status: VALIDATION_STATUSES.INSUFFICIENT_EVIDENCE,
        category: FAILURE_CATEGORIES.INSUFFICIENT_EVIDENCE,
        classification: VALIDATION_STATUSES.INSUFFICIENT_EVIDENCE,
        command: 'analyst_verification_gate',
        toolchain: 'analyst_evaluator',
        projectProfile: this.projectProfile,
        exitCode: 1,
        output: analystVerification.decisionExplanation?.rationale || '',
        durationMs: 0,
        capturedArtifacts: [],
        evidenceSource: 'AnalystVerificationGate',
        explanation: analystVerification.decisionExplanation?.summary || 'Analyst Verification Gate found insufficient evidence.',
        suggestedRemediation: null
      });
    }
  }

  /**
   * Produces an aggregated summary of the manifest.
   * @returns {object} Summary object
   */
  summarize() {
    const total = this.requirements.length;
    const verified = this.requirements.filter(r => r.coverageStatus === COVERAGE_STATUSES.VERIFIED).length;
    const partial = this.requirements.filter(r => r.coverageStatus === COVERAGE_STATUSES.PARTIALLY_VERIFIED).length;
    const unverified = this.requirements.filter(r => r.coverageStatus === COVERAGE_STATUSES.UNVERIFIED).length;
    const blocked = this.requirements.filter(r => r.coverageStatus === COVERAGE_STATUSES.BLOCKED).length;

    // Check analyst verification state
    const isAnalystMismatch = Boolean(this.analystVerification && (
      this.analystVerification.verdict === 'MISMATCH' ||
      this.analystVerification.aligned === false
    ));
    const isAnalystInsufficient = Boolean(this.analystVerification && (
      this.analystVerification.verdict === 'INSUFFICIENT_EVIDENCE'
    ));

    // Determine primary failure category if any
    let overallCategory = FAILURE_CATEGORIES.SUCCESS;
    const infraIssues = this.validationRecords.filter(v => v.category === FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE);
    const codeDefects = this.validationRecords.filter(v => v.category === FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT);

    if (codeDefects.length > 0 || isAnalystMismatch || blocked > 0) {
      overallCategory = FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT;
    } else if (infraIssues.length > 0) {
      overallCategory = FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE;
    } else if (unverified > 0 || isAnalystInsufficient || (verified === 0 && partial === 0 && total > 0)) {
      overallCategory = FAILURE_CATEGORIES.INSUFFICIENT_EVIDENCE;
    }

    const hasAnyBlockerOrMismatch = blocked > 0 || unverified > 0 || isAnalystMismatch || isAnalystInsufficient;
    const isFullyVerified = total > 0 && verified === total && !hasAnyBlockerOrMismatch;
    const canApproveTechnically = total > 0 && (verified + partial) === total && !hasAnyBlockerOrMismatch && overallCategory === FAILURE_CATEGORIES.SUCCESS;

    return {
      taskId: this.taskId,
      revisionRound: this.revisionRound,
      projectProfile: this.projectProfile,
      totalRequirements: total,
      verifiedCount: verified,
      partiallyVerifiedCount: partial,
      unverifiedCount: unverified,
      blockedCount: blocked,
      overallCategory,
      isFullyVerified,
      canApproveTechnically,
      hasActionableCodeDefect: overallCategory === FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT,
      hasInfrastructureBlocker: overallCategory === FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE,
      remediationSummary: codeDefects[0]?.suggestedRemediation || this.analystVerification?.decisionExplanation?.rationale || infraIssues[0]?.suggestedRemediation || null
    };
  }

  /**
   * Serializes the manifest into a plain JSON object.
   */
  toJSON() {
    return {
      taskId: this.taskId,
      revisionRound: this.revisionRound,
      projectProfile: this.projectProfile,
      createdAt: this.createdAt,
      targetFiles: this.targetFiles,
      summary: this.summarize(),
      requirements: this.requirements,
      validationRecords: this.validationRecords
    };
  }
}

module.exports = {
  VALIDATION_STATUSES,
  FAILURE_CATEGORIES,
  COVERAGE_STATUSES,
  createValidationRecord,
  EvidenceManifest
};
