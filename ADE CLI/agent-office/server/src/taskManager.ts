/**
 * Persistent Task Management & Dispatch Engine
 *
 * Implements atomic persistence, task lifecycle state transitions, intelligent
 * agent scheduling, approval governance, parent-child task delegation, and SSE broadcasting.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import type { CriticalPathInfo, MissionPlan } from '../../shared/missionPlan.js';
import type { RuntimeProfile } from '../../shared/runtime.js';
import {
  type ADETask,
  type ADETaskApproval,
  type ApprovalActionType,
  type ApprovalRiskLevel,
  type ApprovalStatus,
  CURRENT_TASK_SCHEMA_VERSION,
  type DispatchMode,
  isValidStatusTransition,
  MISSION_LIMITS,
  sanitizeApproval,
  sanitizeTask,
  TASK_DELEGATION_LIMITS,
  type TaskLifecycleEvent,
  type TaskLifecycleEventType,
  type TaskPriority,
  type TaskStatus,
  validateApproval,
  validateTask,
} from '../../shared/task.js';
import type { AppDatabase } from './db/database.js';
import { TaskRepository } from './db/repositories.js';
import { PlanValidator } from './orchestration/PlanValidator.js';

export interface TaskManagerOptions {
  storageDir?: string;
  tasksFileName?: string;
  approvalsFileName?: string;
  filePath?: string;
  maxConcurrentDispatch?: number;
  db?: AppDatabase;
  taskRepo?: TaskRepository;
}

export interface CreateMissionSubtasksParams {
  missionTaskId: string;
  plan: MissionPlan;
  subtaskOverrides?: Record<string, Partial<ADETask>>;
}

export interface CreateMissionSubtasksResult {
  missionTaskId: string;
  planId: string;
  subtasks: ADETask[];
  dependencyCount: number;
  stagesCount: number;
  criticalPath: CriticalPathInfo;
}

export interface AgentMatchResult {
  agent: ADEAgentIdentity;
  score: number;
  matchReasons: string[];
  eligible: boolean;
}

export class TaskManager {
  private readonly storageDir: string;
  private readonly tasksFilePath: string;
  private readonly approvalsFilePath: string;
  private readonly maxConcurrentDispatch: number;
  private db?: AppDatabase;
  private taskRepo?: TaskRepository;

  private tasks = new Map<string, ADETask>();
  private approvals = new Map<string, ADETaskApproval>();
  private lifecycleEvents: TaskLifecycleEvent[] = [];

  // Listeners for SSE broadcasting
  private eventListeners: ((event: TaskLifecycleEvent) => void)[] = [];

  constructor(options: TaskManagerOptions = {}) {
    if (options.filePath) {
      this.tasksFilePath = path.resolve(options.filePath);
      this.storageDir = path.dirname(this.tasksFilePath);
      this.approvalsFilePath = path.join(this.storageDir, 'approvals.json');
    } else {
      this.storageDir = path.resolve(options.storageDir || path.join(os.homedir(), '.agent-office'));
      this.tasksFilePath = path.join(this.storageDir, options.tasksFileName || 'tasks.json');
      this.approvalsFilePath = path.join(this.storageDir, options.approvalsFileName || 'approvals.json');
    }

    this.maxConcurrentDispatch = options.maxConcurrentDispatch || TASK_DELEGATION_LIMITS.MAX_CONCURRENT_DISPATCH;
    this.db = options.db;
    this.taskRepo = options.taskRepo || (options.db ? new TaskRepository(options.db) : undefined);
    this.load();
  }

  public setDatabase(db: AppDatabase, taskRepo?: TaskRepository): void {
    this.db = db;
    this.taskRepo = taskRepo || new TaskRepository(db);
  }

  public getMaxConcurrentDispatch(): number {
    return this.maxConcurrentDispatch;
  }

  public onLifecycleEvent(listener: (event: TaskLifecycleEvent) => void): () => void {
    this.eventListeners.push(listener);
    return () => {
      this.eventListeners = this.eventListeners.filter((l) => l !== listener);
    };
  }

  private emitEvent(
    taskId: string,
    eventType: TaskLifecycleEventType,
    newStatus: TaskStatus,
    previousStatus?: TaskStatus,
    message?: string,
    assignedInstanceId?: string,
    assignedAgentName?: string,
    data?: Record<string, unknown>,
  ): TaskLifecycleEvent {
    const event: TaskLifecycleEvent = {
      eventId: `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      taskId,
      eventType,
      timestamp: new Date().toISOString(),
      previousStatus,
      newStatus,
      assignedInstanceId,
      assignedAgentName,
      message: message || `Task ${taskId} transitioned to ${newStatus}`,
      data,
    };

    this.lifecycleEvents.push(event);
    if (this.lifecycleEvents.length > 500) {
      this.lifecycleEvents.shift();
    }

    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[TaskManager] Error in event listener:', err);
      }
    }

    return event;
  }

  /**
   * Loads tasks and approvals from disk.
   */
  public load(): void {
    this.tasks.clear();
    this.approvals.clear();

    // Load tasks
    if (fs.existsSync(this.tasksFilePath)) {
      try {
        const raw = fs.readFileSync(this.tasksFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as {
          schemaVersion?: number;
          tasks?: Record<string, ADETask>;
        };

        if (parsed && typeof parsed.tasks === 'object' && parsed.tasks !== null) {
          for (const [id, record] of Object.entries(parsed.tasks)) {
            if (!record || typeof record !== 'object') continue;
            const clean = sanitizeTask(record);
            this.tasks.set(id, clean);
          }
        }
      } catch (err) {
        console.warn(`[TaskManager] Warning: could not parse ${this.tasksFilePath}:`, err);
      }
    }

    // Load approvals
    if (fs.existsSync(this.approvalsFilePath)) {
      try {
        const raw = fs.readFileSync(this.approvalsFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as {
          schemaVersion?: number;
          approvals?: Record<string, ADETaskApproval>;
        };

        if (parsed && typeof parsed.approvals === 'object' && parsed.approvals !== null) {
          for (const [id, record] of Object.entries(parsed.approvals)) {
            if (!record || typeof record !== 'object') continue;
            const clean = sanitizeApproval(record);
            this.approvals.set(id, clean);
          }
        }
      } catch (err) {
        console.warn(`[TaskManager] Warning: could not parse ${this.approvalsFilePath}:`, err);
      }
    }
  }

  /**
   * Persists tasks and approvals atomically to disk.
   */
  public save(): void {
    try {
      fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });

      // Save tasks
      const tasksTmp = path.join(
        this.storageDir,
        `tasks.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
      );
      const tasksPayload = {
        schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        tasks: Object.fromEntries(this.tasks.entries()),
      };
      fs.writeFileSync(tasksTmp, JSON.stringify(tasksPayload, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });

      try {
        fs.renameSync(tasksTmp, this.tasksFilePath);
      } catch {
        fs.copyFileSync(tasksTmp, this.tasksFilePath);
        try { fs.unlinkSync(tasksTmp); } catch { /* ignore */ }
      }

      // Save approvals
      const approvalsTmp = path.join(
        this.storageDir,
        `approvals.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
      );
      const approvalsPayload = {
        schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        approvals: Object.fromEntries(this.approvals.entries()),
      };
      fs.writeFileSync(approvalsTmp, JSON.stringify(approvalsPayload, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });

      try {
        fs.renameSync(approvalsTmp, this.approvalsFilePath);
      } catch {
        fs.copyFileSync(approvalsTmp, this.approvalsFilePath);
        try { fs.unlinkSync(approvalsTmp); } catch { /* ignore */ }
      }
    } catch (err) {
      console.error(`[TaskManager] Failed to save tasks to ${this.tasksFilePath}:`, err);
    }
  }

  /**
   * Creates a new task.
   */
  public createTask(candidate: Partial<ADETask> & { title: string; description?: string }): ADETask {
    const taskId =
      candidate.taskId?.trim().replace(/[^a-zA-Z0-9_-]/g, '') ||
      `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const now = new Date().toISOString();
    const initialStatus: TaskStatus = candidate.status || (candidate.requiresApproval ? 'waiting_approval' : 'queued');

    const raw: ADETask = {
      schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
      taskId,
      title: candidate.title.trim(),
      description: candidate.description?.trim() || '',
      status: initialStatus,
      priority: (candidate.priority as TaskPriority) || 'normal',
      assignedAgentName: candidate.assignedAgentName,
      assignedInstanceId: candidate.assignedInstanceId,
      assignedPid: candidate.assignedPid,
      requiredRuntime: candidate.requiredRuntime,
      requiredDepartment: candidate.requiredDepartment,
      requiredRole: candidate.requiredRole,
      workspacePath: candidate.workspacePath,
      projectName: candidate.projectName || (candidate.workspacePath ? path.basename(candidate.workspacePath) : undefined),
      createdAt: candidate.createdAt || now,
      updatedAt: now,
      startedAt: candidate.startedAt,
      completedAt: candidate.completedAt,
      deadline: candidate.deadline,
      createdBy: candidate.createdBy || 'user',
      requiresApproval: Boolean(candidate.requiresApproval),
      approvalId: candidate.approvalId,
      parentTaskId: candidate.parentTaskId,
      dependencyTaskIds: candidate.dependencyTaskIds || [],
      subtaskIds: candidate.subtaskIds || [],
      delegationDepth: candidate.delegationDepth || 0,
      dispatchMode: candidate.dispatchMode || (candidate.assignedInstanceId ? 'manual' : 'automatic'),
      assignmentReason: candidate.assignmentReason,
      executionCommand: candidate.executionCommand,
      resultSummary: candidate.resultSummary,
      errorSummary: candidate.errorSummary,
      agentId: candidate.agentId || candidate.assignedAgentName,
      residentPid: candidate.residentPid || candidate.assignedPid,
      workerPid: candidate.workerPid,
      currentExecutionId: candidate.currentExecutionId,
      executionProfileId: candidate.executionProfileId,
      profileVerified: candidate.profileVerified,
      requiredRuntimeProfileId: candidate.requiredRuntimeProfileId,
      boundRuntimeProfileId: candidate.boundRuntimeProfileId,
      routingDecisionRationale: candidate.routingDecisionRationale,
      executionHistory: candidate.executionHistory || [],
      artifacts: candidate.artifacts || [],
      retryCount: candidate.retryCount || 0,
      maxRetries: candidate.maxRetries || TASK_DELEGATION_LIMITS.MAX_RETRIES,
    };

    const validation = validateTask(raw);
    if (!validation.valid) {
      throw new Error(`Invalid task specification: ${validation.errors.join('; ')}`);
    }

    const clean = sanitizeTask(raw);

    // If requires approval, automatically register a pending approval record
    if (clean.requiresApproval && !clean.approvalId) {
      const approval = this.createApprovalRecord({
        taskId: clean.taskId,
        requestedBy: clean.createdBy,
        actionType: 'task_reassignment',
        actionDetails: `Execution authorization requested for task "${clean.title}"`,
        riskLevel: clean.priority === 'critical' ? 'critical' : clean.priority === 'high' ? 'high' : 'medium',
      });
      clean.approvalId = approval.approvalId;
      clean.status = 'waiting_approval';
    }

    this.tasks.set(clean.taskId, clean);

    this.emitEvent(
      clean.taskId,
      'taskCreated',
      clean.status,
      undefined,
      `Task "${clean.title}" created (${clean.status})`,
      clean.assignedInstanceId,
      clean.assignedAgentName,
    );

    if (clean.status === 'queued') {
      this.emitEvent(clean.taskId, 'taskQueued', 'queued', 'draft', `Task "${clean.title}" queued for dispatch`);
    } else if (clean.status === 'waiting_approval') {
      this.emitEvent(
        clean.taskId,
        'taskWaitingApproval',
        'waiting_approval',
        undefined,
        `Task "${clean.title}" is awaiting administrative approval`,
      );
    }

    this.save();
    return clean;
  }

  /**
   * Updates an existing task with status transition validation.
   */
  public updateTask(
    taskId: string,
    updates: Partial<Omit<ADETask, 'taskId' | 'schemaVersion' | 'createdAt'>>,
  ): ADETask {
    const existing = this.tasks.get(taskId);
    if (!existing) {
      throw new Error(`Task not found: ${taskId}`);
    }

    const previousStatus = existing.status;
    let newStatus = existing.status;

    if (updates.status && updates.status !== existing.status) {
      if (!isValidStatusTransition(existing.status, updates.status)) {
        throw new Error(
          `Invalid state transition: Cannot transition from ${existing.status} to ${updates.status}`,
        );
      }
      newStatus = updates.status;
    }

    // Merge fields
    const updatedRaw: ADETask = {
      ...existing,
      ...updates,
      taskId: existing.taskId,
      schemaVersion: existing.schemaVersion,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
      status: newStatus,
    };

    if (newStatus === 'running' && !existing.startedAt) {
      updatedRaw.startedAt = new Date().toISOString();
    }
    if ((newStatus === 'completed' || newStatus === 'failed' || newStatus === 'cancelled') && !existing.completedAt) {
      updatedRaw.completedAt = new Date().toISOString();
    }

    // Check parent task constraints: Parent cannot complete if mandatory child tasks are pending/failed
    if (previousStatus !== 'completed' && newStatus === 'completed' && updatedRaw.subtaskIds && updatedRaw.subtaskIds.length > 0) {
      const unfinished = updatedRaw.subtaskIds.filter((subId) => {
        const sub = this.tasks.get(subId);
        return sub && sub.status !== 'completed';
      });
      if (unfinished.length > 0) {
        throw new Error(
          `Cannot complete parent task "${taskId}": ${unfinished.length} child tasks are still unfinished (${unfinished.join(', ')})`,
        );
      }
    }

    const clean = sanitizeTask(updatedRaw);
    this.tasks.set(taskId, clean);

    // Emit transition event if status changed
    if (newStatus !== previousStatus) {
      const eventTypeMap: Record<TaskStatus, TaskLifecycleEventType> = {
        draft: 'taskCreated',
        queued: 'taskQueued',
        assigned: 'taskAssigned',
        running: 'taskStarted',
        waiting_approval: 'taskWaitingApproval',
        blocked: 'taskBlocked',
        completed: 'taskCompleted',
        failed: 'taskFailed',
        cancelled: 'taskCancelled',
      };

      this.emitEvent(
        taskId,
        eventTypeMap[newStatus],
        newStatus,
        previousStatus,
        updates.resultSummary || updates.errorSummary || `Task ${taskId} transitioned to ${newStatus}`,
        clean.assignedInstanceId,
        clean.assignedAgentName,
        { resultSummary: clean.resultSummary, errorSummary: clean.errorSummary },
      );
    } else if (updates.resultSummary || updates.errorSummary) {
      this.emitEvent(
        taskId,
        'taskProgress',
        clean.status,
        clean.status,
        `Task progress updated: ${clean.resultSummary || clean.errorSummary}`,
        clean.assignedInstanceId,
        clean.assignedAgentName,
      );
    }

    this.save();
    return clean;
  }

  /**
   * Retrieves a task by ID.
   */
  public getTask(taskId: string): ADETask | undefined {
    return this.tasks.get(taskId);
  }

  /**
   * Lists tasks with optional filtering.
   */
  public listTasks(filter: {
    status?: TaskStatus;
    priority?: TaskPriority;
    department?: string;
    assignedInstanceId?: string;
    parentTaskId?: string;
    search?: string;
  } = {}): ADETask[] {
    let result = [...this.tasks.values()];

    if (filter.status) {
      result = result.filter((t) => t.status === filter.status);
    }
    if (filter.priority) {
      result = result.filter((t) => t.priority === filter.priority);
    }
    if (filter.department) {
      result = result.filter((t) => t.requiredDepartment === filter.department);
    }
    if (filter.assignedInstanceId) {
      result = result.filter((t) => t.assignedInstanceId === filter.assignedInstanceId);
    }
    if (filter.parentTaskId !== undefined) {
      result = result.filter((t) => t.parentTaskId === filter.parentTaskId);
    }
    if (filter.search) {
      const q = filter.search.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.taskId.toLowerCase().includes(q) ||
          (t.assignedAgentName && t.assignedAgentName.toLowerCase().includes(q)),
      );
    }

    return result.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  /**
   * Deletes a task by ID.
   */
  public deleteTask(taskId: string): boolean {
    const existing = this.tasks.get(taskId);
    if (!existing) return false;

    // Remove from parent's subtasks if applicable
    if (existing.parentTaskId) {
      const parent = this.tasks.get(existing.parentTaskId);
      if (parent && parent.subtaskIds) {
        parent.subtaskIds = parent.subtaskIds.filter((id) => id !== taskId);
      }
    }

    this.tasks.delete(taskId);
    this.save();
    return true;
  }

  /**
   * Intelligent Agent Matching / Scheduler.
   */
  public findEligibleAgents(
    task: ADETask,
    availableAgents: ADEAgentIdentity[],
    runtimeProfiles?: RuntimeProfile[],
    agentCapabilitiesMap?: Map<string, string[]> | Record<string, string[]>,
  ): AgentMatchResult[] {
    const results: AgentMatchResult[] = [];

    // Count current active tasks per agent instance
    const activeTaskCounts = new Map<string, number>();
    for (const t of this.tasks.values()) {
      if ((t.status === 'running' || t.status === 'assigned') && t.assignedInstanceId) {
        activeTaskCounts.set(
          t.assignedInstanceId,
          (activeTaskCounts.get(t.assignedInstanceId) || 0) + 1,
        );
      }
    }

    for (const agent of availableAgents) {
      let score = 100;
      const reasons: string[] = [];
      let eligible = true;

      // 1. Availability check: Process must be running
      if (agent.processId <= 0) {
        eligible = false;
        score -= 100;
        reasons.push('Agent is currently offline (no active OS process)');
      } else {
        reasons.push(`Agent is online (PID ${agent.processId})`);
      }

      // 2. Department matching
      if (task.requiredDepartment) {
        if (agent.department.toLowerCase() === task.requiredDepartment.toLowerCase()) {
          score += 30;
          reasons.push(`Department match: ${agent.department}`);
        } else {
          score -= 40;
          reasons.push(`Department mismatch: required "${task.requiredDepartment}", agent has "${agent.department}"`);
        }
      }

      // 3. Role matching
      if (task.requiredRole) {
        if (agent.role.toLowerCase() === task.requiredRole.toLowerCase()) {
          score += 25;
          reasons.push(`Role match: ${agent.role}`);
        } else {
          score -= 20;
          reasons.push(`Role mismatch: required "${task.requiredRole}", agent has "${agent.role}"`);
        }
      }

      // 4. Runtime compatibility
      if (task.requiredRuntime) {
        if (agent.runtime.toLowerCase() === task.requiredRuntime.toLowerCase()) {
          score += 20;
          reasons.push(`Runtime match: ${agent.runtime}`);
        } else {
          eligible = false;
          score -= 80;
          reasons.push(`Runtime incompatible: required "${task.requiredRuntime}", agent uses "${agent.runtime}"`);
        }
      }

      // 5. Workload penalty
      const currentLoad = activeTaskCounts.get(agent.instanceId) || 0;
      if (currentLoad > 0) {
        const penalty = currentLoad * 15;
        score -= penalty;
        reasons.push(`Active workload penalty: ${currentLoad} running task(s) (-${penalty} pts)`);
      } else {
        reasons.push('Zero active workload (+10 pts bonus)');
        score += 10;
      }

      // 6. Workspace compatibility
      if (task.workspacePath && agent.workspacePath) {
        if (path.resolve(task.workspacePath).toLowerCase() === path.resolve(agent.workspacePath).toLowerCase()) {
          score += 20;
          reasons.push(`Workspace aligned: ${path.basename(agent.workspacePath)}`);
        }
      }

      // 7. Runtime Profile matching & disambiguation
      if (task.requiredRuntimeProfileId) {
        const reqId = task.requiredRuntimeProfileId.toLowerCase().trim();
        let targetProfile: RuntimeProfile | undefined;
        if (runtimeProfiles && runtimeProfiles.length > 0) {
          targetProfile = runtimeProfiles.find(
            (p) =>
              p.runtimeProfileId.toLowerCase() === reqId ||
              p.displayLabel.toLowerCase() === reqId,
          );
        }

        if (targetProfile) {
          if (targetProfile.verificationStatus !== 'verified') {
            eligible = false;
            score -= 100;
            reasons.push(`Target runtime profile "${targetProfile.displayLabel}" is not verified (${targetProfile.verificationStatus})`);
          } else if (targetProfile.status !== 'online') {
            eligible = false;
            score -= 100;
            reasons.push(`Target runtime profile "${targetProfile.displayLabel}" is offline`);
          } else {
            const isAssociated =
              (agent.runtimeProfileId && agent.runtimeProfileId.toLowerCase() === targetProfile.runtimeProfileId.toLowerCase()) ||
              (targetProfile.associatedAgentIds &&
                targetProfile.associatedAgentIds.some(
                  (id) =>
                    id.toLowerCase() === agent.agentName.toLowerCase() ||
                    id.toLowerCase() === agent.instanceId.toLowerCase(),
                ));

            if (isAssociated) {
              score += 35;
              reasons.push(`Associated with requested runtime profile: ${targetProfile.displayLabel}`);
            } else {
              eligible = false;
              score -= 100;
              reasons.push(`Agent is not associated with requested runtime profile "${targetProfile.displayLabel}"`);
            }
          }
        } else if (runtimeProfiles && runtimeProfiles.length > 0) {
          eligible = false;
          score -= 100;
          reasons.push(`Requested runtime profile "${task.requiredRuntimeProfileId}" is not registered`);
        }
      } else if (runtimeProfiles && runtimeProfiles.length > 0) {
        // Auto-schedule mode: evaluate available verified online profiles for candidate
        const associatedProfiles = runtimeProfiles.filter(
          (p) =>
            (agent.runtimeProfileId && agent.runtimeProfileId.toLowerCase() === p.runtimeProfileId.toLowerCase()) ||
            (p.associatedAgentIds &&
              p.associatedAgentIds.some(
                (id) =>
                  id.toLowerCase() === agent.agentName.toLowerCase() ||
                  id.toLowerCase() === agent.instanceId.toLowerCase(),
              )),
        );

        if (associatedProfiles.length > 0) {
          const verifiedOnline = associatedProfiles.filter(
            (p) => p.verificationStatus === 'verified' && p.status === 'online',
          );
          if (verifiedOnline.length > 0) {
            score += 15;
            reasons.push(`Associated with verified online runtime: ${verifiedOnline.map((p) => p.displayLabel).join(', ')}`);

            // Department affinity bonus for duplicate agent disambiguation (e.g. Athena in Research vs Engineering)
            if (task.requiredDepartment) {
              const deptLower = task.requiredDepartment.toLowerCase();
              if (deptLower.includes('research') && verifiedOnline.some((p) => p.runtimeProfileId === 'profile-research-isolated')) {
                score += 20;
                reasons.push('Research department affinity matched isolated profile');
              } else if (!deptLower.includes('research') && verifiedOnline.some((p) => p.runtimeProfileId === 'profile-host-default')) {
                score += 10;
                reasons.push('Default host profile affinity matched standard department');
              }
            }
          } else {
            score -= 30;
            reasons.push(`Associated profile(s) offline or unverified: ${associatedProfiles.map((p) => p.displayLabel).join(', ')}`);
          }
        }
      }

      // 8. Deterministic Capability Eligibility Matching (Phase 6B.1)
      if (task.requiredCapabilities && task.requiredCapabilities.length > 0) {
        let agentCaps: string[] = [];
        if (agentCapabilitiesMap) {
          if (agentCapabilitiesMap instanceof Map) {
            agentCaps =
              agentCapabilitiesMap.get(agent.agentName) ||
              agentCapabilitiesMap.get(agent.instanceId) ||
              [];
          } else {
            agentCaps =
              agentCapabilitiesMap[agent.agentName] ||
              agentCapabilitiesMap[agent.instanceId] ||
              [];
          }
        }

        const agentCapsLower = agentCaps.map((c) => c.toLowerCase().trim());
        const missingCaps = task.requiredCapabilities.filter(
          (req) => !agentCapsLower.includes(req.toLowerCase().trim()),
        );

        if (missingCaps.length > 0) {
          eligible = false;
          score = 0;
          reasons.push(`Missing required capability: ${missingCaps.join(', ')}`);
        } else {
          reasons.push(`Satisfies required capabilities: ${task.requiredCapabilities.join(', ')}`);
        }
      }

      results.push({
        agent,
        score: Math.max(0, score),
        matchReasons: reasons,
        eligible: eligible && score > 0,
      });
    }

    return results.sort((a, b) => b.score - a.score);
  }

  /**
   * Assigns an agent to a task.
   */
  public assignTask(
    taskId: string,
    agent: ADEAgentIdentity,
    mode: DispatchMode = 'manual',
    reason?: string,
  ): ADETask {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }

    return this.updateTask(taskId, {
      status: 'assigned',
      assignedAgentName: agent.agentName,
      assignedInstanceId: agent.instanceId,
      assignedPid: agent.processId > 0 ? agent.processId : undefined,
      dispatchMode: mode,
      assignmentReason: reason || (mode === 'automatic' ? 'Auto-assigned by ADE Scheduler' : 'Manually assigned by user'),
    });
  }

  /**
   * Creates a child subtask under a parent task with strict delegation constraints.
   */
  public createSubtask(parentTaskId: string, candidate: Partial<ADETask> & { title: string }): ADETask {
    const parent = this.tasks.get(parentTaskId);
    if (!parent) {
      throw new Error(`Parent task not found: ${parentTaskId}`);
    }

    const currentDepth = parent.delegationDepth || 0;
    if (currentDepth >= TASK_DELEGATION_LIMITS.MAX_DELEGATION_DEPTH) {
      throw new Error(
        `Delegation depth limit reached: maximum allowed depth is ${TASK_DELEGATION_LIMITS.MAX_DELEGATION_DEPTH}`,
      );
    }

    if (parent.subtaskIds && parent.subtaskIds.length >= TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS) {
      throw new Error(
        `Child task limit reached: parent "${parentTaskId}" already has ${TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS} subtasks`,
      );
    }

    const subtask = this.createTask({
      ...candidate,
      parentTaskId,
      delegationDepth: currentDepth + 1,
      workspacePath: candidate.workspacePath || parent.workspacePath,
      projectName: candidate.projectName || parent.projectName,
      createdBy: candidate.createdBy || `parent:${parentTaskId}`,
    });

    // Update parent's subtaskIds list
    const updatedSubtaskIds = [...(parent.subtaskIds || []), subtask.taskId];
    this.updateTask(parentTaskId, { subtaskIds: updatedSubtaskIds });

    return subtask;
  }

  /**
   * Creates and registers a full set of DAG subtasks for a verified Mission root task.
   *
   * Enforces:
   * - Mission root existence, non-terminal state, and planId binding.
   * - Full plan validation via PlanValidator (acyclicity, maxSubtasks <= 50, maxDagDepth <= 5).
   * - Deterministic stage and depth mapping (subtasks have delegationDepth = 1, DAG depth in topologicalDepth).
   * - Atomic persistence: transactional write in SQLite (when db is configured) and in-memory rollback safety.
   * - Dependency edge registration in task_dependencies.
   */
  public createMissionSubtasks(params: CreateMissionSubtasksParams): CreateMissionSubtasksResult {
    const { missionTaskId, plan, subtaskOverrides } = params;

    // 1. Root Task Verification
    const root = this.tasks.get(missionTaskId);
    if (!root) {
      throw new Error(`Mission root task not found: ${missionTaskId}`);
    }

    if (root.status === 'completed' || root.status === 'cancelled' || root.status === 'failed') {
      throw new Error(`Cannot attach mission subtasks to terminal task "${missionTaskId}" (status: ${root.status})`);
    }

    if (root.planId && root.planId !== plan.planId) {
      throw new Error(`Mission root plan ID mismatch: expected "${root.planId}", received "${plan.planId}"`);
    }

    // 2. Validate plan with PlanValidator (enforces acyclicity, depth <= 5, subtasks <= 50, unique IDs, valid refs)
    const validator = new PlanValidator({
      maxSubtasks: MISSION_LIMITS.MAX_MISSION_SUBTASKS,
      maxDagDepth: MISSION_LIMITS.MAX_DAG_DEPTH,
      maxParallelSubtasks: MISSION_LIMITS.MAX_STAGE_CONCURRENCY,
    });

    const validation = validator.validate(plan);
    if (!validation.isValid) {
      throw new Error(`Invalid mission plan: ${validation.errors.map((e) => e.message).join('; ')}`);
    }

    const graphAnalysis = validation.graphAnalysis!;
    const now = new Date().toISOString();

    // 3. Map subtask IDs to unique ADE task IDs
    const subtaskIdToTaskId = new Map<string, string>();
    for (const st of plan.subtasks) {
      const sanitizedSubtaskId = String(st.subtaskId).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      const childTaskId = `task-${missionTaskId.replace(/^task-/, '')}-${sanitizedSubtaskId}`;
      subtaskIdToTaskId.set(st.subtaskId, childTaskId);
    }

    // 4. Construct Subtask Entities & Dependency Entries
    const createdSubtasks: ADETask[] = [];
    const dependencyEntries: Array<{ taskId: string; depTaskId: string }> = [];

    for (const st of plan.subtasks) {
      const childTaskId = subtaskIdToTaskId.get(st.subtaskId)!;
      const childDepTaskIds = st.dependencies.map((depId) => {
        const mappedId = subtaskIdToTaskId.get(depId);
        if (!mappedId) {
          throw new Error(`Subtask "${st.subtaskId}" references non-existent dependency "${depId}"`);
        }
        return mappedId;
      });

      for (const depTaskId of childDepTaskIds) {
        dependencyEntries.push({ taskId: childTaskId, depTaskId });
      }

      const stageNum = graphAnalysis.stages.findIndex((s) => s.subtaskIds.includes(st.subtaskId));
      const topoDepth = graphAnalysis.subtaskDepths[st.subtaskId] ?? 0;
      const isReady = childDepTaskIds.length === 0;

      const rawSubtask: ADETask = {
        schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
        taskId: childTaskId,
        title: String(st.title).trim().slice(0, 128),
        description: String(st.objective ? `${st.objective}\n\n${st.description}` : st.description).trim().slice(0, 4096),
        status: isReady ? (st.approvalRequired ? 'waiting_approval' : 'queued') : 'blocked',
        priority: root.priority,
        parentTaskId: missionTaskId,
        delegationDepth: 1, // All mission subtasks are direct children of mission root in delegation tree
        isMission: false,
        planId: plan.planId,
        planSchemaVersion: plan.schemaVersion,
        dagStage: stageNum >= 0 ? stageNum : 0,
        topologicalDepth: topoDepth,
        dagState: 'ready',
        dependencyTaskIds: childDepTaskIds,
        subtaskIds: [],
        workspacePath: plan.workspace || root.workspacePath,
        projectName: root.projectName,
        requiredCapabilities: Array.isArray(st.requiredCapabilities) ? [...st.requiredCapabilities] : [],
        assignedAgentName: st.preferredAgentId,
        agentId: st.preferredAgentId,
        requiresApproval: Boolean(st.approvalRequired),
        retryCount: 0,
        maxRetries: st.retryPolicy?.maxRetries ?? TASK_DELEGATION_LIMITS.MAX_RETRIES,
        createdBy: `mission:${missionTaskId}`,
        createdAt: now,
        updatedAt: now,
        executionHistory: [],
        artifacts: Array.isArray(st.expectedArtifacts) ? [...st.expectedArtifacts] : [],
        assignmentReason: `Mission subtask stage ${stageNum >= 0 ? stageNum : 0} (depth ${topoDepth})`,
        ...subtaskOverrides?.[st.subtaskId],
      };

      const taskValidation = validateTask(rawSubtask);
      if (!taskValidation.valid) {
        throw new Error(`Subtask "${st.subtaskId}" validation failed: ${taskValidation.errors.join('; ')}`);
      }

      createdSubtasks.push(sanitizeTask(rawSubtask));
    }

    // 5. Update Root Task Entity
    const subtaskTaskIds = createdSubtasks.map((t) => t.taskId);
    const updatedRoot: ADETask = {
      ...root,
      isMission: true,
      planId: plan.planId,
      planSchemaVersion: plan.schemaVersion,
      dagState: 'ready',
      dagManifestJson: JSON.stringify(plan),
      subtaskIds: subtaskTaskIds,
      updatedAt: now,
    };

    const rootValidation = validateTask(updatedRoot);
    if (!rootValidation.valid) {
      throw new Error(`Mission root validation failed: ${rootValidation.errors.join('; ')}`);
    }

    // 6. Transactional Persistence & In-Memory Atomicity
    const memorySnapshot = new Map(this.tasks);

    try {
      if (this.db) {
        this.db.transaction(() => {
          // Persist updated root in SQLite
          if (this.taskRepo) {
            this.taskRepo.upsertTask(updatedRoot);
          } else {
            const rawDb = this.db!.getRawDb();
            rawDb.prepare(`
              UPDATE tasks SET
                is_mission = 1,
                plan_id = ?,
                plan_schema_version = ?,
                dag_state = 'ready',
                dag_manifest_json = ?,
                updated_at = ?
              WHERE task_id = ?
            `).run(plan.planId, plan.schemaVersion, JSON.stringify(plan), now, missionTaskId);
          }

          // Persist all subtasks in SQLite
          if (this.taskRepo) {
            for (const subtask of createdSubtasks) {
              this.taskRepo.upsertTask(subtask);
            }
          } else {
            const rawDb = this.db!.getRawDb();
            for (const subtask of createdSubtasks) {
              rawDb.prepare(`
                INSERT INTO tasks (
                  task_id, title, description, status, priority,
                  parent_task_id, delegation_depth, is_mission,
                  plan_id, plan_schema_version, dag_stage, topological_depth,
                  dag_state, workspace_path, project_name, created_by,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?)
              `).run(
                subtask.taskId, subtask.title, subtask.description, subtask.status, subtask.priority,
                missionTaskId, plan.planId, plan.schemaVersion, subtask.dagStage ?? 0, subtask.topologicalDepth ?? 0,
                subtask.workspacePath ?? '', subtask.projectName ?? '', subtask.createdBy, now, now,
              );
            }
          }

          // Persist dependency edges into task_dependencies
          const rawDb = this.db!.getRawDb();
          const depInsertStmt = rawDb.prepare(
            'INSERT OR IGNORE INTO task_dependencies (task_id, dependency_task_id) VALUES (?, ?)',
          );
          for (const edge of dependencyEntries) {
            depInsertStmt.run(edge.taskId, edge.depTaskId);
          }
        });
      }

      // Update in-memory state
      this.tasks.set(missionTaskId, updatedRoot);
      for (const subtask of createdSubtasks) {
        this.tasks.set(subtask.taskId, subtask);
      }

      // Persist to JSON files
      this.save();
    } catch (err) {
      // Rollback in-memory state on failure
      this.tasks = memorySnapshot;
      throw err;
    }

    // 7. Emit Lifecycle Events
    this.emitEvent(
      missionTaskId,
      'taskProgress',
      updatedRoot.status,
      undefined,
      `Mission root "${updatedRoot.title}" bound to plan "${plan.planId}" with ${createdSubtasks.length} subtasks`,
      updatedRoot.assignedInstanceId,
      updatedRoot.assignedAgentName,
    );

    for (const subtask of createdSubtasks) {
      this.emitEvent(
        subtask.taskId,
        'taskCreated',
        subtask.status,
        undefined,
        `Mission subtask "${subtask.title}" created (${subtask.status})`,
        subtask.assignedInstanceId,
        subtask.assignedAgentName,
      );
    }

    return {
      missionTaskId,
      planId: plan.planId,
      subtasks: createdSubtasks,
      dependencyCount: dependencyEntries.length,
      stagesCount: graphAnalysis.stages.length,
      criticalPath: graphAnalysis.criticalPath,
    };
  }

  /**
   * Creates an administrative approval record.
   */
  public createApprovalRecord(candidate: {
    taskId: string;
    requestedBy: string;
    actionType: ApprovalActionType;
    actionDetails: string;
    riskLevel?: ApprovalRiskLevel;
  }): ADETaskApproval {
    const approvalId = `appr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const raw: ADETaskApproval = {
      schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
      approvalId,
      taskId: candidate.taskId,
      requestedBy: candidate.requestedBy,
      actionType: candidate.actionType,
      actionDetails: candidate.actionDetails,
      riskLevel: candidate.riskLevel || 'medium',
      status: 'pending',
      requestedAt: new Date().toISOString(),
    };

    const validation = validateApproval(raw);
    if (!validation.valid) {
      throw new Error(`Invalid approval request: ${validation.errors.join('; ')}`);
    }

    const clean = sanitizeApproval(raw);
    this.approvals.set(clean.approvalId, clean);
    this.save();
    return clean;
  }

  /**
   * Evaluates and records a decision on an approval request.
   */
  public decideApproval(
    approvalId: string,
    decision: 'approved' | 'rejected' | 'deferred',
    decidedBy = 'administrator',
    decisionReason?: string,
  ): ADETaskApproval {
    const approval = this.approvals.get(approvalId);
    if (!approval) {
      throw new Error(`Approval record not found: ${approvalId}`);
    }

    approval.status = decision;
    approval.decidedAt = new Date().toISOString();
    approval.decidedBy = decidedBy;
    approval.decisionReason = decisionReason || `Administrative decision: ${decision}`;

    const clean = sanitizeApproval(approval);
    this.approvals.set(approvalId, clean);

    // Apply decision to associated task
    const task = this.tasks.get(approval.taskId);
    if (task && task.status === 'waiting_approval') {
      if (decision === 'approved') {
        this.updateTask(task.taskId, {
          status: task.assignedInstanceId ? 'assigned' : 'queued',
          resultSummary: `Approved by ${decidedBy}: ${decisionReason || 'Proceeding with execution'}`,
        });
      } else if (decision === 'rejected') {
        this.updateTask(task.taskId, {
          status: 'cancelled',
          errorSummary: `Execution rejected by ${decidedBy}: ${decisionReason || 'Denied by policy'}`,
        });
      } else if (decision === 'deferred') {
        this.updateTask(task.taskId, {
          status: 'blocked',
          errorSummary: `Deferred by ${decidedBy}: ${decisionReason || 'Awaiting additional info'}`,
        });
      }
    }

    this.save();
    return clean;
  }

  /**
   * Lists all approvals.
   */
  public listApprovals(status?: ApprovalStatus): ADETaskApproval[] {
    let list = [...this.approvals.values()];
    if (status) {
      list = list.filter((a) => a.status === status);
    }
    return list.sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
  }

  /**
   * Retrieves an approval by ID.
   */
  public getApproval(approvalId: string): ADETaskApproval | undefined {
    return this.approvals.get(approvalId);
  }

  /**
   * Retrieves lifecycle events.
   */
  public getEvents(taskId?: string): TaskLifecycleEvent[] {
    if (taskId) {
      return this.lifecycleEvents.filter((e) => e.taskId === taskId);
    }
    return [...this.lifecycleEvents];
  }
}
