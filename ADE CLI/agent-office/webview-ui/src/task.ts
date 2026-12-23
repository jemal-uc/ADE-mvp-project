/**
 * ADE Task Management & Dispatch Contract (Browser Webview Mirror)
 */

export type AgentRuntime =
  | 'antigravity'
  | 'goose'
  | 'codex'
  | 'claude'
  | 'opencode'
  | 'grok'
  | 'other';

export type TaskStatus =
  | 'draft'
  | 'queued'
  | 'assigned'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskPriority = 'low' | 'normal' | 'high' | 'critical';

export type DispatchMode = 'manual' | 'automatic';

export interface ADETask {
  schemaVersion: number;
  taskId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedAgentName?: string;
  assignedInstanceId?: string;
  assignedPid?: number;
  requiredRuntime?: AgentRuntime;
  requiredDepartment?: string;
  requiredRole?: string;
  workspacePath?: string;
  projectName?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  deadline?: string;
  createdBy: string;
  requiresApproval: boolean;
  approvalId?: string;
  parentTaskId?: string;
  dependencyTaskIds?: string[];
  subtaskIds?: string[];
  delegationDepth?: number;
  dispatchMode?: DispatchMode;
  assignmentReason?: string;
  executionCommand?: string;
  resultSummary?: string;
  errorSummary?: string;
  artifacts?: string[];
  retryCount?: number;
  maxRetries?: number;

  /** Phase 3.2: Execution Identity, Account Isolation & Accounting */
  agentId?: string;
  residentPid?: number;
  workerPid?: number;
  currentExecutionId?: string;
  executionProfileId?: string;
  profileVerified?: boolean;
  executionHistory?: ADETaskExecution[];

  /** Phase 6A & 6A.3: Multi-Account Isolation, Runtime Profile Routing & Provenance */
  requiredRuntimeProfileId?: string;
  boundRuntimeProfileId?: string;
  routingDecisionRationale?: string;
  osUserContextId?: string;
  runnerEndpoint?: string;

  /** Phase 6B.1: Dynamic Capability & Skill Registry */
  requiredCapabilities?: string[];

  /** Phase 6B.2: Native DAG Orchestration Metadata (Schema v7) */
  isMission?: boolean;
  planId?: string;
  planSchemaVersion?: number;
  dagStage?: number;
  topologicalDepth?: number;
  dagState?: string;
  dagManifestJson?: string;
  missionBudgetTokens?: number;
  missionDeadline?: string;
}

export const TASK_DELEGATION_LIMITS = {
  MAX_DELEGATION_DEPTH: 3,
  MAX_CHILD_TASKS: 10,
  MAX_CONCURRENT_DISPATCH: 5,
  MAX_RETRIES: 3,
} as const;

export const MISSION_LIMITS = {
  MAX_MISSION_SUBTASKS: 50,
  MAX_DAG_DEPTH: 5,
  MAX_STAGE_CONCURRENCY: 8,
} as const;

export interface ADETaskExecution {
  executionId: string;
  taskId: string;
  missionId?: string;
  agentId?: string;
  instanceId?: string;
  residentPid?: number;
  workerPid?: number;
  executionProfileId: string;
  profileVerified: boolean;
  boundRuntimeProfileId?: string;
  runnerEndpoint?: string;
  osUserContextId?: string;
  runtime: AgentRuntime;
  workspacePath: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  exitCode?: number;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out';
  resultSummary?: string;
  errorSummary?: string;
  artifacts: string[];
  artifactDetails?: Array<{ path: string; name: string; sizeBytes?: number; sha256?: string }>;
  executionCommand?: string;
}

export type ApprovalActionType =
  | 'agent_launch'
  | 'command_execution'
  | 'workspace_access'
  | 'task_reassignment'
  | 'cancellation'
  | 'external_op';

export type ApprovalRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'deferred';

export interface ADETaskApproval {
  schemaVersion: number;
  approvalId: string;
  taskId: string;
  requestedBy: string;
  actionType: ApprovalActionType;
  actionDetails: string;
  riskLevel: ApprovalRiskLevel;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionReason?: string;
}

export const STANDARD_TASK_STATUSES: readonly TaskStatus[] = [
  'draft',
  'queued',
  'assigned',
  'running',
  'waiting_approval',
  'blocked',
  'completed',
  'failed',
  'cancelled',
] as const;

export const STANDARD_TASK_PRIORITIES: readonly TaskPriority[] = [
  'low',
  'normal',
  'high',
  'critical',
] as const;

export const STATUS_COLORS: Record<TaskStatus, string> = {
  draft: '#6B7280',            // Slate / Gray
  queued: '#9CA3AF',           // Light Gray
  assigned: '#3B82F6',         // Blue
  running: '#10B981',          // Emerald Green
  waiting_approval: '#F59E0B', // Amber
  blocked: '#EF4444',          // Red
  completed: '#059669',        // Dark Green
  failed: '#DC2626',           // Bright Red
  cancelled: '#4B5563',        // Dark Slate
};

export const PRIORITY_COLORS: Record<TaskPriority, string> = {
  low: '#9CA3AF',
  normal: '#3B82F6',
  high: '#F59E0B',
  critical: '#EF4444',
};
