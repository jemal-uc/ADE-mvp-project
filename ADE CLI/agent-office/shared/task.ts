/**
 * ADE Task Management & Dispatch Contract (Phase 3)
 *
 * Defines the shared contract for task orchestration, intelligent agent assignment,
 * execution lifecycle events, approval governance, and parent-child delegation.
 */

import type { AgentRuntime } from './identity.js';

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

  /** Unique immutable identifier for the task (e.g. "task-1792163-ab12") */
  taskId: string;

  /** Short descriptive title */
  title: string;

  /** Full markdown instruction or objective for the agent */
  description: string;

  /** Current lifecycle status */
  status: TaskStatus;

  /** Urgency / priority level */
  priority: TaskPriority;

  /** Assigned agent display name (if assigned) */
  assignedAgentName?: string;

  /** Assigned agent persistent instance ID (from ADEAgentIdentity) */
  assignedInstanceId?: string;

  /** Active OS Process ID running the task (if active) */
  assignedPid?: number;

  /** Runtime provider requirement (e.g. "antigravity", "goose", "codex") */
  requiredRuntime?: AgentRuntime;

  /** Department requirement for scheduler matching */
  requiredDepartment?: string;

  /** Role requirement for scheduler matching */
  requiredRole?: string;

  /** Workspace / repository path where code execution occurs */
  workspacePath?: string;

  /** Display name of the workspace */
  projectName?: string;

  /** ISO timestamps */
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  deadline?: string;

  /** Origin of creation ("user", "orchestrator", "agent:<instanceId>") */
  createdBy: string;

  /** Whether execution requires human approval before proceeding */
  requiresApproval: boolean;

  /** Linked approval ID if awaiting decision */
  approvalId?: string;

  /** Delegation & Hierarchy */
  parentTaskId?: string;
  dependencyTaskIds?: string[];
  subtaskIds?: string[];
  delegationDepth?: number;

  /** Dispatch metadata */
  dispatchMode?: DispatchMode;
  assignmentReason?: string;
  executionCommand?: string;

  /** Safe execution results (no secret leaks) */
  resultSummary?: string;
  errorSummary?: string;
  artifacts?: string[];

  /** Fault tolerance & retries */
  retryCount?: number;
  maxRetries?: number;

  /** Phase 3.2: Execution Identity, Account Isolation & Accounting */
  agentId?: string;               // Persistent logical agent identity (e.g. "Atlas Supreme")
  residentPid?: number;           // Existing Antigravity IDE / CLI resident process PID
  workerPid?: number;             // Actual spawned CLI execution process PID
  currentExecutionId?: string;    // Active or latest execution attempt ID
  executionProfileId?: string;    // Profile configuration used by the spawned worker
  profileVerified?: boolean;      // True if backed by active host authentication credentials
  executionHistory?: ADETaskExecution[]; // Array of historical execution attempts

  /** Phase 6A: Multi-Account Isolation & Runtime Profile Routing */
  requiredRuntimeProfileId?: string;   // Requested or bound runtime profile requirement
  boundRuntimeProfileId?: string;      // Profile verified and used during dispatch
  routingDecisionRationale?: string;   // Explicit audit log for runtime selection/routing
  osUserContextId?: string;            // OS user context identifier (e.g. "gilberto-pc\\ade-research-runner")
  runnerEndpoint?: string;             // Runner loopback endpoint (e.g. "http://127.0.0.1:4635")

  /** Phase 6B.1: Dynamic Capability & Skill Registry */
  requiredCapabilities?: string[];     // Capability keys required for task execution

  /** Phase 6B.2: Native DAG Orchestration Metadata (Schema v7) */
  isMission?: boolean;                 // True if this task represents a mission root
  planId?: string;                     // Bound MissionPlan identifier
  planSchemaVersion?: number;          // Schema version of the MissionPlan
  dagStage?: number;                   // 0-indexed execution stage / parallel grouping
  topologicalDepth?: number;           // Longest dependency path depth in DAG
  dagState?: string;                   // Mission DAG state (planning, ready, scheduled, executing, completed, failed)
  dagManifestJson?: string;            // Full validated MissionPlan JSON manifest
  missionBudgetTokens?: number;        // Token budget cap for mission
  missionDeadline?: string;            // Deadline ISO timestamp
}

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

  /** Phase 6A: Multi-Account & Runner IPC Metadata */
  boundRuntimeProfileId?: string;
  runnerEndpoint?: string;
  osUserContextId?: string;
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
  requestedBy: string; // e.g. "Atlas (Worker)" or "system"
  actionType: ApprovalActionType;
  actionDetails: string;
  riskLevel: ApprovalRiskLevel;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionReason?: string;
}

export type TaskLifecycleEventType =
  | 'taskCreated'
  | 'taskQueued'
  | 'taskAssigned'
  | 'taskStarted'
  | 'taskProgress'
  | 'taskWaitingApproval'
  | 'taskBlocked'
  | 'taskCompleted'
  | 'taskFailed'
  | 'taskCancelled';

export interface TaskLifecycleEvent {
  eventId: string;
  taskId: string;
  eventType: TaskLifecycleEventType;
  timestamp: string;
  previousStatus?: TaskStatus;
  newStatus: TaskStatus;
  assignedInstanceId?: string;
  assignedAgentName?: string;
  message: string;
  data?: Record<string, unknown>;
}

export const CURRENT_TASK_SCHEMA_VERSION = 1;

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

export const VALID_STATUS_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  draft: ['queued', 'cancelled'],
  queued: ['assigned', 'running', 'waiting_approval', 'blocked', 'failed', 'cancelled'],
  assigned: ['running', 'waiting_approval', 'queued', 'blocked', 'cancelled'],
  running: ['assigned', 'queued', 'waiting_approval', 'blocked', 'completed', 'failed', 'cancelled'],
  waiting_approval: ['running', 'assigned', 'queued', 'blocked', 'failed', 'cancelled'],
  blocked: ['queued', 'assigned', 'running', 'failed', 'cancelled'],
  completed: ['queued'], // Allow re-opening / retrying
  failed: ['queued'],    // Allow manual retry
  cancelled: ['draft'],  // Allow revive to draft
};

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

export function isValidStatusTransition(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  const allowed = VALID_STATUS_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

export function validateTask(task: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!task || typeof task !== 'object') {
    return { valid: false, errors: ['Task must be an object'] };
  }

  const t = task as Record<string, unknown>;

  if (typeof t.schemaVersion !== 'number') {
    errors.push('schemaVersion must be a number');
  }
  if (typeof t.taskId !== 'string' || !t.taskId.trim()) {
    errors.push('taskId must be a non-empty string');
  }
  if (typeof t.title !== 'string' || !t.title.trim()) {
    errors.push('title must be a non-empty string');
  }
  if (typeof t.description !== 'string') {
    errors.push('description must be a string');
  }
  if (!STANDARD_TASK_STATUSES.includes(t.status as TaskStatus)) {
    errors.push(`Invalid status: ${String(t.status)}`);
  }
  if (!STANDARD_TASK_PRIORITIES.includes(t.priority as TaskPriority)) {
    errors.push(`Invalid priority: ${String(t.priority)}`);
  }
  if (typeof t.createdAt !== 'string' || Number.isNaN(Date.parse(t.createdAt))) {
    errors.push('createdAt must be a valid ISO date string');
  }

  // Delegation depth check (legacy hierarchical nesting)
  if (typeof t.delegationDepth === 'number' && t.delegationDepth > TASK_DELEGATION_LIMITS.MAX_DELEGATION_DEPTH) {
    errors.push(`delegationDepth exceeds maximum limit of ${TASK_DELEGATION_LIMITS.MAX_DELEGATION_DEPTH}`);
  }

  // Subtasks count check: mission roots support up to MAX_MISSION_SUBTASKS (50); normal tasks up to MAX_CHILD_TASKS (10)
  const maxAllowedSubtasks = t.isMission ? MISSION_LIMITS.MAX_MISSION_SUBTASKS : TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS;
  if (Array.isArray(t.subtaskIds) && t.subtaskIds.length > maxAllowedSubtasks) {
    errors.push(
      t.isMission
        ? `subtaskIds exceeds mission maximum limit of ${MISSION_LIMITS.MAX_MISSION_SUBTASKS}`
        : `subtaskIds exceeds maximum limit of ${TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS}`,
    );
  }

  return { valid: errors.length === 0, errors };
}

export function sanitizeTask(task: ADETask): ADETask {
  const clean: ADETask = {
    schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
    taskId: String(task.taskId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
    title: String(task.title || '').trim().slice(0, 128),
    description: String(task.description || '').trim().slice(0, 4096),
    status: STANDARD_TASK_STATUSES.includes(task.status) ? task.status : 'draft',
    priority: STANDARD_TASK_PRIORITIES.includes(task.priority) ? task.priority : 'normal',
    assignedAgentName: task.assignedAgentName ? String(task.assignedAgentName).trim().slice(0, 64) : undefined,
    assignedInstanceId: task.assignedInstanceId ? String(task.assignedInstanceId).trim().slice(0, 64) : undefined,
    assignedPid: typeof task.assignedPid === 'number' && Number.isInteger(task.assignedPid) && task.assignedPid > 0 ? task.assignedPid : undefined,
    requiredRuntime: task.requiredRuntime,
    requiredDepartment: task.requiredDepartment ? String(task.requiredDepartment).trim().slice(0, 64) : undefined,
    requiredRole: task.requiredRole ? String(task.requiredRole).trim().slice(0, 64) : undefined,
    workspacePath: task.workspacePath ? String(task.workspacePath).trim().slice(0, 260) : undefined,
    projectName: task.projectName ? String(task.projectName).trim().slice(0, 64) : undefined,
    createdAt: task.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    durationMs: typeof task.durationMs === 'number' && task.durationMs >= 0 ? Math.round(task.durationMs) : undefined,
    deadline: task.deadline,
    createdBy: String(task.createdBy || 'user').trim().slice(0, 64),
    requiresApproval: Boolean(task.requiresApproval),
    approvalId: task.approvalId ? String(task.approvalId).trim().slice(0, 64) : undefined,
    parentTaskId: task.parentTaskId ? String(task.parentTaskId).trim().slice(0, 64) : undefined,
    dependencyTaskIds: Array.isArray(task.dependencyTaskIds)
      ? task.dependencyTaskIds.map((id) => String(id).trim().slice(0, 64)).filter(Boolean)
      : [],
    subtaskIds: Array.isArray(task.subtaskIds)
      ? task.subtaskIds.map((id) => String(id).trim().slice(0, 64)).filter(Boolean).slice(0, task.isMission ? MISSION_LIMITS.MAX_MISSION_SUBTASKS : TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS)
      : [],
    delegationDepth: typeof task.delegationDepth === 'number' ? Math.max(0, Math.min(task.delegationDepth, TASK_DELEGATION_LIMITS.MAX_DELEGATION_DEPTH)) : 0,
    dispatchMode: task.dispatchMode === 'automatic' ? 'automatic' : 'manual',
    assignmentReason: task.assignmentReason ? String(task.assignmentReason).trim().slice(0, 256) : undefined,
    executionCommand: task.executionCommand ? String(task.executionCommand).trim().slice(0, 512) : undefined,
    resultSummary: task.resultSummary ? String(task.resultSummary).trim().slice(0, 2048) : undefined,
    errorSummary: task.errorSummary ? String(task.errorSummary).trim().slice(0, 2048) : undefined,
    artifacts: Array.isArray(task.artifacts)
      ? task.artifacts.map((a) => String(a).trim().slice(0, 260)).filter(Boolean)
      : [],
    retryCount: typeof task.retryCount === 'number' ? Math.max(0, task.retryCount) : 0,
    maxRetries: typeof task.maxRetries === 'number' ? Math.min(task.maxRetries, TASK_DELEGATION_LIMITS.MAX_RETRIES) : TASK_DELEGATION_LIMITS.MAX_RETRIES,
    agentId: task.agentId ? String(task.agentId).trim().slice(0, 64) : undefined,
    residentPid: typeof task.residentPid === 'number' && Number.isInteger(task.residentPid) && task.residentPid > 0 ? task.residentPid : undefined,
    workerPid: typeof task.workerPid === 'number' && Number.isInteger(task.workerPid) && task.workerPid > 0 ? task.workerPid : undefined,
    currentExecutionId: task.currentExecutionId ? String(task.currentExecutionId).trim().slice(0, 64) : undefined,
    executionProfileId: task.executionProfileId ? String(task.executionProfileId).trim().slice(0, 64) : undefined,
    profileVerified: typeof task.profileVerified === 'boolean' ? task.profileVerified : undefined,
    requiredRuntimeProfileId: task.requiredRuntimeProfileId ? String(task.requiredRuntimeProfileId).trim().slice(0, 64) : undefined,
    boundRuntimeProfileId: task.boundRuntimeProfileId ? String(task.boundRuntimeProfileId).trim().slice(0, 64) : undefined,
    routingDecisionRationale: task.routingDecisionRationale ? String(task.routingDecisionRationale).trim().slice(0, 512) : undefined,
    osUserContextId: task.osUserContextId ? String(task.osUserContextId).trim().slice(0, 128) : undefined,
    runnerEndpoint: task.runnerEndpoint ? String(task.runnerEndpoint).trim().slice(0, 256) : undefined,
    requiredCapabilities: Array.isArray(task.requiredCapabilities)
      ? task.requiredCapabilities.map((c) => String(c).trim().slice(0, 64)).filter(Boolean)
      : undefined,
    isMission: typeof task.isMission === 'boolean' ? task.isMission : undefined,
    planId: task.planId ? String(task.planId).trim().slice(0, 64) : undefined,
    planSchemaVersion: typeof task.planSchemaVersion === 'number' ? task.planSchemaVersion : undefined,
    dagStage: typeof task.dagStage === 'number' ? task.dagStage : undefined,
    topologicalDepth: typeof task.topologicalDepth === 'number' ? task.topologicalDepth : undefined,
    dagState: task.dagState ? String(task.dagState).trim().slice(0, 32) : undefined,
    dagManifestJson: task.dagManifestJson ? String(task.dagManifestJson) : undefined,
    missionBudgetTokens: typeof task.missionBudgetTokens === 'number' ? task.missionBudgetTokens : undefined,
    missionDeadline: task.missionDeadline ? String(task.missionDeadline) : undefined,
    executionHistory: Array.isArray(task.executionHistory)
      ? task.executionHistory.map((e) => sanitizeExecution(e))
      : [],
  };

  return clean;
}

export function sanitizeExecution(exec: ADETaskExecution): ADETaskExecution {
  return {
    executionId: String(exec.executionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
    taskId: String(exec.taskId || '').trim().slice(0, 64),
    missionId: exec.missionId ? String(exec.missionId).trim().slice(0, 64) : undefined,
    agentId: exec.agentId ? String(exec.agentId).trim().slice(0, 64) : undefined,
    instanceId: exec.instanceId ? String(exec.instanceId).trim().slice(0, 64) : undefined,
    residentPid: typeof exec.residentPid === 'number' && exec.residentPid > 0 ? exec.residentPid : undefined,
    workerPid: typeof exec.workerPid === 'number' && exec.workerPid > 0 ? exec.workerPid : undefined,
    executionProfileId: String(exec.executionProfileId || 'default').trim().slice(0, 64),
    profileVerified: Boolean(exec.profileVerified),
    boundRuntimeProfileId: exec.boundRuntimeProfileId ? String(exec.boundRuntimeProfileId).trim().slice(0, 64) : undefined,
    runnerEndpoint: exec.runnerEndpoint ? String(exec.runnerEndpoint).trim().slice(0, 256) : undefined,
    osUserContextId: exec.osUserContextId ? String(exec.osUserContextId).trim().slice(0, 128) : undefined,
    runtime: exec.runtime || 'antigravity',
    workspacePath: String(exec.workspacePath || '').trim().slice(0, 260),
    startedAt: exec.startedAt || new Date().toISOString(),
    completedAt: exec.completedAt,
    durationMs: typeof exec.durationMs === 'number' ? Math.max(0, Math.round(exec.durationMs)) : undefined,
    exitCode: typeof exec.exitCode === 'number' ? exec.exitCode : undefined,
    status: exec.status || 'running',
    resultSummary: exec.resultSummary ? String(exec.resultSummary).trim().slice(0, 2048) : undefined,
    errorSummary: exec.errorSummary ? String(exec.errorSummary).trim().slice(0, 2048) : undefined,
    artifacts: Array.isArray(exec.artifacts) ? exec.artifacts.map((a) => String(a).trim().slice(0, 260)).filter(Boolean) : [],
    artifactDetails: Array.isArray(exec.artifactDetails)
      ? exec.artifactDetails
          .filter((d) => d && typeof d === 'object')
          .map((d) => ({
            path: String(d.path || '').trim().slice(0, 260),
            name: String(d.name || '').trim().slice(0, 128),
            sizeBytes: typeof d.sizeBytes === 'number' ? Math.max(0, Math.round(d.sizeBytes)) : undefined,
            sha256: d.sha256 ? String(d.sha256).trim().slice(0, 64) : undefined,
          }))
      : undefined,
    executionCommand: exec.executionCommand ? String(exec.executionCommand).trim().slice(0, 512) : undefined,
  };
}

export function validateApproval(approval: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!approval || typeof approval !== 'object') {
    return { valid: false, errors: ['Approval must be an object'] };
  }

  const a = approval as Record<string, unknown>;
  if (typeof a.approvalId !== 'string' || !a.approvalId.trim()) {
    errors.push('approvalId must be a non-empty string');
  }
  if (typeof a.taskId !== 'string' || !a.taskId.trim()) {
    errors.push('taskId must be a non-empty string');
  }
  const validActions: ApprovalActionType[] = [
    'agent_launch',
    'command_execution',
    'workspace_access',
    'task_reassignment',
    'cancellation',
    'external_op',
  ];
  if (!validActions.includes(a.actionType as ApprovalActionType)) {
    errors.push(`Invalid actionType: ${String(a.actionType)}`);
  }
  const validRisks: ApprovalRiskLevel[] = ['low', 'medium', 'high', 'critical'];
  if (!validRisks.includes(a.riskLevel as ApprovalRiskLevel)) {
    errors.push(`Invalid riskLevel: ${String(a.riskLevel)}`);
  }
  const validStatuses: ApprovalStatus[] = ['pending', 'approved', 'rejected', 'deferred'];
  if (!validStatuses.includes(a.status as ApprovalStatus)) {
    errors.push(`Invalid status: ${String(a.status)}`);
  }

  return { valid: errors.length === 0, errors };
}

export function sanitizeApproval(approval: ADETaskApproval): ADETaskApproval {
  return {
    schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
    approvalId: String(approval.approvalId || '').trim().slice(0, 64),
    taskId: String(approval.taskId || '').trim().slice(0, 64),
    requestedBy: String(approval.requestedBy || 'system').trim().slice(0, 64),
    actionType: approval.actionType,
    actionDetails: String(approval.actionDetails || '').trim().slice(0, 1024),
    riskLevel: approval.riskLevel,
    status: approval.status,
    requestedAt: approval.requestedAt || new Date().toISOString(),
    decidedAt: approval.decidedAt,
    decidedBy: approval.decidedBy ? String(approval.decidedBy).trim().slice(0, 64) : undefined,
    decisionReason: approval.decisionReason ? String(approval.decisionReason).trim().slice(0, 512) : undefined,
  };
}
