/**
 * Adaptive Execution Budget Engine
 * Calculates stage-specific and task-level execution deadlines based on project intelligence,
 * deliverable complexity, acceptance criteria, and historical attempt count.
 */

const {
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_WORKER_TIMEOUT_MS,
  DEFAULT_VERIFICATION_TIMEOUT_MS,
  DEFAULT_REVIEW_TIMEOUT_MS,
  MIN_WORKER_TIMEOUT_MS
} = require('./config');

const MAX_TASK_BUDGET_MS = 3600000; // 60 minutes absolute ceiling
const HARD_WORKER_CEILING_MS = 1800000; // 30 minutes worker max

const BUDGET_PROFILES = {
  'small-bugfix': {
    name: 'Small Bug Fix / Targeted Patch',
    planning: 60000,
    worker: 300000, // 5m
    verification: 60000,
    testing: 60000,
    review: 60000,
    softExtension: 60000,
    maxExtensions: 2,
    totalBudget: 600000, // 10m
    maxContinuationAttempts: 3
  },
  'standalone-html': {
    name: 'Standalone HTML / Single-File App',
    planning: 90000,
    worker: 720000, // 12m
    verification: 90000,
    testing: 60000,
    review: 90000,
    softExtension: 120000,
    maxExtensions: 2,
    totalBudget: 900000, // 15m
    maxContinuationAttempts: 3
  },
  'react-frontend': {
    name: 'React Frontend / Web UI',
    planning: 120000,
    worker: 1200000, // 20m
    verification: 120000,
    testing: 120000,
    review: 120000,
    softExtension: 180000,
    maxExtensions: 2,
    totalBudget: 1500000, // 25m
    maxContinuationAttempts: 4
  },
  'fullstack': {
    name: 'Full-Stack Application (API + Frontend)',
    planning: 180000,
    worker: 1500000, // 25m
    verification: 180000,
    testing: 180000,
    review: 180000,
    softExtension: 180000,
    maxExtensions: 3,
    totalBudget: 1800000, // 30m
    maxContinuationAttempts: 5
  },
  'complex-milestone': {
    name: 'Complex Multi-Component Milestone Project',
    planning: 240000,
    worker: 1800000, // 30m
    verification: 240000,
    testing: 240000,
    review: 240000,
    softExtension: 240000,
    maxExtensions: 3,
    totalBudget: 3600000, // 60m
    maxContinuationAttempts: 5
  }
};

/**
 * Derives the optimal adaptive execution budget for a task or execution attempt.
 *
 * @param {object} params
 * @param {object} [params.projectIntelligence] Detected project stack/profile
 * @param {object} [params.userIntent] Parsed user intent
 * @param {object} [params.taskPlan] Plan if available
 * @param {object} [params.contract] Contract if available
 * @param {number} [params.attemptNumber=1] Current attempt sequence number
 * @param {object} [params.userOverrides] User-specified timeout options
 * @returns {object} Calculated budget policy
 */
function deriveExecutionBudget(params = {}) {
  const {
    projectIntelligence = null,
    userIntent = null,
    taskPlan = null,
    contract = null,
    attemptNumber = 1,
    userOverrides = {}
  } = params;

  let category = 'standalone-html';

  const profileId = (projectIntelligence?.profileId || '').toLowerCase();
  const platform = (projectIntelligence?.platform || userIntent?.targetPlatform || '').toLowerCase();
  const deliverable = (userIntent?.deliverableType || '').toLowerCase();
  const rawText = `${userIntent?.rawPrompt || ''} ${userIntent?.prompt || ''} ${taskPlan?.taskDescription || ''}`.toLowerCase();
  const criteriaCount = contract?.acceptanceCriteria?.length || taskPlan?.acceptanceCriteria?.length || 0;
  const targetFilesCount = contract?.targetFiles?.length || taskPlan?.targetFiles?.length || 1;

  // Determine budget category
  if (
    deliverable.includes('html') ||
    rawText.includes('standalone html') ||
    rawText.includes('single html') ||
    rawText.includes('single-file') ||
    rawText.includes('landing page') ||
    (targetFilesCount === 1 && (taskPlan?.targetFile || '').endsWith('.html'))
  ) {
  } else if (
    deliverable.includes('bug') ||
    deliverable.includes('patch') ||
    rawText.includes('bug') ||
    rawText.includes('patch') ||
    (criteriaCount > 0 && criteriaCount <= 2 && targetFilesCount === 1)
  ) {
    category = 'small-bugfix';
  } else if (platform === 'fullstack' || profileId.includes('fastapi') || profileId.includes('fullstack') || (targetFilesCount >= 5 && criteriaCount >= 8)) {
    category = criteriaCount >= 12 ? 'complex-milestone' : 'fullstack';
  } else if (platform === 'frontend' || platform === 'web' || profileId.includes('react') || profileId.includes('vue')) {
    category = criteriaCount >= 10 ? 'complex-milestone' : 'react-frontend';
  } else if (criteriaCount >= 10 || targetFilesCount >= 4) {
    category = 'complex-milestone';
  }

  const base = BUDGET_PROFILES[category] || BUDGET_PROFILES['standalone-html'];

  // Scale worker budget slightly on subsequent attempts (revisions / resume)
  const attemptMultiplier = attemptNumber > 1 ? Math.min(1.0 + (attemptNumber - 1) * 0.15, 1.45) : 1.0;

  let planningTimeout = Math.round(base.planning);
  let workerTimeout = Math.round(base.worker * attemptMultiplier);
  let verificationTimeout = Math.round(base.verification);
  let testingTimeout = Math.round(base.testing);
  let reviewTimeout = Math.round(base.review);

  // Apply user overrides if specified and within safe limits
  if (userOverrides.planning !== undefined) {
    planningTimeout = Math.min(Math.max(Number(userOverrides.planning), 10000), 300000);
  }
  if (userOverrides.worker !== undefined) {
    workerTimeout = Math.min(Math.max(Number(userOverrides.worker), MIN_WORKER_TIMEOUT_MS), HARD_WORKER_CEILING_MS);
  }
  if (userOverrides.verification !== undefined) {
    verificationTimeout = Math.min(Math.max(Number(userOverrides.verification), 10000), 300000);
  }
  if (userOverrides.testing !== undefined) {
    testingTimeout = Math.min(Math.max(Number(userOverrides.testing), 10000), 300000);
  }
  if (userOverrides.review !== undefined) {
    reviewTimeout = Math.min(Math.max(Number(userOverrides.review), 10000), 300000);
  }

  // Soft deadline is set at 80% of the worker hard deadline
  const workerSoftDeadline = Math.round(workerTimeout * 0.8);

  // Phase 10.11.2: Explicit startup grace period and stage-aware inactivity policy
  // Distinguish startup model loading / context ingestion from active execution stalls.
  let startupGracePeriod = Math.min(
    180000, // 3 minutes safe upper bound for startup silence
    Math.max(
      Math.min(workerTimeout * 0.5, 30000),
      Math.round(workerTimeout * 0.6) // 60% of worker budget (e.g. 108s for 180s budget)
    )
  );
  if (userOverrides.startupGracePeriodMs !== undefined || userOverrides.startupGracePeriod !== undefined) {
    const userGrace = Number(userOverrides.startupGracePeriodMs || userOverrides.startupGracePeriod);
    if (!isNaN(userGrace) && userGrace > 0) {
      startupGracePeriod = Math.min(Math.max(userGrace, 500), workerTimeout);
    }
  }

  // Inactivity timeout applied once active progress has commenced
  let noProgressTimeout = Math.min(
    180000, // 3 minutes safe ceiling
    Math.max(
      Math.min(workerTimeout * 0.4, 20000),
      Math.round(workerTimeout * 0.4) // 40% of worker budget (e.g. 72s for 180s budget)
    )
  );
  if (userOverrides.noProgressTimeoutMs !== undefined || userOverrides.noProgressTimeout !== undefined) {
    const userNoProg = Number(userOverrides.noProgressTimeoutMs || userOverrides.noProgressTimeout);
    if (!isNaN(userNoProg) && userNoProg > 0) {
      noProgressTimeout = Math.min(Math.max(userNoProg, 500), workerTimeout);
    }
  }

  return {
    category,
    categoryName: base.name,
    attemptNumber,
    planningTimeoutMs: planningTimeout,
    workerTimeoutMs: workerTimeout,
    workerSoftDeadlineMs: workerSoftDeadline,
    startupGracePeriodMs: startupGracePeriod,
    noProgressTimeoutMs: noProgressTimeout,
    softExtensionMs: base.softExtension,
    maxSoftExtensions: base.maxExtensions,
    verificationTimeoutMs: verificationTimeout,
    testingTimeoutMs: testingTimeout,
    reviewTimeoutMs: reviewTimeout,
    totalTaskBudgetMs: Math.min(base.totalBudget, MAX_TASK_BUDGET_MS),
    maxContinuationAttempts: base.maxContinuationAttempts,
    timeouts: {
      planning: planningTimeout,
      worker: workerTimeout,
      verification: verificationTimeout,
      testing: testingTimeout,
      review: reviewTimeout
    }
  };
}

module.exports = {
  BUDGET_PROFILES,
  deriveExecutionBudget,
  MAX_TASK_BUDGET_MS,
  HARD_WORKER_CEILING_MS
};
