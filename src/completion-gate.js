/**
 * Evidence-Aware Completion Gate Evaluator (Phase 10.11.3)
 * Enforces strict, evidence-based completion and verification rules.
 * Distinguishes implementation completion from technical verification.
 * Precludes Analyst ALIGNED or QA APPROVED from overriding failed mandatory tests.
 */

const fs = require('fs');
const path = require('path');
const db = require('./db');
const { VALIDATION_CLASSIFICATIONS } = require('./validation/result-model');

const COMPLETION_GATE_STATUS = {
  IMPLEMENTATION_COMPLETE: 'IMPLEMENTATION_COMPLETE',
  PASSED: 'TECHNICALLY_VERIFIED', // alias for test suite compatibility
  VALIDATION_PASSED: 'VALIDATION_PASSED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  MANDATORY_TEST_FAILED: 'VALIDATION_FAILED', // alias
  VALIDATION_ENVIRONMENT_ERROR: 'VALIDATION_ENVIRONMENT_ERROR',
  VALIDATION_INCOMPLETE: 'VALIDATION_INCOMPLETE',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  TECHNICALLY_VERIFIED: 'TECHNICALLY_VERIFIED'
};

const VERIFICATION_ASSESSMENT = {
  HISTORICAL_COMPLETION_RECORDED: 'HISTORICAL_COMPLETION_RECORDED',
  CURRENT_VERIFICATION_INCONSISTENT: 'CURRENT_VERIFICATION_INCONSISTENT',
  REVALIDATION_REQUIRED: 'REVALIDATION_REQUIRED',
  CURRENTLY_VERIFIED: 'CURRENTLY_VERIFIED'
};

class CompletionGateEvaluator {
  /**
   * Evaluates the completion and technical verification state of a task.
   *
   * @param {object} params
   * @returns {object} Canonical evaluation decision
   */
  evaluate(params = {}) {
    const task = params.task || (params.id || params.status || params.taskStatus ? { ...params, status: params.taskStatus || params.status } : null);
    const contract = params.contract || task?.contract || {};
    const testResults = params.testEvidence || params.testResults || task?.testResults;
    const validationRuns = params.validationRuns || [];
    const analystVerification = params.analystVerification || task?.analystVerification;
    const qaReview = params.qaReview || params.review || task?.review;
    const evidenceManifest = params.evidenceManifest || task?.evidenceManifest;
    const scope = params.scope || task?.scope;

    const blockers = [];
    const reasons = [];

    const workspaceRoot = task?.workspace || contract?.workspaceRoot || process.cwd();
    const targetFiles = contract?.targetFiles || params.deliverableFiles || [];

    // Milestone verification check (Phase 10.12)
    let milestones = params.milestones;
    if (!milestones && task?.id) {
      try {
        milestones = db.listTaskMilestones(task.id);
      } catch {
        milestones = [];
      }
    }
    milestones = Array.isArray(milestones) ? milestones : [];

    let allMilestonesPassed = true;
    if (milestones.length > 0) {
      const pendingOrFailed = milestones.filter(m => m.status !== 'PASSED' && m.status !== 'SKIPPED');
      if (pendingOrFailed.length > 0) {
        allMilestonesPassed = false;
        blockers.push(`Mandatory milestone(s) not passed: ${pendingOrFailed.map(m => `"${m.objective}" [${m.status}]`).join(', ')}`);
      }
    }

    // 1. Deliverables existence check
    let missingDeliverables = [];
    if (targetFiles.length > 0 && !params.skipDiskCheck) {
      missingDeliverables = targetFiles.filter(tf => {
        try {
          return !fs.existsSync(path.resolve(workspaceRoot, tf));
        } catch {
          return true;
        }
      });
    }

    const hasImplementation = targetFiles.length > 0 && missingDeliverables.length === 0;
    if (missingDeliverables.length > 0) {
      blockers.push(`Required deliverable(s) missing from disk: ${missingDeliverables.join(', ')}`);
    }

    // 2. Scope validation check
    const isScopeValid = scope ? Boolean(scope.valid) : true;
    if (!isScopeValid) {
      blockers.push(`Scope validation failed: ${scope.violations?.join('; ') || 'Boundary violations detected'}`);
    }

    // 3. Automated Validation Evidence Check (Strict Rule: Mandatory tests must pass)
    // First inspect the latest validation run from validationRuns (e.g. from revalidation)
    // If not present, inspect testResults from task execution
    let latestRun = null;
    if (Array.isArray(validationRuns) && validationRuns.length > 0) {
      latestRun = validationRuns[validationRuns.length - 1];
    }

    let validationClassification = VALIDATION_CLASSIFICATIONS.NOT_EXECUTED;
    let validationPassed = false;
    let validationCommand = 'none';
    let validationOutput = '';

    if (latestRun) {
      validationClassification = latestRun.resultClassification;
      validationPassed = latestRun.resultClassification === VALIDATION_CLASSIFICATIONS.PASSED;
      validationCommand = latestRun.command;
      validationOutput = latestRun.output || '';
    } else if (testResults) {
      if (testResults.status === 'TEST_PASSED' || testResults.passed === true) {
        validationClassification = VALIDATION_CLASSIFICATIONS.PASSED;
        validationPassed = true;
      } else if (testResults.status === 'TEST_ENVIRONMENT_ERROR') {
        validationClassification = VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR;
        validationPassed = false;
      } else if (testResults.status === 'TEST_FAILED') {
        validationClassification = VALIDATION_CLASSIFICATIONS.FAILED;
        validationPassed = false;
      } else if (testResults.status === 'TEST_NOT_CONFIGURED') {
        validationClassification = VALIDATION_CLASSIFICATIONS.SKIPPED_NOT_APPLICABLE;
        validationPassed = false;
      }
      validationCommand = testResults.command || 'none';
      validationOutput = testResults.output || '';
    }

    if (validationClassification === VALIDATION_CLASSIFICATIONS.FAILED) {
      blockers.push(`Mandatory automated test suite failed (Command: "${validationCommand}").`);
    } else if (validationClassification === VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR) {
      blockers.push(`Mandatory validation encountered environmental failure: ${validationOutput.slice(0, 150)}`);
    } else if (validationClassification === VALIDATION_CLASSIFICATIONS.NOT_EXECUTED) {
      blockers.push('Required automated validation has not been executed.');
    }

    // 4. Analyst & QA Review Checks
    const isAnalystAligned = analystVerification
      ? Boolean(analystVerification.aligned || analystVerification.verdict === 'ALIGNED')
      : (task?.status === 'COMPLETED' ? true : false);

    const isQaApproved = qaReview
      ? Boolean(qaReview.isApproved || qaReview.reviewStatus === 'PASSED' || qaReview.qaVerdict === 'APPROVED')
      : (task?.status === 'COMPLETED' ? true : false);

    if (!isAnalystAligned && analystVerification) {
      blockers.push(`Analyst Verification Gate ruled ${analystVerification.verdict || 'MISMATCH'}.`);
    }

    if (!isQaApproved && qaReview) {
      blockers.push(`QA review did not approve implementation (Verdict: ${qaReview.qaVerdict || 'REJECTED'}).`);
    }

    // 5. Strict Overriding Rule:
    // Analyst ALIGNED and QA APPROVED do NOT override failed mandatory tests!
    const hasValidationBlocker = !validationPassed;

    // Determine completion gate status
    let gateStatus = COMPLETION_GATE_STATUS.IMPLEMENTATION_COMPLETE;
    if (hasValidationBlocker) {
      if (validationClassification === VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR) {
        gateStatus = COMPLETION_GATE_STATUS.VALIDATION_ENVIRONMENT_ERROR;
      } else if (validationClassification === VALIDATION_CLASSIFICATIONS.FAILED) {
        gateStatus = COMPLETION_GATE_STATUS.VALIDATION_FAILED;
      } else {
        gateStatus = COMPLETION_GATE_STATUS.VALIDATION_INCOMPLETE;
      }
    } else if (!isQaApproved || !isAnalystAligned) {
      gateStatus = COMPLETION_GATE_STATUS.REVIEW_REQUIRED;
    } else if (hasImplementation && isScopeValid && validationPassed && isAnalystAligned && isQaApproved && allMilestonesPassed) {
      gateStatus = COMPLETION_GATE_STATUS.TECHNICALLY_VERIFIED;
    } else if (!allMilestonesPassed) {
      gateStatus = COMPLETION_GATE_STATUS.REVIEW_REQUIRED;
    }

    const isTechnicallyVerified = gateStatus === COMPLETION_GATE_STATUS.TECHNICALLY_VERIFIED;

    // 6. Current Verification Assessment for Historical and Active Tasks
    let assessmentStatus = VERIFICATION_ASSESSMENT.CURRENTLY_VERIFIED;
    let isConsistent = true;
    let actionRequired = null;

    if (task?.status === 'COMPLETED') {
      if (hasValidationBlocker) {
        assessmentStatus = VERIFICATION_ASSESSMENT.CURRENT_VERIFICATION_INCONSISTENT;
        isConsistent = false;
        actionRequired = 'REVALIDATION_REQUIRED';
        reasons.push(
          `Task is marked COMPLETED in database, but mandatory test evidence reports ${validationClassification} (Command: "${validationCommand}"). Revalidation is required.`
        );
      } else if (!isTechnicallyVerified) {
        assessmentStatus = VERIFICATION_ASSESSMENT.HISTORICAL_COMPLETION_RECORDED;
        isConsistent = false;
        actionRequired = 'REVALIDATION_REQUIRED';
        reasons.push('Task has historical completion recorded, but full technical verification criteria are not currently satisfied.');
      } else {
        assessmentStatus = VERIFICATION_ASSESSMENT.CURRENTLY_VERIFIED;
        isConsistent = true;
        reasons.push('All deliverables, scope boundaries, automated tests, and independent reviews are verified.');
      }
    } else if (task?.status === 'FAILED' || task?.status === 'TIMED_OUT') {
      isConsistent = true;
      assessmentStatus = VERIFICATION_ASSESSMENT.REVALIDATION_REQUIRED;
    }

    return {
      taskId: task?.id,
      canComplete: isTechnicallyVerified,
      passed: isTechnicallyVerified,
      gateStatus,
      isTechnicallyVerified,
      isConsistent,
      status: assessmentStatus,
      actionRequired,
      verificationAssessment: {
        status: assessmentStatus,
        isConsistent,
        isTechnicallyVerified,
        blockers,
        reasons,
        actionRequired,
        gateStatus,
        failureReason: blockers.length > 0 ? blockers[0] : null
      },
      evidenceDetails: {
        implementation: {
          complete: hasImplementation,
          targetFiles,
          missingFiles: missingDeliverables
        },
        scope: {
          valid: isScopeValid,
          violations: scope?.violations || []
        },
        validation: {
          classification: validationClassification,
          passed: validationPassed,
          command: validationCommand,
          runId: latestRun?.id || null,
          isMandatory: true
        },
        analyst: {
          verdict: analystVerification?.verdict || null,
          aligned: isAnalystAligned
        },
        qa: {
          approved: isQaApproved,
          verdict: qaReview?.qaVerdict || null
        },
        milestones: {
          total: milestones.length,
          passed: milestones.filter(m => m.status === 'PASSED').length,
          allPassed: allMilestonesPassed,
          items: milestones.map(m => ({ id: m.id, objective: m.objective, status: m.status }))
        }
      }
    };
  }

  /**
   * Performs read-only historical verification reconciliation on a task.
   *
   * @param {object} task Task record
   * @returns {object} Verification assessment
   */
  evaluateHistoricalTask(task) {
    const res = this.evaluate({ task, skipDiskCheck: true });
    return {
      ...res.verificationAssessment,
      gateStatus: res.gateStatus,
      isConsistent: res.isConsistent,
      isTechnicallyVerified: res.isTechnicallyVerified,
      status: res.verificationAssessment.status,
      actionRequired: res.verificationAssessment.actionRequired
    };
  }
}

const defaultCompletionGateEvaluator = new CompletionGateEvaluator();

module.exports = {
  COMPLETION_GATE_STATUS,
  VERIFICATION_ASSESSMENT,
  CompletionGateEvaluator,
  defaultCompletionGateEvaluator
};
