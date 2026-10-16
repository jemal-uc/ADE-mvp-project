/**
 * Inter-Agent Event Model & Dispatcher
 * Standardized communication foundation for observable agent-to-agent collaboration.
 * Enforces strict secret scrubbing and a 32KB payload boundary.
 */

const { redactSecrets } = require('./security');
const { addInterAgentEvent, getInterAgentEvents } = require('./db');

const MAX_PAYLOAD_BYTES = 32768; // 32 KB

const EVENT_TYPES = {
  TASK_ASSIGNED: 'TASK_ASSIGNED',
  DELEGATION_REQUESTED: 'DELEGATION_REQUESTED',
  PLAN_SUBMITTED: 'PLAN_SUBMITTED',
  IMPLEMENTATION_REQUESTED: 'IMPLEMENTATION_REQUESTED',
  IMPLEMENTATION_SUBMITTED: 'IMPLEMENTATION_SUBMITTED',
  QA_REVIEW_REQUESTED: 'QA_REVIEW_REQUESTED',
  QA_REVIEW_COMPLETED: 'QA_REVIEW_COMPLETED',
  TASK_APPROVED: 'TASK_APPROVED',
  TASK_REJECTED: 'TASK_REJECTED',
  ERROR_OCCURRED: 'ERROR_OCCURRED'
};

/**
 * Sanitizes secrets and enforces max 32KB byte limit on payload string.
 */
function sanitizeAndBoundPayload(payload) {
  if (payload === null || payload === undefined) {
    return null;
  }

  let str = '';
  if (typeof payload === 'string') {
    str = payload;
  } else {
    try {
      str = JSON.stringify(payload);
    } catch {
      str = String(payload);
    }
  }

  // 1. Redact secrets
  str = redactSecrets(str);

  // 2. Bound size to 32KB
  if (Buffer.byteLength(str, 'utf8') > MAX_PAYLOAD_BYTES) {
    // Truncate safely
    const buf = Buffer.from(str, 'utf8');
    const truncatedBuf = buf.subarray(0, MAX_PAYLOAD_BYTES - 64);
    str = truncatedBuf.toString('utf8') + ' ... [TRUNCATED: payload exceeded 32KB limit]';
  }

  return str;
}

/**
 * Records an inter-agent communication event in SQLite and returns the recorded record.
 */
function recordInterAgentEvent({ taskId, eventType, sourceAgent, targetAgent, payload }) {
  if (!taskId) throw new Error('taskId is required to record inter-agent event.');
  if (!eventType) throw new Error('eventType is required to record inter-agent event.');

  const sanitized = sanitizeAndBoundPayload(payload);

  const eventRecord = addInterAgentEvent({
    taskId,
    eventType,
    sourceAgent: sourceAgent || 'orchestrator',
    targetAgent: targetAgent || 'all',
    payload: sanitized
  });

  return eventRecord;
}

module.exports = {
  EVENT_TYPES,
  MAX_PAYLOAD_BYTES,
  sanitizeAndBoundPayload,
  recordInterAgentEvent,
  getInterAgentEvents
};
