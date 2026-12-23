/**
 * ADE Headquarters Repository Layer (Phase 5)
 *
 * Provides typed data access, transaction scoping, and parameterized SQL operations
 * for all domain models (Agents, Tasks, Executions, Collaboration, Knowledge, Reviews, Telemetry).
 */

import type { DatabaseSync } from 'node:sqlite';

import * as path from 'path';

import type {
  AgentMessage,
  AgentReview,
  MemoryApprovalStatus,
  MemoryScope,
  ReviewFinding,
  ReviewVerdict,
  SharedMemory,
  TaskHandoff,
} from '../../../shared/collaboration.js';
import type { ADEAgentIdentity } from '../../../shared/identity.js';
import type {
  RuntimeProfile,
  RuntimeProvider,
  RuntimeStatus,
  VerificationStatus,
} from '../../../shared/runtime.js';
import type { ADETask, ADETaskApproval, ADETaskExecution, TaskPriority, TaskStatus } from '../../../shared/task.js';
import type { AppDatabase } from './database.js';

// ============================================================================
// 1. AGENT REPOSITORY
// ============================================================================

export interface AgentRecord {
  agentId: string;
  role: string;
  department: string;
  seatId: string | null;
  palette: number;
  hueShift: number;
  avatar?: string;
  createdAt: string;
  updatedAt: string;
}

export class AgentRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public listAgents(): AgentRecord[] {
    const stmt = this.raw.prepare(`
      SELECT agent_id, role, department, seat_id, palette, hue_shift, avatar, created_at, updated_at
      FROM agents
      ORDER BY created_at ASC
    `);
    const rows = stmt.all() as any[];
    return rows.map((r) => ({
      agentId: r.agent_id,
      role: r.role,
      department: r.department,
      seatId: r.seat_id ?? null,
      palette: Number(r.palette || 0),
      hueShift: Number(r.hue_shift || 0),
      avatar: r.avatar ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public getAgent(agentId: string): AgentRecord | null {
    const stmt = this.raw.prepare(`
      SELECT agent_id, role, department, seat_id, palette, hue_shift, avatar, created_at, updated_at
      FROM agents
      WHERE agent_id = ?
    `);
    const r = stmt.get(agentId) as any;
    if (!r) return null;
    return {
      agentId: r.agent_id,
      role: r.role,
      department: r.department,
      seatId: r.seat_id ?? null,
      palette: Number(r.palette || 0),
      hueShift: Number(r.hue_shift || 0),
      avatar: r.avatar ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public updateAgentSeat(
    agentId: string,
    seatId: string | null,
    palette?: number,
    hueShift?: number,
  ): void {
    const now = new Date().toISOString();
    const existing = this.getAgent(agentId);
    if (!existing) return;

    const newPalette = palette !== undefined ? palette : existing.palette;
    const newHueShift = hueShift !== undefined ? hueShift : existing.hueShift;

    const stmt = this.raw.prepare(`
      UPDATE agents
      SET seat_id = ?, palette = ?, hue_shift = ?, updated_at = ?
      WHERE agent_id = ?
    `);
    stmt.run(seatId ?? null, newPalette, newHueShift, now, agentId);
  }

  public upsertAgent(
    agentId: string,
    role: string,
    department: string,
    seatId?: string | null,
    palette = 0,
    hueShift = 0,
  ): void {
    const now = new Date().toISOString();
    const stmt = this.raw.prepare(`
      INSERT INTO agents (agent_id, role, department, seat_id, palette, hue_shift, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(agent_id) DO UPDATE SET
        role = excluded.role,
        department = excluded.department,
        seat_id = COALESCE(excluded.seat_id, agents.seat_id),
        palette = COALESCE(excluded.palette, agents.palette),
        hue_shift = COALESCE(excluded.hue_shift, agents.hue_shift),
        updated_at = excluded.updated_at
    `);
    stmt.run(agentId, role, department, seatId ?? null, palette, hueShift, now, now);
  }

  public upsertInstance(identity: ADEAgentIdentity): void {
    this.db.transaction(() => {
      // Map candidate agent name to canonical logical agent
      let agentId = identity.agentName || identity.instanceId;
      if (/^Goose(\s+\d+)?$/i.test(agentId)) {
        agentId = 'Goose';
      } else if (/^Atlas(\s*\(\d+\))?$/i.test(agentId)) {
        agentId = 'Atlas Supreme';
      }

      // Ensure canonical parent agent exists without creating PID-based names
      const existing = this.getAgent(agentId);
      if (!existing) {
        const dept = identity.department || 'Software Engineering';
        const role = identity.role || 'Implementation Worker';
        this.upsertAgent(agentId, role, dept);
      }

      const stmt = this.raw.prepare(`
        INSERT INTO agent_instances (
          instance_id, agent_id, runtime, process_id, parent_process_id,
          profile_label, profile_verified, runtime_profile_id, workspace_path, project_name,
          registered_at, last_heartbeat_at, status, source
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(instance_id) DO UPDATE SET
          agent_id = excluded.agent_id,
          runtime = excluded.runtime,
          process_id = excluded.process_id,
          parent_process_id = excluded.parent_process_id,
          profile_label = excluded.profile_label,
          profile_verified = excluded.profile_verified,
          runtime_profile_id = excluded.runtime_profile_id,
          workspace_path = excluded.workspace_path,
          project_name = excluded.project_name,
          last_heartbeat_at = excluded.last_heartbeat_at,
          status = excluded.status,
          source = excluded.source
      `);

      stmt.run(
        identity.instanceId,
        agentId,
        identity.runtime || 'antigravity',
        identity.processId || 0,
        identity.parentProcessId ?? null,
        identity.profileLabel ?? null,
        identity.profileLabel && identity.profileLabel.toLowerCase().includes('alpha') ? 1 : 0,
        identity.runtimeProfileId ?? null,
        identity.workspacePath ?? null,
        identity.projectName ?? null,
        identity.registeredAt || new Date().toISOString(),
        identity.lastHeartbeatAt || new Date().toISOString(),
        'active',
        identity.source || 'discovery',
      );
    });
  }

  public listInstances(options?: { activeOnly?: boolean; agentId?: string }): ADEAgentIdentity[] {
    let sql = `
      SELECT 
        ai.instance_id, ai.agent_id, ai.runtime, ai.process_id, ai.parent_process_id,
        ai.profile_label, ai.runtime_profile_id, ai.workspace_path, ai.project_name,
        ai.registered_at, ai.last_heartbeat_at, ai.source, ai.status,
        a.role, a.department
      FROM agent_instances ai
      JOIN agents a ON ai.agent_id = a.agent_id
    `;
    const params: any[] = [];
    const conditions: string[] = [];

    if (options?.agentId) {
      conditions.push('ai.agent_id = ?');
      params.push(options.agentId);
    }
    if (options?.activeOnly) {
      conditions.push("ai.status = 'active'");
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY ai.registered_at ASC';

    const stmt = this.raw.prepare(sql);
    const rows = stmt.all(...params) as any[];
    return rows.map((r) => ({
      schemaVersion: 1,
      instanceId: r.instance_id,
      agentName: r.agent_id,
      runtime: r.runtime,
      processId: r.process_id,
      parentProcessId: r.parent_process_id ?? undefined,
      role: r.role,
      department: r.department,
      profileLabel: r.profile_label ?? undefined,
      runtimeProfileId: r.runtime_profile_id ?? undefined,
      workspacePath: r.workspace_path ?? undefined,
      projectName: r.project_name ?? undefined,
      registeredAt: r.registered_at,
      lastHeartbeatAt: r.last_heartbeat_at,
      source: r.source,
    }));
  }
}

// ============================================================================
// 2. TASK & APPROVAL REPOSITORY
// ============================================================================

export class TaskRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public upsertTask(task: ADETask): void {
    this.db.transaction(() => {
      const stmt = this.raw.prepare(`
        INSERT INTO tasks (
          task_id, title, description, status, priority,
          assigned_agent_id, assigned_instance_id, assigned_pid,
          required_runtime, required_department, required_role,
          workspace_path, project_name, created_at, updated_at,
          started_at, completed_at, duration_ms, created_by,
          requires_approval, approval_id, parent_task_id,
          delegation_depth, dispatch_mode, assignment_reason,
          execution_command, result_summary, error_summary,
          retry_count, max_retries, worker_pid, resident_pid,
          current_execution_id, execution_profile_id, profile_verified,
          required_runtime_profile_id, bound_runtime_profile_id, routing_decision_rationale,
          os_user_context_id, runner_endpoint,
          required_capabilities, is_mission, plan_id, plan_schema_version,
          dag_stage, topological_depth, dag_state, dag_manifest_json,
          mission_budget_tokens, mission_deadline
        )
        VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?
        )
        ON CONFLICT(task_id) DO UPDATE SET
          title = excluded.title,
          description = excluded.description,
          status = excluded.status,
          priority = excluded.priority,
          assigned_agent_id = excluded.assigned_agent_id,
          assigned_instance_id = excluded.assigned_instance_id,
          assigned_pid = excluded.assigned_pid,
          required_runtime = excluded.required_runtime,
          required_department = excluded.required_department,
          required_role = excluded.required_role,
          workspace_path = excluded.workspace_path,
          project_name = excluded.project_name,
          updated_at = excluded.updated_at,
          started_at = excluded.started_at,
          completed_at = excluded.completed_at,
          duration_ms = excluded.duration_ms,
          created_by = excluded.created_by,
          requires_approval = excluded.requires_approval,
          approval_id = excluded.approval_id,
          parent_task_id = excluded.parent_task_id,
          delegation_depth = excluded.delegation_depth,
          dispatch_mode = excluded.dispatch_mode,
          assignment_reason = excluded.assignment_reason,
          execution_command = excluded.execution_command,
          result_summary = excluded.result_summary,
          error_summary = excluded.error_summary,
          retry_count = excluded.retry_count,
          max_retries = excluded.max_retries,
          worker_pid = excluded.worker_pid,
          resident_pid = excluded.resident_pid,
          current_execution_id = excluded.current_execution_id,
          execution_profile_id = excluded.execution_profile_id,
          profile_verified = excluded.profile_verified,
          required_runtime_profile_id = excluded.required_runtime_profile_id,
          bound_runtime_profile_id = excluded.bound_runtime_profile_id,
          routing_decision_rationale = excluded.routing_decision_rationale,
          os_user_context_id = excluded.os_user_context_id,
          runner_endpoint = excluded.runner_endpoint,
          required_capabilities = excluded.required_capabilities,
          is_mission = excluded.is_mission,
          plan_id = excluded.plan_id,
          plan_schema_version = excluded.plan_schema_version,
          dag_stage = excluded.dag_stage,
          topological_depth = excluded.topological_depth,
          dag_state = excluded.dag_state,
          dag_manifest_json = excluded.dag_manifest_json,
          mission_budget_tokens = excluded.mission_budget_tokens,
          mission_deadline = excluded.mission_deadline
      `);

      stmt.run(
        task.taskId,
        task.title,
        task.description,
        task.status,
        task.priority,
        task.assignedAgentName || task.agentId || null,
        task.assignedInstanceId || null,
        task.assignedPid ?? null,
        task.requiredRuntime ?? null,
        task.requiredDepartment ?? null,
        task.requiredRole ?? null,
        task.workspacePath ?? null,
        task.projectName ?? null,
        task.createdAt,
        task.updatedAt || new Date().toISOString(),
        task.startedAt ?? null,
        task.completedAt ?? null,
        task.durationMs ?? null,
        task.createdBy || 'user',
        task.requiresApproval ? 1 : 0,
        task.approvalId ?? null,
        task.parentTaskId ?? null,
        task.delegationDepth || 0,
        task.dispatchMode || 'automatic',
        task.assignmentReason ?? null,
        task.executionCommand ?? null,
        task.resultSummary ?? null,
        task.errorSummary ?? null,
        task.retryCount || 0,
        task.maxRetries || 3,
        task.workerPid ?? null,
        task.residentPid ?? null,
        task.currentExecutionId ?? null,
        task.executionProfileId ?? null,
        task.profileVerified ? 1 : 0,
        task.requiredRuntimeProfileId ?? null,
        task.boundRuntimeProfileId ?? null,
        task.routingDecisionRationale ?? null,
        task.osUserContextId ?? null,
        task.runnerEndpoint ?? null,
        Array.isArray(task.requiredCapabilities) ? JSON.stringify(task.requiredCapabilities) : null,
        task.isMission ? 1 : 0,
        task.planId ?? null,
        task.planSchemaVersion ?? 1,
        task.dagStage ?? 0,
        task.topologicalDepth ?? 0,
        task.dagState ?? 'planning',
        task.dagManifestJson ?? '{}',
        task.missionBudgetTokens ?? 100000,
        task.missionDeadline ?? null,
      );

      // Dependencies
      if (Array.isArray(task.dependencyTaskIds)) {
        this.raw.prepare('DELETE FROM task_dependencies WHERE task_id = ?').run(task.taskId);
        const depStmt = this.raw.prepare('INSERT OR IGNORE INTO task_dependencies (task_id, dependency_task_id) VALUES (?, ?)');
        for (const depId of task.dependencyTaskIds) {
          depStmt.run(task.taskId, depId);
        }
      }

      // Executions
      if (Array.isArray(task.executionHistory)) {
        for (const exec of task.executionHistory) {
          this.upsertExecution(exec);
        }
      }
    });
  }

  public upsertExecution(exec: ADETaskExecution): void {
    const stmt = this.raw.prepare(`
      INSERT INTO executions (
        execution_id, task_id, agent_id, instance_id, resident_pid, worker_pid,
        execution_profile_id, profile_verified, runtime, workspace_path,
        started_at, completed_at, duration_ms, exit_code, status,
        execution_command, result_summary, error_summary,
        bound_runtime_profile_id, runner_endpoint, os_user_context_id, mission_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(execution_id) DO UPDATE SET
        worker_pid = excluded.worker_pid,
        resident_pid = excluded.resident_pid,
        execution_command = excluded.execution_command,
        completed_at = excluded.completed_at,
        duration_ms = excluded.duration_ms,
        exit_code = excluded.exit_code,
        status = excluded.status,
        result_summary = excluded.result_summary,
        error_summary = excluded.error_summary,
        bound_runtime_profile_id = excluded.bound_runtime_profile_id,
        runner_endpoint = excluded.runner_endpoint,
        os_user_context_id = excluded.os_user_context_id,
        mission_id = excluded.mission_id
    `);

    stmt.run(
      exec.executionId,
      exec.taskId,
      exec.agentId || 'Unknown Agent',
      exec.instanceId || 'unknown-instance',
      exec.residentPid ?? null,
      exec.workerPid ?? null,
      exec.executionProfileId ?? null,
      exec.profileVerified ? 1 : 0,
      exec.runtime || 'antigravity',
      exec.workspacePath ?? null,
      exec.startedAt,
      exec.completedAt ?? null,
      exec.durationMs ?? null,
      exec.exitCode ?? null,
      exec.status,
      exec.executionCommand ?? null,
      exec.resultSummary ?? null,
      exec.errorSummary ?? null,
      exec.boundRuntimeProfileId ?? null,
      exec.runnerEndpoint ?? null,
      exec.osUserContextId ?? null,
      exec.missionId ?? null,
    );

    if (Array.isArray(exec.artifactDetails) && exec.artifactDetails.length > 0) {
      const artStmt = this.raw.prepare(`
        INSERT OR IGNORE INTO execution_artifacts (artifact_id, execution_id, task_id, artifact_path, artifact_name, size_bytes, sha256, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const art of exec.artifactDetails) {
        const artPath = art.path || art.name;
        const artId = `art-${exec.executionId}-${Buffer.from(artPath).toString('hex').slice(0, 8)}`;
        artStmt.run(
          artId,
          exec.executionId,
          exec.taskId,
          artPath,
          art.name || path.basename(artPath),
          art.sizeBytes ?? null,
          art.sha256 ?? null,
          exec.startedAt,
        );
      }
    } else if (Array.isArray(exec.artifacts)) {
      const artStmt = this.raw.prepare(`
        INSERT OR IGNORE INTO execution_artifacts (artifact_id, execution_id, task_id, artifact_path, artifact_name, size_bytes, sha256, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const art of exec.artifacts) {
        const artId = `art-${exec.executionId}-${Buffer.from(art).toString('hex').slice(0, 8)}`;
        artStmt.run(artId, exec.executionId, exec.taskId, art, path.basename(art), null, null, exec.startedAt);
      }
    }
  }

  public upsertApproval(approval: ADETaskApproval): void {
    const stmt = this.raw.prepare(`
      INSERT INTO task_approvals (
        approval_id, task_id, requested_by, action_type, action_details,
        risk_level, status, requested_at, decided_at, decided_by, reason
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(approval_id) DO UPDATE SET
        status = excluded.status,
        decided_at = excluded.decided_at,
        decided_by = excluded.decided_by,
        reason = excluded.reason
    `);

    stmt.run(
      approval.approvalId,
      approval.taskId,
      approval.requestedBy,
      approval.actionType,
      approval.actionDetails,
      approval.riskLevel,
      approval.status,
      approval.requestedAt,
      approval.decidedAt ?? null,
      approval.decidedBy ?? null,
      approval.decisionReason ?? (approval as any).reason ?? null,
    );
  }

  public listTasks(): ADETask[] {
    const stmt = this.raw.prepare(`SELECT * FROM tasks ORDER BY created_at DESC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => {
      // Fetch dependencies
      const depRows = this.raw
        .prepare(`SELECT dependency_task_id FROM task_dependencies WHERE task_id = ?`)
        .all(r.task_id) as Array<{ dependency_task_id: string }>;

      // Fetch child subtasks
      const subRows = this.raw
        .prepare(`SELECT task_id FROM tasks WHERE parent_task_id = ?`)
        .all(r.task_id) as Array<{ task_id: string }>;

      // Fetch executions
      const execRows = this.raw
        .prepare(`SELECT * FROM executions WHERE task_id = ? ORDER BY started_at ASC`)
        .all(r.task_id) as any[];

      const executionHistory: ADETaskExecution[] = execRows.map((e) => {
        const artRows = this.raw
          .prepare(`SELECT artifact_path, artifact_name, size_bytes, sha256 FROM execution_artifacts WHERE execution_id = ?`)
          .all(e.execution_id) as Array<{ artifact_path: string; artifact_name: string; size_bytes: number | null; sha256: string | null }>;

        return {
          executionId: e.execution_id,
          taskId: e.task_id,
          missionId: e.mission_id ?? undefined,
          agentId: e.agent_id,
          instanceId: e.instance_id,
          residentPid: e.resident_pid ?? undefined,
          workerPid: e.worker_pid ?? undefined,
          executionProfileId: e.execution_profile_id ?? undefined,
          profileVerified: Boolean(e.profile_verified),
          boundRuntimeProfileId: e.bound_runtime_profile_id ?? undefined,
          runnerEndpoint: e.runner_endpoint ?? undefined,
          osUserContextId: e.os_user_context_id ?? undefined,
          runtime: e.runtime,
          workspacePath: e.workspace_path ?? undefined,
          startedAt: e.started_at,
          completedAt: e.completed_at ?? undefined,
          durationMs: e.duration_ms ?? undefined,
          exitCode: e.exit_code ?? undefined,
          status: e.status,
          resultSummary: e.result_summary ?? undefined,
          errorSummary: e.error_summary ?? undefined,
          artifacts: artRows.map((a) => a.artifact_path),
          artifactDetails: artRows.map((a) => ({
            path: a.artifact_path,
            name: a.artifact_name || path.basename(a.artifact_path),
            sizeBytes: a.size_bytes ?? undefined,
            sha256: a.sha256 ?? undefined,
          })),
          executionCommand: e.execution_command ?? undefined,
        };
      });

      return {
        schemaVersion: 1,
        taskId: r.task_id,
        title: r.title,
        description: r.description,
        status: r.status as TaskStatus,
        priority: r.priority as TaskPriority,
        assignedAgentName: r.assigned_agent_id ?? undefined,
        assignedInstanceId: r.assigned_instance_id ?? undefined,
        assignedPid: r.assigned_pid ?? undefined,
        requiredRuntime: r.required_runtime ?? undefined,
        requiredDepartment: r.required_department ?? undefined,
        requiredRole: r.required_role ?? undefined,
        workspacePath: r.workspace_path ?? undefined,
        projectName: r.project_name ?? undefined,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        startedAt: r.started_at ?? undefined,
        completedAt: r.completed_at ?? undefined,
        durationMs: r.duration_ms ?? undefined,
        createdBy: r.created_by,
        requiresApproval: Boolean(r.requires_approval),
        approvalId: r.approval_id ?? undefined,
        parentTaskId: r.parent_task_id ?? undefined,
        dependencyTaskIds: depRows.map((d) => d.dependency_task_id),
        subtaskIds: subRows.map((s) => s.task_id),
        delegationDepth: r.delegation_depth,
        dispatchMode: r.dispatch_mode,
        assignmentReason: r.assignment_reason ?? undefined,
        executionCommand: r.execution_command ?? undefined,
        resultSummary: r.result_summary ?? undefined,
        errorSummary: r.error_summary ?? undefined,
        artifacts: executionHistory.flatMap((e) => e.artifacts || []),
        retryCount: r.retry_count,
        maxRetries: r.max_retries,
        agentId: r.assigned_agent_id ?? undefined,
        residentPid: r.resident_pid ?? undefined,
        workerPid: r.worker_pid ?? undefined,
        currentExecutionId: r.current_execution_id ?? undefined,
        executionProfileId: r.execution_profile_id ?? undefined,
        profileVerified: Boolean(r.profile_verified),
        requiredRuntimeProfileId: r.required_runtime_profile_id ?? undefined,
        boundRuntimeProfileId: r.bound_runtime_profile_id ?? undefined,
        routingDecisionRationale: r.routing_decision_rationale ?? undefined,
        osUserContextId: r.os_user_context_id ?? undefined,
        runnerEndpoint: r.runner_endpoint ?? undefined,
        requiredCapabilities: r.required_capabilities
          ? (Array.isArray(r.required_capabilities) ? r.required_capabilities : JSON.parse(r.required_capabilities))
          : undefined,
        isMission: Boolean(r.is_mission),
        planId: r.plan_id ?? undefined,
        planSchemaVersion: r.plan_schema_version ?? undefined,
        dagStage: r.dag_stage ?? undefined,
        topologicalDepth: r.topological_depth ?? undefined,
        dagState: r.dag_state ?? undefined,
        dagManifestJson: r.dag_manifest_json ?? undefined,
        missionBudgetTokens: r.mission_budget_tokens ?? undefined,
        missionDeadline: r.mission_deadline ?? undefined,
        executionHistory,
      };
    });
  }

  public getTask(taskId: string): ADETask | null {
    const stmt = this.raw.prepare(`SELECT * FROM tasks WHERE task_id = ?`);
    const r = stmt.get(taskId) as any;
    if (!r) return null;

    // Fetch dependencies
    const depRows = this.raw
      .prepare(`SELECT dependency_task_id FROM task_dependencies WHERE task_id = ?`)
      .all(r.task_id) as Array<{ dependency_task_id: string }>;

    // Fetch child subtasks
    const subRows = this.raw
      .prepare(`SELECT task_id FROM tasks WHERE parent_task_id = ?`)
      .all(r.task_id) as Array<{ task_id: string }>;

    // Fetch executions
    const execRows = this.raw
      .prepare(`SELECT * FROM executions WHERE task_id = ? ORDER BY started_at ASC`)
      .all(r.task_id) as any[];

    const executionHistory: ADETaskExecution[] = execRows.map((e) => {
      const artRows = this.raw
        .prepare(`SELECT artifact_path, artifact_name, size_bytes, sha256 FROM execution_artifacts WHERE execution_id = ?`)
        .all(e.execution_id) as Array<{ artifact_path: string; artifact_name: string; size_bytes: number | null; sha256: string | null }>;

      return {
        executionId: e.execution_id,
        taskId: e.task_id,
        missionId: e.mission_id ?? undefined,
        agentId: e.agent_id,
        instanceId: e.instance_id,
        residentPid: e.resident_pid ?? undefined,
        workerPid: e.worker_pid ?? undefined,
        executionProfileId: e.execution_profile_id ?? undefined,
        profileVerified: Boolean(e.profile_verified),
        boundRuntimeProfileId: e.bound_runtime_profile_id ?? undefined,
        runnerEndpoint: e.runner_endpoint ?? undefined,
        osUserContextId: e.os_user_context_id ?? undefined,
        runtime: e.runtime,
        workspacePath: e.workspace_path,
        startedAt: e.started_at,
        completedAt: e.completed_at ?? undefined,
        durationMs: e.duration_ms ?? undefined,
        exitCode: e.exit_code ?? undefined,
        status: e.status,
        resultSummary: e.result_summary ?? undefined,
        errorSummary: e.error_summary ?? undefined,
        artifacts: artRows.map((a) => a.artifact_path),
        artifactDetails: artRows.map((a) => ({
          path: a.artifact_path,
          name: a.artifact_name || path.basename(a.artifact_path),
          sizeBytes: a.size_bytes ?? undefined,
          sha256: a.sha256 ?? undefined,
        })),
        executionCommand: e.execution_command ?? undefined,
      };
    });

    return {
      schemaVersion: 1,
      taskId: r.task_id,
      title: r.title,
      description: r.description,
      status: r.status as TaskStatus,
      priority: r.priority as TaskPriority,
      assignedAgentName: r.assigned_agent_id ?? undefined,
      assignedInstanceId: r.assigned_instance_id ?? undefined,
      assignedPid: r.assigned_pid ?? undefined,
      requiredRuntime: r.required_runtime ?? undefined,
      requiredDepartment: r.required_department ?? undefined,
      requiredRole: r.required_role ?? undefined,
      workspacePath: r.workspace_path ?? undefined,
      projectName: r.project_name ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      startedAt: r.started_at ?? undefined,
      completedAt: r.completed_at ?? undefined,
      durationMs: r.duration_ms ?? undefined,
      createdBy: r.created_by,
      requiresApproval: Boolean(r.requires_approval),
      approvalId: r.approval_id ?? undefined,
      parentTaskId: r.parent_task_id ?? undefined,
      dependencyTaskIds: depRows.map((d) => d.dependency_task_id),
      subtaskIds: subRows.map((s) => s.task_id),
      delegationDepth: r.delegation_depth,
      dispatchMode: r.dispatch_mode,
      assignmentReason: r.assignment_reason ?? undefined,
      executionCommand: r.execution_command ?? undefined,
      resultSummary: r.result_summary ?? undefined,
      errorSummary: r.error_summary ?? undefined,
      artifacts: executionHistory.flatMap((e) => e.artifacts || []),
      retryCount: r.retry_count,
      maxRetries: r.max_retries,
      agentId: r.assigned_agent_id ?? undefined,
      residentPid: r.resident_pid ?? undefined,
      workerPid: r.worker_pid ?? undefined,
      currentExecutionId: r.current_execution_id ?? undefined,
      executionProfileId: r.execution_profile_id ?? undefined,
      profileVerified: Boolean(r.profile_verified),
      requiredRuntimeProfileId: r.required_runtime_profile_id ?? undefined,
      boundRuntimeProfileId: r.bound_runtime_profile_id ?? undefined,
      routingDecisionRationale: r.routing_decision_rationale ?? undefined,
      osUserContextId: r.os_user_context_id ?? undefined,
      runnerEndpoint: r.runner_endpoint ?? undefined,
      requiredCapabilities: r.required_capabilities
        ? (Array.isArray(r.required_capabilities) ? r.required_capabilities : JSON.parse(r.required_capabilities))
        : undefined,
      isMission: Boolean(r.is_mission),
      planId: r.plan_id ?? undefined,
      planSchemaVersion: r.plan_schema_version ?? undefined,
      dagStage: r.dag_stage ?? undefined,
      topologicalDepth: r.topological_depth ?? undefined,
      dagState: r.dag_state ?? undefined,
      dagManifestJson: r.dag_manifest_json ?? undefined,
      missionBudgetTokens: r.mission_budget_tokens ?? undefined,
      missionDeadline: r.mission_deadline ?? undefined,
      executionHistory,
    };
  }

  public listApprovals(): ADETaskApproval[] {
    const stmt = this.raw.prepare(`SELECT * FROM task_approvals ORDER BY requested_at DESC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => ({
      schemaVersion: 1,
      approvalId: r.approval_id,
      taskId: r.task_id,
      requestedBy: r.requested_by,
      actionType: r.action_type,
      actionDetails: r.action_details,
      riskLevel: r.risk_level,
      status: r.status,
      requestedAt: r.requested_at,
      decidedAt: r.decided_at ?? undefined,
      decidedBy: r.decided_by ?? undefined,
      decisionReason: r.reason ?? undefined,
    }));
  }
}

// ============================================================================
// 3. COLLABORATION REPOSITORY (MESSAGES & HANDOFFS)
// ============================================================================

export class CollaborationRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public upsertMessage(msg: AgentMessage): void {
    this.db.transaction(() => {
      const stmt = this.raw.prepare(`
        INSERT INTO messages (
          message_id, conversation_id, sender_agent_id, sender_agent_name,
          recipient_agent_id, recipient_agent_name, recipient_team,
          parent_message_id, task_id, parent_task_id, message_type,
          priority, content, created_at, delivered_at, acknowledged_at,
          acknowledged_by, status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(message_id) DO UPDATE SET
          delivered_at = excluded.delivered_at,
          acknowledged_at = excluded.acknowledged_at,
          acknowledged_by = excluded.acknowledged_by,
          status = excluded.status
      `);

      stmt.run(
        msg.messageId,
        msg.conversationId,
        msg.senderAgentId,
        msg.senderAgentName ?? null,
        msg.recipientAgentId ?? null,
        msg.recipientAgentName ?? null,
        msg.recipientTeam ?? null,
        (msg as any).parentMessageId ?? msg.correlationId ?? null,
        msg.taskId ?? null,
        msg.parentTaskId ?? null,
        msg.messageType,
        (msg as any).priority || 'normal',
        msg.content,
        msg.createdAt,
        msg.deliveredAt ?? null,
        msg.acknowledgedAt ?? null,
        (msg as any).acknowledgedBy ?? null,
        msg.status,
      );

      if (Array.isArray(msg.artifactReferences)) {
        const artStmt = this.raw.prepare(`
          INSERT OR IGNORE INTO message_artifact_refs (message_id, artifact_reference)
          VALUES (?, ?)
        `);
        for (const art of msg.artifactReferences) {
          artStmt.run(msg.messageId, art);
        }
      }
    });
  }

  public listMessages(): AgentMessage[] {
    const stmt = this.raw.prepare(`SELECT * FROM messages ORDER BY created_at ASC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => {
      const artRows = this.raw
        .prepare(`SELECT artifact_reference FROM message_artifact_refs WHERE message_id = ?`)
        .all(r.message_id) as Array<{ artifact_reference: string }>;

      return {
        schemaVersion: 1,
        messageId: r.message_id,
        conversationId: r.conversation_id,
        senderAgentId: r.sender_agent_id,
        senderAgentName: r.sender_agent_name ?? undefined,
        recipientAgentId: r.recipient_agent_id ?? undefined,
        recipientAgentName: r.recipient_agent_name ?? undefined,
        recipientTeam: r.recipient_team ?? undefined,
        correlationId: r.parent_message_id ?? undefined,
        taskId: r.task_id ?? undefined,
        parentTaskId: r.parent_task_id ?? undefined,
        messageType: r.message_type,
        content: r.content,
        artifactReferences: artRows.map((a) => a.artifact_reference),
        createdAt: r.created_at,
        deliveredAt: r.delivered_at ?? undefined,
        acknowledgedAt: r.acknowledged_at ?? undefined,
        status: r.status,
      };
    });
  }

  public upsertHandoff(h: TaskHandoff): void {
    this.db.transaction(() => {
      const stmt = this.raw.prepare(`
        INSERT INTO handoffs (
          handoff_id, current_task_id, parent_task_id, source_agent_id,
          source_agent_name, destination_agent_id, destination_agent_name,
          objective, completed_work, remaining_work, workspace_path,
          status, handoff_timestamp, accepted_at, rejected_at,
          rejection_reason, expected_deliverable
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(handoff_id) DO UPDATE SET
          status = excluded.status,
          accepted_at = excluded.accepted_at,
          rejected_at = excluded.rejected_at,
          rejection_reason = excluded.rejection_reason
      `);

      stmt.run(
        h.handoffId,
        h.currentTaskId,
        h.parentTaskId ?? null,
        h.sourceAgentId,
        h.sourceAgentName || h.sourceAgentId,
        h.destinationAgentId,
        h.destinationAgentName || h.destinationAgentId,
        h.objective ?? null,
        h.completedWork,
        h.remainingWork,
        h.workspacePath ?? null,
        h.status,
        h.handoffTimestamp,
        h.acceptedAt ?? null,
        (h as any).rejectedAt ?? null,
        h.rejectionReason ?? null,
        h.expectedDeliverable ?? null,
      );

      if (Array.isArray(h.importantConstraints)) {
        const cStmt = this.raw.prepare('INSERT OR IGNORE INTO handoff_constraints (handoff_id, constraint_text) VALUES (?, ?)');
        for (const c of h.importantConstraints) {
          cStmt.run(h.handoffId, c);
        }
      }

      if (Array.isArray(h.relevantArtifactPaths)) {
        const aStmt = this.raw.prepare('INSERT OR IGNORE INTO handoff_artifact_paths (handoff_id, artifact_path) VALUES (?, ?)');
        for (const a of h.relevantArtifactPaths) {
          aStmt.run(h.handoffId, a);
        }
      }
    });
  }

  public listHandoffs(): TaskHandoff[] {
    const stmt = this.raw.prepare(`SELECT * FROM handoffs ORDER BY handoff_timestamp ASC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => {
      const cRows = this.raw
        .prepare(`SELECT constraint_text FROM handoff_constraints WHERE handoff_id = ?`)
        .all(r.handoff_id) as Array<{ constraint_text: string }>;

      const aRows = this.raw
        .prepare(`SELECT artifact_path FROM handoff_artifact_paths WHERE handoff_id = ?`)
        .all(r.handoff_id) as Array<{ artifact_path: string }>;

      return {
        schemaVersion: 1,
        handoffId: r.handoff_id,
        currentTaskId: r.current_task_id,
        parentTaskId: r.parent_task_id ?? undefined,
        sourceAgentId: r.source_agent_id,
        sourceAgentName: r.source_agent_name ?? undefined,
        destinationAgentId: r.destination_agent_id,
        destinationAgentName: r.destination_agent_name ?? undefined,
        objective: r.objective || '',
        completedWork: r.completed_work,
        remainingWork: r.remaining_work,
        workspacePath: r.workspace_path ?? undefined,
        relevantArtifactPaths: aRows.map((a) => a.artifact_path),
        importantConstraints: cRows.map((c) => c.constraint_text),
        outstandingDecisions: [],
        expectedDeliverable: r.expected_deliverable || '',
        handoffTimestamp: r.handoff_timestamp,
        acceptedAt: r.accepted_at ?? undefined,
        rejectionReason: r.rejection_reason ?? undefined,
        status: r.status,
      };
    });
  }
}

// ============================================================================
// 4. SHARED MEMORY REPOSITORY
// ============================================================================

export class MemoryRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public upsertMemory(m: SharedMemory): void {
    this.db.transaction(() => {
      const stmt = this.raw.prepare(`
        INSERT INTO memories (
          memory_id, scope, owner_agent_id, owner_agent_name, department,
          project_name, title, summary, content_reference, source_task_id,
          source_message_id, is_hypothesis, confidence, approval_status,
          approved_by, approved_at, created_at, updated_at, created_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(memory_id) DO UPDATE SET
          approval_status = excluded.approval_status,
          approved_by = excluded.approved_by,
          approved_at = excluded.approved_at,
          summary = excluded.summary,
          updated_at = excluded.updated_at
      `);

      stmt.run(
        m.memoryId,
        m.scope,
        m.ownerAgentId ?? null,
        m.ownerAgentName ?? null,
        m.department ?? null,
        m.projectName ?? null,
        m.title,
        m.summary,
        m.contentReference ?? null,
        m.sourceTaskId ?? null,
        m.sourceMessageId ?? null,
        m.isHypothesis ? 1 : 0,
        (m as any).confidence ?? null,
        m.approvalStatus,
        m.approvedBy ?? null,
        m.approvedAt ?? null,
        m.createdAt,
        m.updatedAt || new Date().toISOString(),
        m.createdBy || 'user',
      );

      if (Array.isArray(m.tags)) {
        this.raw.prepare('DELETE FROM memory_tags WHERE memory_id = ?').run(m.memoryId);
        const tagStmt = this.raw.prepare('INSERT OR IGNORE INTO memory_tags (memory_id, tag) VALUES (?, ?)');
        for (const t of m.tags) {
          tagStmt.run(m.memoryId, t.toLowerCase());
        }
      }
    });
  }

  public listMemories(): SharedMemory[] {
    const stmt = this.raw.prepare(`SELECT * FROM memories ORDER BY created_at DESC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => {
      const tagRows = this.raw
        .prepare(`SELECT tag FROM memory_tags WHERE memory_id = ?`)
        .all(r.memory_id) as Array<{ tag: string }>;

      return {
        schemaVersion: 1,
        memoryId: r.memory_id,
        scope: r.scope as MemoryScope,
        ownerAgentId: r.owner_agent_id ?? undefined,
        ownerAgentName: r.owner_agent_name ?? undefined,
        department: r.department ?? undefined,
        projectName: r.project_name ?? undefined,
        title: r.title,
        summary: r.summary,
        contentReference: r.content_reference ?? undefined,
        sourceTaskId: r.source_task_id ?? undefined,
        sourceMessageId: r.source_message_id ?? undefined,
        tags: tagRows.map((t) => t.tag),
        isHypothesis: Boolean(r.is_hypothesis),
        confidence: r.confidence ?? undefined,
        approvalStatus: r.approval_status as MemoryApprovalStatus,
        approvedBy: r.approved_by ?? undefined,
        approvedAt: r.approved_at ?? undefined,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        createdBy: r.created_by,
      };
    });
  }
}

// ============================================================================
// 5. PEER REVIEW REPOSITORY
// ============================================================================

export class ReviewRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public upsertReview(r: AgentReview): void {
    this.db.transaction(() => {
      const stmt = this.raw.prepare(`
        INSERT INTO reviews (
          review_id, task_id, reviewer_agent_id, reviewer_agent_name,
          author_agent_id, author_agent_name, verdict, summary,
          follow_up_task_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(review_id) DO UPDATE SET
          verdict = excluded.verdict,
          summary = excluded.summary,
          follow_up_task_id = excluded.follow_up_task_id
      `);

      stmt.run(
        r.reviewId,
        r.taskId,
        r.reviewerAgentId,
        r.reviewerAgentName ?? null,
        r.authorAgentId,
        r.authorAgentName ?? null,
        r.verdict,
        r.summary,
        r.followUpTaskId ?? null,
        r.createdAt,
      );

      if (Array.isArray(r.findings)) {
        this.raw.prepare('DELETE FROM review_findings WHERE review_id = ?').run(r.reviewId);
        const fStmt = this.raw.prepare(`
          INSERT INTO review_findings (finding_id, review_id, severity, description, artifact_reference)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (let i = 0; i < r.findings.length; i++) {
          const f = r.findings[i];
          const fid = (f as any).findingId || `find-${r.reviewId}-${i}`;
          fStmt.run(fid, r.reviewId, f.severity, f.description, f.artifactReference ?? null);
        }
      }

      if (Array.isArray((r as any).artifactReferences)) {
        this.raw.prepare('DELETE FROM review_artifact_refs WHERE review_id = ?').run(r.reviewId);
        const aStmt = this.raw.prepare('INSERT OR IGNORE INTO review_artifact_refs (review_id, artifact_reference) VALUES (?, ?)');
        for (const art of (r as any).artifactReferences) {
          aStmt.run(r.reviewId, art);
        }
      }
    });
  }

  public listReviews(): AgentReview[] {
    const stmt = this.raw.prepare(`SELECT * FROM reviews ORDER BY created_at DESC`);
    const rows = stmt.all() as any[];

    return rows.map((r) => {
      const fRows = this.raw
        .prepare(`SELECT * FROM review_findings WHERE review_id = ?`)
        .all(r.review_id) as any[];

      const findings: ReviewFinding[] = fRows.map((f) => ({
        severity: f.severity,
        description: f.description,
        artifactReference: f.artifact_reference ?? undefined,
      }));

      return {
        schemaVersion: 1,
        reviewId: r.review_id,
        taskId: r.task_id,
        reviewerAgentId: r.reviewer_agent_id,
        reviewerAgentName: r.reviewer_agent_name ?? undefined,
        authorAgentId: r.author_agent_id,
        authorAgentName: r.author_agent_name ?? undefined,
        verdict: r.verdict as ReviewVerdict,
        summary: r.summary,
        findings,
        followUpTaskId: r.follow_up_task_id ?? undefined,
        createdAt: r.created_at,
      };
    });
  }
}

// ============================================================================
// 6. TELEMETRY & AUDIT REPOSITORY
// ============================================================================

export interface TelemetryEventRecord {
  eventId?: string;
  eventType: string;
  timestamp?: string;
  agentId?: string;
  instanceId?: string;
  residentPid?: number;
  workerPid?: number;
  executionId?: string;
  taskId?: string;
  runtime?: string;
  profileLabel?: string;
  workspacePath?: string;
  toolName?: string;
  status?: string;
  durationMs?: number;
  exitCode?: number;
  metadataJson?: string;
  metadata?: Record<string, unknown>;
}

export class TelemetryRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public logEvent(event: TelemetryEventRecord): void {
    const eventId = event.eventId || `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const metadataJson = event.metadataJson ?? (event.metadata ? JSON.stringify(event.metadata) : null);
    const stmt = this.raw.prepare(`
      INSERT OR IGNORE INTO telemetry_events (
        event_id, event_type, timestamp, agent_id, instance_id,
        resident_pid, worker_pid, execution_id, task_id, runtime,
        profile_label, workspace_path, tool_name, status,
        duration_ms, exit_code, metadata_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      eventId,
      event.eventType,
      event.timestamp || new Date().toISOString(),
      event.agentId ?? null,
      event.instanceId ?? null,
      event.residentPid ?? null,
      event.workerPid ?? null,
      event.executionId ?? null,
      event.taskId ?? null,
      event.runtime ?? null,
      event.profileLabel ?? null,
      event.workspacePath ?? null,
      event.toolName ?? null,
      event.status ?? null,
      event.durationMs ?? null,
      event.exitCode ?? null,
      metadataJson,
    );
  }

  public logAudit(actor: string, action: string, targetType: string, targetId: string, details?: Record<string, unknown>): void {
    const auditId = `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const stmt = this.raw.prepare(`
      INSERT INTO audit_events (audit_id, timestamp, actor, action, target_type, target_id, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      auditId,
      new Date().toISOString(),
      actor,
      action,
      targetType,
      targetId,
      details ? JSON.stringify(details) : null,
    );
  }

  public getEvents(filter: { taskId?: string; agentId?: string; eventType?: string; limit?: number } = {}): any[] {
    let sql = 'SELECT * FROM telemetry_events WHERE 1=1';
    const params: any[] = [];
    if (filter.taskId) {
      sql += ' AND task_id = ?';
      params.push(filter.taskId);
    }
    if (filter.agentId) {
      sql += ' AND agent_id = ?';
      params.push(filter.agentId);
    }
    if (filter.eventType) {
      sql += ' AND event_type = ?';
      params.push(filter.eventType);
    }
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(filter.limit || 100);

    const rows = this.raw.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      ...r,
      metadata: r.metadata_json ? JSON.parse(r.metadata_json) : undefined,
    }));
  }

  public listTelemetry(limit = 100, eventType?: string): TelemetryEventRecord[] {
    let sql = 'SELECT * FROM telemetry_events';
    const params: any[] = [];
    if (eventType) {
      sql += ' WHERE event_type = ?';
      params.push(eventType);
    }
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);

    const rows = this.raw.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      eventId: r.event_id,
      eventType: r.event_type,
      timestamp: r.timestamp,
      agentId: r.agent_id ?? undefined,
      instanceId: r.instance_id ?? undefined,
      residentPid: r.resident_pid ?? undefined,
      workerPid: r.worker_pid ?? undefined,
      executionId: r.execution_id ?? undefined,
      taskId: r.task_id ?? undefined,
      runtime: r.runtime ?? undefined,
      profileLabel: r.profile_label ?? undefined,
      workspacePath: r.workspace_path ?? undefined,
      toolName: r.tool_name ?? undefined,
      status: r.status ?? undefined,
      durationMs: r.duration_ms ?? undefined,
      exitCode: r.exit_code ?? undefined,
      metadataJson: r.metadata_json ?? undefined,
    }));
  }
}

// ============================================================================
// 8. RUNTIME PROFILE REPOSITORY (Phase 6A)
// ============================================================================

export class RuntimeProfileRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public upsertProfile(profile: Partial<RuntimeProfile> & { runtimeProfileId: string; displayLabel: string }): RuntimeProfile {
    const now = new Date().toISOString();
    const existing = this.getProfile(profile.runtimeProfileId);

    const fullProfile: RuntimeProfile = {
      runtimeProfileId: profile.runtimeProfileId,
      displayLabel: profile.displayLabel,
      provider: profile.provider || existing?.provider || 'antigravity',
      authenticationMethod: profile.authenticationMethod || existing?.authenticationMethod || 'google-oauth',
      isolationMethod: profile.isolationMethod || existing?.isolationMethod || 'single-host',
      osUserContextId: profile.osUserContextId !== undefined ? profile.osUserContextId : existing?.osUserContextId,
      executablePath: profile.executablePath !== undefined ? profile.executablePath : existing?.executablePath,
      runnerEndpoint: profile.runnerEndpoint !== undefined ? profile.runnerEndpoint : existing?.runnerEndpoint,
      verificationStatus: profile.verificationStatus || existing?.verificationStatus || 'unverified',
      verificationMethod: profile.verificationMethod !== undefined ? profile.verificationMethod : existing?.verificationMethod,
      verifiedAccountIdentity: profile.verifiedAccountIdentity !== undefined ? profile.verifiedAccountIdentity : existing?.verifiedAccountIdentity,
      lastVerifiedAt: profile.lastVerifiedAt !== undefined ? profile.lastVerifiedAt : existing?.lastVerifiedAt,
      status: profile.status || existing?.status || 'offline',
      allowedWorkspacePaths: profile.allowedWorkspacePaths || existing?.allowedWorkspacePaths || [],
      associatedAgentIds: profile.associatedAgentIds || existing?.associatedAgentIds || [],
      createdAt: existing?.createdAt || profile.createdAt || now,
      updatedAt: now,
    };

    const stmt = this.raw.prepare(`
      INSERT INTO runtime_profiles (
        runtime_profile_id, display_label, provider, authentication_method, isolation_method,
        os_user_context_id, executable_path, runner_endpoint, verification_status, verification_method,
        verified_account_identity, last_verified_at, status, allowed_workspace_paths,
        associated_agent_ids, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(runtime_profile_id) DO UPDATE SET
        display_label = excluded.display_label,
        provider = excluded.provider,
        authentication_method = excluded.authentication_method,
        isolation_method = excluded.isolation_method,
        os_user_context_id = excluded.os_user_context_id,
        executable_path = excluded.executable_path,
        runner_endpoint = excluded.runner_endpoint,
        verification_status = excluded.verification_status,
        verification_method = excluded.verification_method,
        verified_account_identity = excluded.verified_account_identity,
        last_verified_at = excluded.last_verified_at,
        status = excluded.status,
        allowed_workspace_paths = excluded.allowed_workspace_paths,
        associated_agent_ids = excluded.associated_agent_ids,
        updated_at = excluded.updated_at
    `);

    stmt.run(
      fullProfile.runtimeProfileId,
      fullProfile.displayLabel,
      fullProfile.provider,
      fullProfile.authenticationMethod,
      fullProfile.isolationMethod,
      fullProfile.osUserContextId ?? null,
      fullProfile.executablePath ?? null,
      fullProfile.runnerEndpoint ?? null,
      fullProfile.verificationStatus,
      fullProfile.verificationMethod ?? null,
      fullProfile.verifiedAccountIdentity ?? null,
      fullProfile.lastVerifiedAt ?? null,
      fullProfile.status,
      JSON.stringify(fullProfile.allowedWorkspacePaths),
      JSON.stringify(fullProfile.associatedAgentIds),
      fullProfile.createdAt,
      fullProfile.updatedAt,
    );

    return fullProfile;
  }

  public getProfile(profileId: string): RuntimeProfile | null {
    const stmt = this.raw.prepare('SELECT * FROM runtime_profiles WHERE runtime_profile_id = ?');
    const row = stmt.get(profileId) as any;
    if (!row) return null;
    return this.rowToProfile(row);
  }

  public listProfiles(filter?: {
    status?: RuntimeStatus;
    verificationStatus?: VerificationStatus;
    provider?: RuntimeProvider;
  }): RuntimeProfile[] {
    let sql = 'SELECT * FROM runtime_profiles WHERE 1=1';
    const params: any[] = [];

    if (filter?.status) {
      sql += ' AND status = ?';
      params.push(filter.status);
    }
    if (filter?.verificationStatus) {
      sql += ' AND verification_status = ?';
      params.push(filter.verificationStatus);
    }
    if (filter?.provider) {
      sql += ' AND provider = ?';
      params.push(filter.provider);
    }

    sql += ' ORDER BY created_at ASC';
    const rows = this.raw.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.rowToProfile(r));
  }

  public updateVerification(
    profileId: string,
    status: VerificationStatus,
    method?: string,
    accountIdentity?: string,
  ): void {
    const now = new Date().toISOString();
    const stmt = this.raw.prepare(`
      UPDATE runtime_profiles
      SET verification_status = ?,
          verification_method = COALESCE(?, verification_method),
          verified_account_identity = ?,
          last_verified_at = ?,
          updated_at = ?
      WHERE runtime_profile_id = ?
    `);
    stmt.run(status, method ?? null, accountIdentity ?? null, now, now, profileId);
  }

  public updateStatus(profileId: string, status: RuntimeStatus): void {
    const now = new Date().toISOString();
    const stmt = this.raw.prepare(`
      UPDATE runtime_profiles
      SET status = ?, updated_at = ?
      WHERE runtime_profile_id = ?
    `);
    stmt.run(status, now, profileId);
  }

  public updateRunnerEndpoint(profileId: string, endpoint: string | null): void {
    const now = new Date().toISOString();
    const stmt = this.raw.prepare(`
      UPDATE runtime_profiles
      SET runner_endpoint = ?, updated_at = ?
      WHERE runtime_profile_id = ?
    `);
    stmt.run(endpoint, now, profileId);
  }

  public associateAgent(profileId: string, agentId: string): void {
    const profile = this.getProfile(profileId);
    if (!profile) return;
    if (!profile.associatedAgentIds.includes(agentId)) {
      profile.associatedAgentIds.push(agentId);
      this.upsertProfile(profile);
    }
  }

  public disassociateAgent(profileId: string, agentId: string): void {
    const profile = this.getProfile(profileId);
    if (!profile) return;
    profile.associatedAgentIds = profile.associatedAgentIds.filter((id) => id !== agentId);
    this.upsertProfile(profile);
  }

  public deleteProfile(profileId: string): boolean {
    if (profileId === 'profile-host-default') {
      return false;
    }
    const stmt = this.raw.prepare('DELETE FROM runtime_profiles WHERE runtime_profile_id = ?');
    const result = stmt.run(profileId);
    return Number(result.changes) > 0;
  }

  public getProfilesForAgent(agentId: string): RuntimeProfile[] {
    const profiles = this.listProfiles();
    return profiles.filter((p) => p.associatedAgentIds.includes(agentId));
  }

  private rowToProfile(row: any): RuntimeProfile {
    let allowedWorkspacePaths: string[] = [];
    let associatedAgentIds: string[] = [];

    if (row.allowed_workspace_paths) {
      try {
        allowedWorkspacePaths = JSON.parse(row.allowed_workspace_paths);
      } catch {
        allowedWorkspacePaths = [];
      }
    }

    if (row.associated_agent_ids) {
      try {
        associatedAgentIds = JSON.parse(row.associated_agent_ids);
      } catch {
        associatedAgentIds = [];
      }
    }

    return {
      runtimeProfileId: row.runtime_profile_id,
      displayLabel: row.display_label,
      provider: row.provider,
      authenticationMethod: row.authentication_method,
      isolationMethod: row.isolation_method,
      osUserContextId: row.os_user_context_id ?? undefined,
      executablePath: row.executable_path ?? undefined,
      runnerEndpoint: row.runner_endpoint ?? undefined,
      verificationStatus: row.verification_status,
      verificationMethod: row.verification_method ?? undefined,
      verifiedAccountIdentity: row.verified_account_identity ?? undefined,
      lastVerifiedAt: row.last_verified_at ?? undefined,
      status: row.status,
      allowedWorkspacePaths,
      associatedAgentIds,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export { CapabilityRepository } from '../capabilityRepository.js';
