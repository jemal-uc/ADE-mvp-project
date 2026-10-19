'use strict';

/**
 * Phase 10.12 Failure Classification Engine
 * Categorizes execution errors, timeouts, process exits, and test outcomes
 * into actionable failure classifications for autonomous recovery decisions.
 */

const FAILURE_CLASSIFICATIONS = Object.freeze({
  WORKER_TIMEOUT: 'WORKER_TIMEOUT',
  STARTUP_INACTIVITY_TIMEOUT: 'STARTUP_INACTIVITY_TIMEOUT',
  HARD_DEADLINE_TIMEOUT: 'HARD_DEADLINE_TIMEOUT',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  PROVIDER_AUTH_REQUIRED: 'PROVIDER_AUTH_REQUIRED',
  PROVIDER_RATE_LIMITED: 'PROVIDER_RATE_LIMITED',
  PROCESS_CRASH: 'PROCESS_CRASH',
  TEST_ENVIRONMENT_ERROR: 'TEST_ENVIRONMENT_ERROR',
  IMPLEMENTATION_DEFECT: 'IMPLEMENTATION_DEFECT',
  SCOPE_VIOLATION: 'SCOPE_VIOLATION',
  CHECKPOINT_CONFLICT: 'CHECKPOINT_CONFLICT',
  WORKSPACE_LOCKED: 'WORKSPACE_LOCKED',
  USER_CANCELED: 'USER_CANCELED',
  UNKNOWN: 'UNKNOWN'
});

/**
 * Classifies a failure based on all available execution diagnostics.
 * @param {Object} context
 * @returns {Object} { classification, reason, details, recoverable }
 */
function classifyFailure(context = {}) {
  const {
    stage = 'IMPLEMENTING',
    error = null,
    workerResult = null,
    validationResult = null,
    exitCode = null,
    output = '',
    stderr = '',
    watchdogTrigger = null,
    code = null
  } = context;

  // 1. Explicit cancellation
  if (
    code === 'USER_ABORT' ||
    code === 'CANCELED' ||
    (error && error.message && error.message.toLowerCase().includes('canceled by user'))
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.USER_CANCELED,
      reason: 'Task execution was canceled by the user.',
      details: { stage, error: error?.message },
      recoverable: false
    };
  }

  // 2. Workspace Lock / Concurrency
  if (
    code === 'WORKSPACE_LOCKED' ||
    code === 'CONCURRENCY_LOCK_ACTIVE' ||
    (error && error.message && error.message.toLowerCase().includes('workspace is currently locked'))
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.WORKSPACE_LOCKED,
      reason: 'Workspace is locked by another active process or task.',
      details: { stage, error: error?.message },
      recoverable: true
    };
  }

  // 3. Scope violation / containment breach
  if (
    code === 'SCOPE_VIOLATION' ||
    code === 'UNAUTHORIZED_WORKSPACE_PATH' ||
    code === 'SANDBOX_SECURITY_VIOLATION' ||
    (error && (
      error.message?.includes('outside authorized workspace') ||
      error.message?.includes('Scope violation') ||
      error.message?.includes('not permitted by project root')
    ))
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.SCOPE_VIOLATION,
      reason: 'Worker attempted to access or modify paths outside the authorized workspace boundaries.',
      details: { stage, error: error?.message },
      recoverable: false // Security violation requires human review
    };
  }

  // 4. Checkpoint / token conflict
  if (
    code === 'CHECKPOINT_CONFLICT' ||
    code === 'RESUME_TOKEN_ALREADY_USED' ||
    code === 'INVALID_RESUME_TOKEN' ||
    code === 'RESUME_TOKEN_EXPIRED' ||
    (error && (
      error.message?.includes('token has already been used') ||
      error.message?.includes('Checkpoint verification failed')
    ))
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.CHECKPOINT_CONFLICT,
      reason: 'A conflict or token reuse occurred during checkpoint restoration.',
      details: { stage, error: error?.message },
      recoverable: false
    };
  }

  // 5. Watchdog / Timeout triggers
  const trigger = watchdogTrigger || workerResult?.terminationTrigger || workerResult?.timeoutReason;
  if (trigger === 'STARTUP_INACTIVITY_TIMEOUT') {
    return {
      classification: FAILURE_CLASSIFICATIONS.STARTUP_INACTIVITY_TIMEOUT,
      reason: 'Worker terminated due to inactivity during the startup grace period.',
      details: {
        stage,
        trigger,
        gracePeriodMs: workerResult?.startupGracePeriodMs,
        effectiveInactivityDeadlineMs: workerResult?.effectiveInactivityDeadlineMs
      },
      recoverable: true
    };
  }

  if (trigger === 'HARD_DEADLINE_TIMEOUT') {
    return {
      classification: FAILURE_CLASSIFICATIONS.HARD_DEADLINE_TIMEOUT,
      reason: 'Worker reached the maximum hard deadline limit.',
      details: {
        stage,
        trigger,
        hardDeadlineMs: workerResult?.configuredHardDeadlineMs
      },
      recoverable: true
    };
  }

  if (
    trigger === 'NO_PROGRESS_INACTIVITY_TIMEOUT' ||
    trigger === 'TIMEOUT' ||
    workerResult?.timedOut === true ||
    (error && (error.code === 'ETIMEDOUT' || error.message?.includes('timed out')))
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT,
      reason: 'Worker execution timed out before completing the assigned deliverable.',
      details: {
        stage,
        trigger: trigger || 'WORKER_TIMEOUT',
        durationMs: workerResult?.durationMs
      },
      recoverable: true
    };
  }

  // Combine text outputs for signature pattern matching
  const combinedText = [
    output,
    stderr,
    workerResult?.rawOutput || '',
    workerResult?.error || '',
    error?.message || '',
    error?.stack || ''
  ].join('\n');

  // 6. Provider Unavailable / Binary Missing
  if (
    code === 'ENOENT' ||
    error?.code === 'ENOENT' ||
    combinedText.includes('spawn') && combinedText.includes('ENOENT') ||
    combinedText.includes('is not recognized as an internal or external command') ||
    combinedText.includes('executable not found') ||
    code === 'PROVIDER_NOT_FOUND' ||
    code === 'PROVIDER_DISCOVERY_FAILED'
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.PROVIDER_UNAVAILABLE,
      reason: 'The required AI provider CLI or runtime executable could not be found or executed.',
      details: { stage, error: error?.message, code },
      recoverable: false // Needs binary path resolution / configuration
    };
  }

  // 7. Provider Auth Failure
  if (
    code === 'PROVIDER_AUTH_FAILURE' ||
    combinedText.includes('API key') && (combinedText.includes('invalid') || combinedText.includes('expired') || combinedText.includes('missing')) ||
    combinedText.includes('401 Unauthorized') ||
    combinedText.includes('403 Forbidden') ||
    combinedText.includes('Authentication failed') ||
    combinedText.includes('authentication required')
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.PROVIDER_AUTH_REQUIRED,
      reason: 'Provider authentication or API credentials rejected.',
      details: { stage, error: error?.message },
      recoverable: false // Requires user to supply credentials
    };
  }

  // 8. Provider Rate Limited
  if (
    code === 'PROVIDER_RATE_LIMITED' ||
    combinedText.includes('429 Too Many Requests') ||
    combinedText.includes('rate limit exceeded') ||
    combinedText.includes('ResourceExhausted') ||
    combinedText.includes('quota exceeded')
  ) {
    return {
      classification: FAILURE_CLASSIFICATIONS.PROVIDER_RATE_LIMITED,
      reason: 'Provider rate limits or API quotas were temporarily exceeded.',
      details: { stage, error: error?.message },
      recoverable: true
    };
  }

  // 9. Validation / Test Environment Error vs Implementation Defect
  if (stage === 'VALIDATING' || validationResult) {
    const valText = [
      validationResult?.output || '',
      validationResult?.failureReason || '',
      combinedText
    ].join('\n');

    // Missing package.json or runner
    if (
      valText.includes('ENOENT: no such file or directory, open') && valText.includes('package.json') ||
      valText.includes('npm ERR! code ENOENT') && valText.includes('package.json') ||
      valText.includes('npm ERR! enoent ENOENT: no such file or directory') ||
      valText.includes('Cannot find module') ||
      valText.includes('command not found') ||
      validationResult?.strategy === 'none' && validationResult?.exitCode !== 0
    ) {
      return {
        classification: FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR,
        reason: 'Validation command failed because the project environment lacks the required test runner or configuration (e.g. package.json).',
        details: { stage, validationResult },
        recoverable: true
      };
    }

    // Actual assertion / syntax / test failure
    return {
      classification: FAILURE_CLASSIFICATIONS.IMPLEMENTATION_DEFECT,
      reason: 'Validation tests ran but failed on code assertions or functional checks.',
      details: { stage, validationResult },
      recoverable: true
    };
  }

  // 10. Subprocess Crash
  const effExitCode = exitCode ?? workerResult?.exitCode;
  if (typeof effExitCode === 'number' && effExitCode !== 0) {
    return {
      classification: FAILURE_CLASSIFICATIONS.PROCESS_CRASH,
      reason: `Worker subprocess crashed with exit code ${effExitCode}.`,
      details: { stage, exitCode: effExitCode, stderr: (stderr || '').slice(0, 500) },
      recoverable: true
    };
  }

  // 11. Unknown fallback
  return {
    classification: FAILURE_CLASSIFICATIONS.UNKNOWN,
    reason: error?.message || 'An unclassified runtime failure occurred.',
    details: { stage, error: error?.message },
    recoverable: false
  };
}

module.exports = {
  FAILURE_CLASSIFICATIONS,
  classifyFailure
};
