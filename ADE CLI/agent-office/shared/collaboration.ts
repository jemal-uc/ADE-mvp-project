/**
 * Phase 4: Multi-Agent Collaboration, Task Handoff & Shared Intelligence
 *
 * Core shared contracts, validators, and sanitizers for:
 * - Central Agent Message Bus
 * - Task Handoff System
 * - Shared Memory & Knowledge Base with Governance
 * - Peer Review & Quality Assurance
 */

export const CURRENT_COLLABORATION_SCHEMA_VERSION = 1;

// --- 1. Agent Message Bus Types ---

export type AgentMessageType =
  | 'task_offer'
  | 'task_acceptance'
  | 'task_rejection'
  | 'progress_update'
  | 'clarification_request'
  | 'task_handoff'
  | 'handoff_acceptance'
  | 'review_request'
  | 'review_result'
  | 'memory_reference'
  | 'general_message';

export const STANDARD_MESSAGE_TYPES: AgentMessageType[] = [
  'task_offer',
  'task_acceptance',
  'task_rejection',
  'progress_update',
  'clarification_request',
  'task_handoff',
  'handoff_acceptance',
  'review_request',
  'review_result',
  'memory_reference',
  'general_message',
];

export type AgentMessageStatus = 'pending' | 'delivered' | 'acknowledged' | 'failed';

export interface AgentMessage {
  schemaVersion: number;
  messageId: string;
  conversationId: string;
  senderAgentId: string;
  senderAgentName?: string;
  recipientAgentId?: string; // Optional if broadcasting to a team
  recipientAgentName?: string;
  recipientTeam?: string;    // Department/team name for broadcasts
  taskId?: string;
  parentTaskId?: string;
  correlationId?: string;
  messageType: AgentMessageType;
  content: string;
  artifactReferences?: string[];
  createdAt: string;
  deliveredAt?: string;
  acknowledgedAt?: string;
  status: AgentMessageStatus;
}

// --- 2. Task Handoff Types ---

export type TaskHandoffStatus = 'pending' | 'accepted' | 'rejected' | 'completed';

export interface TaskHandoff {
  schemaVersion: number;
  handoffId: string;
  parentTaskId?: string;
  currentTaskId: string;
  sourceAgentId: string;
  sourceAgentName?: string;
  destinationAgentId: string;
  destinationAgentName?: string;
  objective: string;
  completedWork: string;
  remainingWork: string;
  workspacePath: string;
  relevantArtifactPaths: string[];
  importantConstraints: string[];
  outstandingDecisions: string[];
  expectedDeliverable: string;
  handoffTimestamp: string;
  status: TaskHandoffStatus;
  rejectionReason?: string;
  acceptedAt?: string;
  completedAt?: string;
  resultingTaskId?: string;
}

// --- 3. Shared Memory Types ---

export type MemoryScope = 'agent' | 'team' | 'project' | 'global';
export type MemoryApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface SharedMemory {
  schemaVersion: number;
  memoryId: string;
  scope: MemoryScope;
  ownerAgentId?: string;
  ownerAgentName?: string;
  department?: string;
  projectName?: string;
  title: string;
  summary: string;
  contentReference?: string;
  sourceTaskId?: string;
  sourceMessageId?: string;
  artifactReferences?: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  approvalStatus: MemoryApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  isHypothesis: boolean; // Distinguishes hypothesis vs verified fact
}

// --- 4. Peer Review Types ---

export type ReviewVerdict = 'approved' | 'rejected' | 'needs_revision';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ReviewFinding {
  severity: FindingSeverity;
  description: string;
  artifactReference?: string;
}

export interface AgentReview {
  schemaVersion: number;
  reviewId: string;
  taskId: string;
  reviewerAgentId: string;
  reviewerAgentName?: string;
  authorAgentId: string;
  authorAgentName?: string;
  verdict: ReviewVerdict;
  findings: ReviewFinding[];
  summary: string;
  createdAt: string;
  followUpTaskId?: string;
}

// --- 5. Secret Redaction / Sanitization ---

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z-_]{35}/g,                                        // Google API Key
  /ya29\.[0-9A-Za-z-_]+/g,                                         // Google OAuth token
  /sk-[a-zA-Z0-9_-]{20,}/g,                                        // OpenAI / Anthropic API Key
  /ghp_[a-zA-Z0-9]{36}/g,                                          // GitHub Personal Access Token
  /AKIA[0-9A-Z]{16}/g,                                             // AWS Access Key ID
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, // Private Keys
  /Bearer\s+[a-zA-Z0-9_.~+/-]+=*/gi,                               // Authorization Bearer token
  /password\s*[:=]\s*['"][^'"]+['"]/gi,                            // Password assignments
];

export function redactSecrets(text: string): string {
  if (!text || typeof text !== 'string') return '';
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }
  return result;
}

// --- 6. Sanitization Functions ---

export function sanitizeAgentMessage(msg: Partial<AgentMessage>): AgentMessage {
  return {
    schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
    messageId: String(msg.messageId || `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    conversationId: String(msg.conversationId || `conv-${Date.now().toString(36)}`).slice(0, 64),
    senderAgentId: String(msg.senderAgentId || '').trim().slice(0, 64),
    senderAgentName: msg.senderAgentName ? String(msg.senderAgentName).trim().slice(0, 64) : undefined,
    recipientAgentId: msg.recipientAgentId ? String(msg.recipientAgentId).trim().slice(0, 64) : undefined,
    recipientAgentName: msg.recipientAgentName ? String(msg.recipientAgentName).trim().slice(0, 64) : undefined,
    recipientTeam: msg.recipientTeam ? String(msg.recipientTeam).trim().slice(0, 64) : undefined,
    taskId: msg.taskId ? String(msg.taskId).trim().slice(0, 64) : undefined,
    parentTaskId: msg.parentTaskId ? String(msg.parentTaskId).trim().slice(0, 64) : undefined,
    correlationId: msg.correlationId ? String(msg.correlationId).trim().slice(0, 64) : undefined,
    messageType: STANDARD_MESSAGE_TYPES.includes(msg.messageType as AgentMessageType) ? (msg.messageType as AgentMessageType) : 'general_message',
    content: redactSecrets(String(msg.content || '').trim().slice(0, 8192)),
    artifactReferences: Array.isArray(msg.artifactReferences)
      ? msg.artifactReferences.map((ref) => String(ref).trim().slice(0, 260)).filter(Boolean)
      : [],
    createdAt: msg.createdAt || new Date().toISOString(),
    deliveredAt: msg.deliveredAt,
    acknowledgedAt: msg.acknowledgedAt,
    status: (['pending', 'delivered', 'acknowledged', 'failed'].includes(String(msg.status))
      ? msg.status
      : 'pending') as AgentMessageStatus,
  };
}

export function sanitizeTaskHandoff(h: Partial<TaskHandoff>): TaskHandoff {
  return {
    schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
    handoffId: String(h.handoffId || `hnd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    parentTaskId: h.parentTaskId ? String(h.parentTaskId).trim().slice(0, 64) : undefined,
    currentTaskId: String(h.currentTaskId || '').trim().slice(0, 64),
    sourceAgentId: String(h.sourceAgentId || '').trim().slice(0, 64),
    sourceAgentName: h.sourceAgentName ? String(h.sourceAgentName).trim().slice(0, 64) : undefined,
    destinationAgentId: String(h.destinationAgentId || '').trim().slice(0, 64),
    destinationAgentName: h.destinationAgentName ? String(h.destinationAgentName).trim().slice(0, 64) : undefined,
    objective: redactSecrets(String(h.objective || '').trim().slice(0, 1024)),
    completedWork: redactSecrets(String(h.completedWork || '').trim().slice(0, 4096)),
    remainingWork: redactSecrets(String(h.remainingWork || '').trim().slice(0, 4096)),
    workspacePath: String(h.workspacePath || '').trim().slice(0, 260),
    relevantArtifactPaths: Array.isArray(h.relevantArtifactPaths)
      ? h.relevantArtifactPaths.map((p) => String(p).trim().slice(0, 260)).filter(Boolean)
      : [],
    importantConstraints: Array.isArray(h.importantConstraints)
      ? h.importantConstraints.map((c) => redactSecrets(String(c).trim().slice(0, 512))).filter(Boolean)
      : [],
    outstandingDecisions: Array.isArray(h.outstandingDecisions)
      ? h.outstandingDecisions.map((d) => redactSecrets(String(d).trim().slice(0, 512))).filter(Boolean)
      : [],
    expectedDeliverable: redactSecrets(String(h.expectedDeliverable || '').trim().slice(0, 1024)),
    handoffTimestamp: h.handoffTimestamp || new Date().toISOString(),
    status: (['pending', 'accepted', 'rejected', 'completed'].includes(String(h.status))
      ? h.status
      : 'pending') as TaskHandoffStatus,
    rejectionReason: h.rejectionReason ? redactSecrets(String(h.rejectionReason).trim().slice(0, 512)) : undefined,
    acceptedAt: h.acceptedAt,
    completedAt: h.completedAt,
    resultingTaskId: h.resultingTaskId ? String(h.resultingTaskId).trim().slice(0, 64) : undefined,
  };
}

export function sanitizeSharedMemory(m: Partial<SharedMemory>): SharedMemory {
  const rawScope = String(m.scope);
  const scope: MemoryScope = ['agent', 'team', 'project', 'global'].includes(rawScope)
    ? (rawScope as MemoryScope)
    : 'team';

  // Governance: Global scope cannot be automatically approved unless explicitly designated
  const rawStatus = String(m.approvalStatus);
  const approvalStatus: MemoryApprovalStatus = ['pending', 'approved', 'rejected'].includes(rawStatus)
    ? (rawStatus as MemoryApprovalStatus)
    : (scope === 'global' ? 'pending' : 'approved');

  return {
    schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
    memoryId: String(m.memoryId || `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    scope,
    ownerAgentId: m.ownerAgentId ? String(m.ownerAgentId).trim().slice(0, 64) : undefined,
    ownerAgentName: m.ownerAgentName ? String(m.ownerAgentName).trim().slice(0, 64) : undefined,
    department: m.department ? String(m.department).trim().slice(0, 64) : undefined,
    projectName: m.projectName ? String(m.projectName).trim().slice(0, 64) : undefined,
    title: redactSecrets(String(m.title || '').trim().slice(0, 128)),
    summary: redactSecrets(String(m.summary || '').trim().slice(0, 4096)),
    contentReference: m.contentReference ? redactSecrets(String(m.contentReference).trim().slice(0, 512)) : undefined,
    sourceTaskId: m.sourceTaskId ? String(m.sourceTaskId).trim().slice(0, 64) : undefined,
    sourceMessageId: m.sourceMessageId ? String(m.sourceMessageId).trim().slice(0, 64) : undefined,
    artifactReferences: Array.isArray(m.artifactReferences)
      ? m.artifactReferences.map((ref) => String(ref).trim().slice(0, 260)).filter(Boolean)
      : [],
    tags: Array.isArray(m.tags)
      ? m.tags.map((tag) => String(tag).trim().toLowerCase().slice(0, 32)).filter(Boolean)
      : [],
    createdAt: m.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: String(m.createdBy || 'system').trim().slice(0, 64),
    approvalStatus,
    approvedBy: m.approvedBy ? String(m.approvedBy).trim().slice(0, 64) : undefined,
    approvedAt: m.approvedAt,
    isHypothesis: Boolean(m.isHypothesis),
  };
}

export function sanitizeAgentReview(r: Partial<AgentReview>): AgentReview {
  const rawVerdict = String(r.verdict);
  const verdict: ReviewVerdict = ['approved', 'rejected', 'needs_revision'].includes(rawVerdict)
    ? (rawVerdict as ReviewVerdict)
    : 'needs_revision';

  const findings: ReviewFinding[] = Array.isArray(r.findings)
    ? r.findings.map((f) => ({
        severity: (['critical', 'high', 'medium', 'low'].includes(String(f.severity))
          ? f.severity
          : 'medium') as FindingSeverity,
        description: redactSecrets(String(f.description || '').trim().slice(0, 1024)),
        artifactReference: f.artifactReference ? String(f.artifactReference).trim().slice(0, 260) : undefined,
      }))
    : [];

  return {
    schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
    reviewId: String(r.reviewId || `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    taskId: String(r.taskId || '').trim().slice(0, 64),
    reviewerAgentId: String(r.reviewerAgentId || '').trim().slice(0, 64),
    reviewerAgentName: r.reviewerAgentName ? String(r.reviewerAgentName).trim().slice(0, 64) : undefined,
    authorAgentId: String(r.authorAgentId || '').trim().slice(0, 64),
    authorAgentName: r.authorAgentName ? String(r.authorAgentName).trim().slice(0, 64) : undefined,
    verdict,
    findings,
    summary: redactSecrets(String(r.summary || '').trim().slice(0, 2048)),
    createdAt: r.createdAt || new Date().toISOString(),
    followUpTaskId: r.followUpTaskId ? String(r.followUpTaskId).trim().slice(0, 64) : undefined,
  };
}
