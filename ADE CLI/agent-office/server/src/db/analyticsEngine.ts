/**
 * ADE Headquarters Historical Analytics Engine (Phase 5)
 *
 * Runs SQL aggregations and metrics queries on normalized relational SQLite tables
 * to deliver historical intelligence across agents, departments, tasks, executions, and collaboration.
 */

import type { DatabaseSync } from 'node:sqlite';

import type { AppDatabase } from './database.js';

export interface AgentPerformanceMetric {
  agentName: string;
  department: string;
  role: string;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  totalExecutions: number;
  successfulExecutions: number;
  failedExecutions: number;
  avgDurationMs: number;
  completionRatePercent: number;
  reviewsAuthored: number;
  reviewsConducted: number;
}

export interface DepartmentMetric {
  department: string;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  avgDurationMs: number;
  completionRatePercent: number;
}

export interface CollaborationMetric {
  totalMessages: number;
  messagesDelivered: number;
  messagesAcknowledged: number;
  totalHandoffs: number;
  handoffsAccepted: number;
  handoffsRejected: number;
  totalReviews: number;
  reviewsApproved: number;
  reviewsNeedsRevision: number;
  reviewsRejected: number;
}

export interface TaskLifecycleMetric {
  totalTasks: number;
  statusCounts: Record<string, number>;
  priorityCounts: Record<string, number>;
  avgCompletionDurationMs: number;
  totalRetries: number;
}

export interface ExecutionMetricSummary {
  totalExecutions: number;
  runtimeCounts: Record<string, number>;
  statusCounts: Record<string, number>;
  avgWorkerDurationMs: number;
  exitCodeDistribution: Record<number, number>;
}

export interface HistoricalIntelligenceOverview {
  summary: {
    totalAgents: number;
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    totalExecutions: number;
    totalMessages: number;
    totalHandoffs: number;
    totalMemories: number;
    totalReviews: number;
  };
  agentPerformance: AgentPerformanceMetric[];
  departmentPerformance: DepartmentMetric[];
  collaboration: CollaborationMetric;
  taskMetrics: TaskLifecycleMetric;
  executionMetrics: ExecutionMetricSummary;
}

export class AnalyticsEngine {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  public getOverview(): HistoricalIntelligenceOverview {
    // 1. High-level Summary counts
    const agentCount = (this.raw.prepare('SELECT COUNT(*) as count FROM agents').get() as any)?.count ?? 0;
    const taskCount = (this.raw.prepare('SELECT COUNT(*) as count FROM tasks').get() as any)?.count ?? 0;
    const completedTasks = (this.raw.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'completed'").get() as any)?.count ?? 0;
    const failedTasks = (this.raw.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'failed'").get() as any)?.count ?? 0;
    const executionCount = (this.raw.prepare('SELECT COUNT(*) as count FROM executions').get() as any)?.count ?? 0;
    const messageCount = (this.raw.prepare('SELECT COUNT(*) as count FROM messages').get() as any)?.count ?? 0;
    const handoffCount = (this.raw.prepare('SELECT COUNT(*) as count FROM handoffs').get() as any)?.count ?? 0;
    const memoryCount = (this.raw.prepare('SELECT COUNT(*) as count FROM memories').get() as any)?.count ?? 0;
    const reviewCount = (this.raw.prepare('SELECT COUNT(*) as count FROM reviews').get() as any)?.count ?? 0;

    return {
      summary: {
        totalAgents: agentCount,
        totalTasks: taskCount,
        completedTasks,
        failedTasks,
        totalExecutions: executionCount,
        totalMessages: messageCount,
        totalHandoffs: handoffCount,
        totalMemories: memoryCount,
        totalReviews: reviewCount,
      },
      agentPerformance: this.getAgentPerformance(),
      departmentPerformance: this.getDepartmentPerformance(),
      collaboration: this.getCollaborationMetrics(),
      taskMetrics: this.getTaskLifecycleMetrics(),
      executionMetrics: this.getExecutionMetrics(),
    };
  }

  public getAgentPerformance(): AgentPerformanceMetric[] {
    const agents = this.raw.prepare(`
      SELECT 
        a.agent_id, a.department, a.role,
        COUNT(DISTINCT t.task_id) as total_tasks,
        SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed_tasks,
        SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) as failed_tasks
      FROM agents a
      LEFT JOIN tasks t ON t.assigned_agent_id = a.agent_id
      GROUP BY a.agent_id, a.department, a.role
    `).all() as any[];

    return agents.map((a) => {
      const execStats = this.raw.prepare(`
        SELECT 
          COUNT(*) as total_execs,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_execs,
          SUM(CASE WHEN status = 'failed' OR status = 'timed_out' THEN 1 ELSE 0 END) as failed_execs,
          AVG(CASE WHEN duration_ms IS NOT NULL AND duration_ms > 0 THEN duration_ms ELSE NULL END) as avg_duration
        FROM executions
        WHERE agent_id = ?
      `).get(a.agent_id) as any;

      const revAuthored = (this.raw.prepare('SELECT COUNT(*) as c FROM reviews WHERE author_agent_id = ?').get(a.agent_id) as any)?.c ?? 0;
      const revConducted = (this.raw.prepare('SELECT COUNT(*) as c FROM reviews WHERE reviewer_agent_id = ?').get(a.agent_id) as any)?.c ?? 0;

      const totalTasks = a.total_tasks || 0;
      const completedTasks = a.completed_tasks || 0;
      const rate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

      return {
        agentName: a.agent_id,
        department: a.department,
        role: a.role,
        totalTasks,
        completedTasks,
        failedTasks: a.failed_tasks || 0,
        totalExecutions: execStats?.total_execs ?? 0,
        successfulExecutions: execStats?.completed_execs ?? 0,
        failedExecutions: execStats?.failed_execs ?? 0,
        avgDurationMs: Math.round(execStats?.avg_duration || 0),
        completionRatePercent: rate,
        reviewsAuthored: revAuthored,
        reviewsConducted: revConducted,
      };
    });
  }

  public getDepartmentPerformance(): DepartmentMetric[] {
    const rows = this.raw.prepare(`
      SELECT 
        d.name as department,
        COUNT(t.task_id) as total_tasks,
        SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed_tasks,
        SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) as failed_tasks,
        AVG(CASE WHEN t.duration_ms IS NOT NULL AND t.duration_ms > 0 THEN t.duration_ms ELSE NULL END) as avg_duration
      FROM departments d
      LEFT JOIN tasks t ON t.required_department = d.name
      GROUP BY d.name
    `).all() as any[];

    return rows.map((r) => {
      const total = r.total_tasks || 0;
      const completed = r.completed_tasks || 0;
      const rate = total > 0 ? Math.round((completed / total) * 100) : 0;

      return {
        department: r.department,
        totalTasks: total,
        completedTasks: completed,
        failedTasks: r.failed_tasks || 0,
        avgDurationMs: Math.round(r.avg_duration || 0),
        completionRatePercent: rate,
      };
    });
  }

  public getCollaborationMetrics(): CollaborationMetric {
    const mRow = this.raw.prepare(`
      SELECT 
        COUNT(*) as total_msgs,
        SUM(CASE WHEN status = 'delivered' OR status = 'acknowledged' THEN 1 ELSE 0 END) as delivered,
        SUM(CASE WHEN status = 'acknowledged' THEN 1 ELSE 0 END) as acknowledged
      FROM messages
    `).get() as any;

    const hRow = this.raw.prepare(`
      SELECT 
        COUNT(*) as total_handoffs,
        SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END) as accepted,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected
      FROM handoffs
    `).get() as any;

    const rRow = this.raw.prepare(`
      SELECT 
        COUNT(*) as total_reviews,
        SUM(CASE WHEN verdict = 'approved' THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END) as needs_revision,
        SUM(CASE WHEN verdict = 'rejected' THEN 1 ELSE 0 END) as rejected
      FROM reviews
    `).get() as any;

    return {
      totalMessages: mRow?.total_msgs ?? 0,
      messagesDelivered: mRow?.delivered ?? 0,
      messagesAcknowledged: mRow?.acknowledged ?? 0,
      totalHandoffs: hRow?.total_handoffs ?? 0,
      handoffsAccepted: hRow?.accepted ?? 0,
      handoffsRejected: hRow?.rejected ?? 0,
      totalReviews: rRow?.total_reviews ?? 0,
      reviewsApproved: rRow?.approved ?? 0,
      reviewsNeedsRevision: rRow?.needs_revision ?? 0,
      reviewsRejected: rRow?.rejected ?? 0,
    };
  }

  public getTaskLifecycleMetrics(): TaskLifecycleMetric {
    const statusRows = this.raw.prepare(`
      SELECT status, COUNT(*) as count FROM tasks GROUP BY status
    `).all() as Array<{ status: string; count: number }>;

    const priorityRows = this.raw.prepare(`
      SELECT priority, COUNT(*) as count FROM tasks GROUP BY priority
    `).all() as Array<{ priority: string; count: number }>;

    const avgRow = this.raw.prepare(`
      SELECT 
        COUNT(*) as total,
        AVG(CASE WHEN duration_ms IS NOT NULL AND duration_ms > 0 THEN duration_ms ELSE NULL END) as avg_duration,
        SUM(retry_count) as total_retries
      FROM tasks
    `).get() as any;

    const statusCounts: Record<string, number> = {};
    for (const r of statusRows) {
      statusCounts[r.status] = r.count;
    }

    const priorityCounts: Record<string, number> = {};
    for (const r of priorityRows) {
      priorityCounts[r.priority] = r.count;
    }

    return {
      totalTasks: avgRow?.total ?? 0,
      statusCounts,
      priorityCounts,
      avgCompletionDurationMs: Math.round(avgRow?.avg_duration || 0),
      totalRetries: avgRow?.total_retries ?? 0,
    };
  }

  public getExecutionMetrics(): ExecutionMetricSummary {
    const totalRow = this.raw.prepare(`
      SELECT 
        COUNT(*) as total,
        AVG(CASE WHEN duration_ms IS NOT NULL AND duration_ms > 0 THEN duration_ms ELSE NULL END) as avg_duration
      FROM executions
    `).get() as any;

    const runtimeRows = this.raw.prepare(`
      SELECT runtime, COUNT(*) as count FROM executions GROUP BY runtime
    `).all() as Array<{ runtime: string; count: number }>;

    const statusRows = this.raw.prepare(`
      SELECT status, COUNT(*) as count FROM executions GROUP BY status
    `).all() as Array<{ status: string; count: number }>;

    const exitCodeRows = this.raw.prepare(`
      SELECT exit_code, COUNT(*) as count FROM executions WHERE exit_code IS NOT NULL GROUP BY exit_code
    `).all() as Array<{ exit_code: number; count: number }>;

    const runtimeCounts: Record<string, number> = {};
    for (const r of runtimeRows) runtimeCounts[r.runtime] = r.count;

    const statusCounts: Record<string, number> = {};
    for (const r of statusRows) statusCounts[r.status] = r.count;

    const exitCodeDistribution: Record<number, number> = {};
    for (const r of exitCodeRows) exitCodeDistribution[r.exit_code] = r.count;

    return {
      totalExecutions: totalRow?.total ?? 0,
      runtimeCounts,
      statusCounts,
      avgWorkerDurationMs: Math.round(totalRow?.avg_duration || 0),
      exitCodeDistribution,
    };
  }
}
