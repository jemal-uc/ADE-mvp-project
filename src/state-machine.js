/**
 * Task State Machine & Transition Engine
 * Validates strict lifecycle transitions across orchestration phases.
 */

const TASK_STATES = Object.freeze({
  QUEUED: 'QUEUED',
  PLANNING: 'PLANNING',
  IMPLEMENTING: 'IMPLEMENTING',
  VERIFYING: 'VERIFYING',
  TESTING: 'TESTING',
  REVIEWING: 'REVIEWING',
  REVISING: 'REVISING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  TIMED_OUT: 'TIMED_OUT',
  BLOCKED: 'BLOCKED',
  INTERRUPTED: 'INTERRUPTED',
  NEEDS_HUMAN_REVIEW: 'NEEDS_HUMAN_REVIEW'
});

const TERMINAL_STATES = new Set([
  TASK_STATES.COMPLETED,
  TASK_STATES.FAILED,
  TASK_STATES.CANCELLED,
  TASK_STATES.TIMED_OUT,
  TASK_STATES.BLOCKED,
  TASK_STATES.INTERRUPTED,
  TASK_STATES.NEEDS_HUMAN_REVIEW
]);

const VALID_TRANSITIONS = {
  [TASK_STATES.QUEUED]: new Set([
    TASK_STATES.PLANNING,
    TASK_STATES.CANCELLED,
    TASK_STATES.BLOCKED,
    TASK_STATES.FAILED,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.PLANNING]: new Set([
    TASK_STATES.IMPLEMENTING,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.FAILED,
    TASK_STATES.BLOCKED,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.IMPLEMENTING]: new Set([
    TASK_STATES.VERIFYING,
    TASK_STATES.TESTING,
    TASK_STATES.REVIEWING,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.FAILED,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.VERIFYING]: new Set([
    TASK_STATES.TESTING,
    TASK_STATES.REVIEWING,
    TASK_STATES.REVISING,
    TASK_STATES.NEEDS_HUMAN_REVIEW,
    TASK_STATES.BLOCKED,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.FAILED,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.TESTING]: new Set([
    TASK_STATES.VERIFYING,
    TASK_STATES.REVIEWING,
    TASK_STATES.REVISING,
    TASK_STATES.NEEDS_HUMAN_REVIEW,
    TASK_STATES.BLOCKED,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.FAILED,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.REVIEWING]: new Set([
    TASK_STATES.COMPLETED,
    TASK_STATES.REVISING,
    TASK_STATES.NEEDS_HUMAN_REVIEW,
    TASK_STATES.BLOCKED,
    TASK_STATES.FAILED,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.INTERRUPTED
  ]),
  [TASK_STATES.REVISING]: new Set([
    TASK_STATES.IMPLEMENTING,
    TASK_STATES.NEEDS_HUMAN_REVIEW,
    TASK_STATES.CANCELLED,
    TASK_STATES.TIMED_OUT,
    TASK_STATES.FAILED,
    TASK_STATES.INTERRUPTED
  ])
};

class InvalidStateTransitionError extends Error {
  constructor(fromState, toState) {
    super(`INVALID STATE TRANSITION: Cannot transition task from "${fromState}" to "${toState}".`);
    this.name = 'InvalidStateTransitionError';
    this.fromState = fromState;
    this.toState = toState;
  }
}

function isTerminalState(state) {
  return TERMINAL_STATES.has(state);
}

function canTransition(fromState, toState) {
  if (fromState === toState) return true;
  const allowed = VALID_TRANSITIONS[fromState];
  return Boolean(allowed && allowed.has(toState));
}

function validateTransition(fromState, toState) {
  if (!canTransition(fromState, toState)) {
    throw new InvalidStateTransitionError(fromState, toState);
  }
}

module.exports = {
  TASK_STATES,
  TERMINAL_STATES,
  InvalidStateTransitionError,
  isTerminalState,
  canTransition,
  validateTransition
};
