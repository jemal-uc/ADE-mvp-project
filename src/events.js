/**
 * Inter-Agent Communication Contract & Event Model (Phase 10.3)
 * Provides versioned, structured, auditable communication between orchestrator and specialist agents.
 * Enforces secret scrubbing, 32KB payload boundaries, and monotonic per-task ordering.
 */

const { redactSecrets } = require('./security');
const { addInterAgentEvent, getInterAgentEvents } = require('./db');
const EventEmitter = require('events');

const MAX_PAYLOAD_BYTES = 32768; // 32 KB
const SCHEMA_VERSION = '1.0';

/**
 * Standard Communication Event Classes (Phase 10.3 Taxonomy)
 */
const EVENT_CLASSES = {
  USER_TASK: 'USER_TASK',
  ANALYST_INSTRUCTION: 'ANALYST_INSTRUCTION',
  DELEGATION: 'DELEGATION',
  WORKER_RESPONSE: 'WORKER_RESPONSE',
  TOOL_ACTIVITY: 'TOOL_ACTIVITY',
  TEST_RESULT: 'TEST_RESULT',
  QA_FEEDBACK: 'QA_FEEDBACK',
  REVISION_REQUEST: 'REVISION_REQUEST',
  SYSTEM_EVENT: 'SYSTEM_EVENT'
};

/**
 * Legacy Phase 10.2 / 10.2.1 Event Types (Preserved for full backward compatibility)
 */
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
  ERROR_OCCURRED: 'ERROR_OCCURRED',
  // Direct inclusion of Phase 10.3 classes
  ...EVENT_CLASSES
};

/**
 * Maps legacy event types to Phase 10.3 structured event classes
 */
const LEGACY_TYPE_MAP = {
  TASK_ASSIGNED: EVENT_CLASSES.USER_TASK,
  DELEGATION_REQUESTED: EVENT_CLASSES.DELEGATION,
  PLAN_SUBMITTED: EVENT_CLASSES.ANALYST_INSTRUCTION,
  IMPLEMENTATION_REQUESTED: EVENT_CLASSES.DELEGATION,
  IMPLEMENTATION_SUBMITTED: EVENT_CLASSES.WORKER_RESPONSE,
  QA_REVIEW_REQUESTED: EVENT_CLASSES.DELEGATION,
  QA_REVIEW_COMPLETED: EVENT_CLASSES.QA_FEEDBACK,
  TASK_APPROVED: EVENT_CLASSES.SYSTEM_EVENT,
  TASK_REJECTED: EVENT_CLASSES.REVISION_REQUEST,
  ERROR_OCCURRED: EVENT_CLASSES.SYSTEM_EVENT
};

// Global event bus for real-time SSE streaming
class InterAgentEventBus extends EventEmitter {}
const eventBus = new InterAgentEventBus();
eventBus.setMaxListeners(200);

/**
 * Normalizes an event type to canonical Phase 10.3 taxonomy while preserving legacy identifiers.
 */
function normalizeEventType(type) {
  if (!type) return EVENT_CLASSES.SYSTEM_EVENT;
  const upper = String(type).toUpperCase().trim();
  if (EVENT_CLASSES[upper]) return EVENT_CLASSES[upper];
  if (LEGACY_TYPE_MAP[upper]) return LEGACY_TYPE_MAP[upper];
  return upper;
}

/**
 * Sanitizes secrets and enforces max 32KB byte limit on payload.
 * Preserves multi-byte UTF-8 character boundaries during truncation.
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

  // 2. Bound size to 32KB safely
  if (Buffer.byteLength(str, 'utf8') > MAX_PAYLOAD_BYTES) {
    const buf = Buffer.from(str, 'utf8');
    const truncatedBuf = buf.subarray(0, MAX_PAYLOAD_BYTES - 64);
    str = truncatedBuf.toString('utf8') + ' ... [TRUNCATED: payload exceeded 32KB limit]';
  }

  return str;
}

/**
 * Validates the schema of an outgoing inter-agent communication event.
 */
function validateEventSchema(evt) {
  if (!evt || typeof evt !== 'object') {
    throw new Error('Event must be a non-null object.');
  }
  if (!evt.taskId) {
    throw new Error('Field "taskId" is required for inter-agent event.');
  }
  if (!evt.eventType) {
    throw new Error('Field "eventType" is required for inter-agent event.');
  }
  const normalizedType = normalizeEventType(evt.eventType);
  return {
    ...evt,
    schemaVersion: SCHEMA_VERSION,
    eventType: normalizedType
  };
}

/**
 * Records a structured inter-agent communication event in SQLite and broadcasts to the SSE bus.
 *
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} params.eventType
 * @param {string} [params.senderAgentId]
 * @param {string} [params.recipientAgentId]
 * @param {string} [params.senderRole]
 * @param {string} [params.recipientRole]
 * @param {string} [params.message]
 * @param {any} [params.payload]
 * @param {Array<object>} [params.artifactReferences]
 * @param {string} [params.correlationId]
 * @param {string} [params.causationId]
 * @param {string} [params.executionStage]
 * @returns {object} The stored event record
 */
function recordInterAgentEvent(params) {
  validateEventSchema(params);

  const rawEventType = params.eventType || params.messageType || 'SYSTEM_EVENT';
  const canonicalClass = normalizeEventType(rawEventType);

  // Extract source and recipient identities
  const senderAgent = params.senderAgentId || params.sourceAgent || params.sender || 'orchestrator';
  const recipientAgent = params.recipientAgentId || params.targetAgent || params.recipient || 'all';

  let senderRole = params.senderRole || params.sender_role;
  if (!senderRole) {
    if (senderAgent.includes('analyst') || canonicalClass === EVENT_CLASSES.ANALYST_INSTRUCTION) {
      senderRole = 'analyst';
    } else if (senderAgent.includes('worker') || senderAgent.includes('antigravity') || canonicalClass === EVENT_CLASSES.WORKER_RESPONSE) {
      senderRole = 'worker';
    } else if (senderAgent.includes('qa') || senderAgent.includes('review') || canonicalClass === EVENT_CLASSES.QA_FEEDBACK) {
      senderRole = 'qa_reviewer';
    } else if (senderAgent.includes('user') || canonicalClass === EVENT_CLASSES.USER_TASK) {
      senderRole = 'user';
    } else {
      senderRole = 'system';
    }
  }

  let recipientRole = params.recipientRole || params.recipient_role;
  if (!recipientRole) {
    if (recipientAgent.includes('orchestrator')) {
      recipientRole = 'orchestrator';
    } else if (recipientAgent.includes('analyst')) {
      recipientRole = 'analyst';
    } else if (recipientAgent.includes('worker')) {
      recipientRole = 'worker';
    } else if (recipientAgent.includes('qa')) {
      recipientRole = 'qa_reviewer';
    } else {
      recipientRole = 'all';
    }
  }

  const rawMessage = params.message || `${canonicalClass} from ${senderAgent} to ${recipientAgent}`;
  const message = redactSecrets(rawMessage);
  const executionStage = params.executionStage || params.stage || 'QUEUED';

  const correlationId = params.correlationId || params.taskId;
  const causationId = params.causationId || null;

  const sanitizedPayload = sanitizeAndBoundPayload(params.payload);

  const eventRecord = addInterAgentEvent({
    taskId: params.taskId,
    schemaVersion: SCHEMA_VERSION,
    eventType: rawEventType,
    canonicalClass,
    senderAgent,
    recipientAgent,
    senderRole,
    recipientRole,
    message,
    payload: sanitizedPayload,
    artifacts: params.artifactReferences || params.artifacts || null,
    correlationId,
    causationId,
    executionStage
  });

  // Broadcast to live SSE stream listeners
  eventBus.emit('event', eventRecord);
  eventBus.emit(`task:${params.taskId}`, eventRecord);

  return eventRecord;
}

module.exports = {
  SCHEMA_VERSION,
  EVENT_CLASSES,
  EVENT_TYPES,
  LEGACY_TYPE_MAP,
  MAX_PAYLOAD_BYTES,
  normalizeEventType,
  sanitizeAndBoundPayload,
  validateEventSchema,
  recordInterAgentEvent,
  getInterAgentEvents,
  eventBus
};
