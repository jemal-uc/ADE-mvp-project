/**
 * Webview Collaboration Contracts Mirror
 */

export const CURRENT_COLLABORATION_SCHEMA_VERSION = 1;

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
  recipientAgentId?: string;
  recipientAgentName?: string;
  recipientTeam?: string;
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
  isHypothesis: boolean;
}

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
