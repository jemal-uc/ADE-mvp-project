import React, { useEffect, useState } from 'react';

import { Button } from './ui/Button.js';
import { Modal } from './ui/Modal.js';

interface HistoricalIntelligenceCenterProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType =
  | 'overview'
  | 'agents'
  | 'departments'
  | 'tasks'
  | 'executions'
  | 'collaboration'
  | 'database';

interface OverviewData {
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
  agentPerformance: Array<{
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
  }>;
  departmentPerformance: Array<{
    department: string;
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    avgDurationMs: number;
    completionRatePercent: number;
  }>;
  collaboration: {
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
  };
  taskMetrics: {
    totalTasks: number;
    statusCounts: Record<string, number>;
    priorityCounts: Record<string, number>;
    avgCompletionDurationMs: number;
    totalRetries: number;
  };
  executionMetrics: {
    totalExecutions: number;
    runtimeCounts: Record<string, number>;
    statusCounts: Record<string, number>;
    avgWorkerDurationMs: number;
    exitCodeDistribution: Record<number, number>;
  };
}

interface DatabaseHealthData {
  integrity: { ok: boolean; details: string[] };
  stats: {
    dbPath: string;
    fileSizeBytes: number;
    walSizeBytes: number;
    integrityOk: boolean;
    tableCounts: Record<string, number>;
  };
}

export const HistoricalIntelligenceCenter: React.FC<HistoricalIntelligenceCenterProps> = ({
  isOpen,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [dbHealth, setDbHealth] = useState<DatabaseHealthData | null>(null);
  const [opNotice, setOpNotice] = useState<string | null>(null);

  const fetchAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const [resOverview, resHealth] = await Promise.all([
        fetch('/api/analytics/overview'),
        fetch('/api/database/health'),
      ]);

      if (!resOverview.ok || !resHealth.ok) {
        throw new Error('Failed to fetch analytics or database health');
      }

      const ovData = await resOverview.json();
      const hlData = await resHealth.json();

      setOverview(ovData);
      setDbHealth(hlData);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void fetchAnalytics();
    }
  }, [isOpen]);

  const handleBackup = async () => {
    setOpNotice('Creating hot database backup...');
    try {
      const res = await fetch('/api/database/backup', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setOpNotice(`Backup created successfully: ${data.backupPath}`);
        void fetchAnalytics();
      } else {
        setOpNotice(`Backup failed: ${data.error}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOpNotice(`Backup request failed: ${msg}`);
    }
  };

  const handleCheckpoint = async () => {
    setOpNotice('Executing WAL checkpoint truncate...');
    try {
      const res = await fetch('/api/database/checkpoint', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setOpNotice('WAL checkpoint completed successfully.');
        void fetchAnalytics();
      } else {
        setOpNotice(`Checkpoint failed: ${data.error}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOpNotice(`Checkpoint request failed: ${msg}`);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="📊 Historical Intelligence & Telemetry Center"
      className="max-w-5xl w-full h-[88vh] flex flex-col"
    >
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border pb-3 mb-4">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            variant={activeTab === 'overview' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('overview')}
          >
            Executive Summary
          </Button>
          <Button
            variant={activeTab === 'agents' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('agents')}
          >
            Agent Performance
          </Button>
          <Button
            variant={activeTab === 'departments' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('departments')}
          >
            Departments
          </Button>
          <Button
            variant={activeTab === 'tasks' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('tasks')}
          >
            Task Lifecycle
          </Button>
          <Button
            variant={activeTab === 'executions' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('executions')}
          >
            Worker Executions
          </Button>
          <Button
            variant={activeTab === 'collaboration' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('collaboration')}
          >
            Collaboration
          </Button>
          <Button
            variant={activeTab === 'database' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('database')}
          >
            Database & Ops
          </Button>
        </div>

        {/* Global Controls */}
        <div className="flex items-center gap-2">
          <Button variant="default" size="sm" onClick={() => void fetchAnalytics()}>
            🔄 Refresh
          </Button>
        </div>
      </div>

      {/* Operation Notice Banner */}
      {opNotice && (
        <div className="mb-3 px-3 py-2 bg-bg-dark border-2 border-border text-xs flex items-center justify-between">
          <span className="text-accent">{opNotice}</span>
          <button
            onClick={() => setOpNotice(null)}
            className="text-text-muted hover:text-text cursor-pointer ml-3 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="mb-3 p-3 bg-bg-dark border-2 border-warning text-xs text-warning">
          Error loading telemetry analytics: {error}
        </div>
      )}

      {/* Loading state */}
      {loading && !overview && (
        <div className="flex-1 flex items-center justify-center text-text-muted text-sm">
          Loading historical telemetry database...
        </div>
      )}

      {/* Tab Contents */}
      {overview && (
        <div className="flex-1 overflow-y-auto pr-1 text-sm space-y-4">
          {/* TAB 1: EXECUTIVE OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="pixel-panel p-3 bg-bg-dark border border-border">
                  <div className="text-2xs text-text-muted uppercase tracking-wider">Total Agents</div>
                  <div className="text-2xl font-bold text-accent">{overview.summary.totalAgents}</div>
                  <div className="text-2xs text-text-muted">Registered in swarm</div>
                </div>
                <div className="pixel-panel p-3 bg-bg-dark border border-border">
                  <div className="text-2xs text-text-muted uppercase tracking-wider">Total Tasks</div>
                  <div className="text-2xl font-bold text-text">{overview.summary.totalTasks}</div>
                  <div className="text-2xs text-success">
                    {overview.summary.completedTasks} completed ({overview.summary.totalTasks > 0 ? Math.round((overview.summary.completedTasks / overview.summary.totalTasks) * 100) : 0}%)
                  </div>
                </div>
                <div className="pixel-panel p-3 bg-bg-dark border border-border">
                  <div className="text-2xs text-text-muted uppercase tracking-wider">Worker Executions</div>
                  <div className="text-2xl font-bold text-text">{overview.summary.totalExecutions}</div>
                  <div className="text-2xs text-text-muted">
                    Avg duration: {Math.round((overview.executionMetrics.avgWorkerDurationMs || 0) / 1000)}s
                  </div>
                </div>
                <div className="pixel-panel p-3 bg-bg-dark border border-border">
                  <div className="text-2xs text-text-muted uppercase tracking-wider">Database Size</div>
                  <div className="text-2xl font-bold text-success">
                    {Math.round((dbHealth?.stats.fileSizeBytes || 0) / 1024)} KB
                  </div>
                  <div className="text-2xs text-text-muted">
                    WAL: {Math.round((dbHealth?.stats.walSizeBytes || 0) / 1024)} KB | Integrity:{' '}
                    {dbHealth?.integrity.ok ? 'OK' : 'Error'}
                  </div>
                </div>
              </div>

              {/* Collaboration Highlights */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted">Messages Exchanged</div>
                  <div className="text-lg font-bold">{overview.summary.totalMessages}</div>
                </div>
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted">Task Handoffs</div>
                  <div className="text-lg font-bold">{overview.summary.totalHandoffs}</div>
                </div>
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted">Shared Memories</div>
                  <div className="text-lg font-bold">{overview.summary.totalMemories}</div>
                </div>
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted">Peer Reviews</div>
                  <div className="text-lg font-bold">{overview.summary.totalReviews}</div>
                </div>
              </div>

              {/* Top Agents Snapshot */}
              <div className="pixel-panel p-4 border border-border space-y-2">
                <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                  Active Agent Performance Leaderboard
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-border text-text-muted">
                        <th className="py-1 px-2">Agent Name</th>
                        <th className="py-1 px-2">Department</th>
                        <th className="py-1 px-2 text-center">Tasks</th>
                        <th className="py-1 px-2 text-center">Completed</th>
                        <th className="py-1 px-2 text-center">Success %</th>
                        <th className="py-1 px-2 text-center">Avg Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.agentPerformance.map((a) => (
                        <tr key={a.agentName} className="border-b border-border/50 hover:bg-bg-dark">
                          <td className="py-1 px-2 font-bold text-accent">{a.agentName}</td>
                          <td className="py-1 px-2 text-text-muted">{a.department}</td>
                          <td className="py-1 px-2 text-center">{a.totalTasks}</td>
                          <td className="py-1 px-2 text-center text-success">{a.completedTasks}</td>
                          <td className="py-1 px-2 text-center font-bold">
                            {a.completionRatePercent}%
                          </td>
                          <td className="py-1 px-2 text-center text-text-muted">
                            {Math.round(a.avgDurationMs / 1000)}s
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: AGENT PERFORMANCE */}
          {activeTab === 'agents' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {overview.agentPerformance.map((a) => (
                  <div key={a.agentName} className="pixel-panel p-4 border border-border space-y-2">
                    <div className="flex items-center justify-between border-b border-border pb-2">
                      <div>
                        <div className="font-bold text-accent text-sm">{a.agentName}</div>
                        <div className="text-2xs text-text-muted">
                          {a.role} • {a.department}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-bold px-2 py-0.5 bg-bg-dark border border-border text-success">
                          {a.completionRatePercent}% Success
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center pt-1 text-xs">
                      <div className="bg-bg-dark p-2 border border-border/50">
                        <div className="text-text-muted text-2xs">Tasks</div>
                        <div className="font-bold">
                          {a.completedTasks} / {a.totalTasks}
                        </div>
                      </div>
                      <div className="bg-bg-dark p-2 border border-border/50">
                        <div className="text-text-muted text-2xs">Executions</div>
                        <div className="font-bold">
                          {a.successfulExecutions} / {a.totalExecutions}
                        </div>
                      </div>
                      <div className="bg-bg-dark p-2 border border-border/50">
                        <div className="text-text-muted text-2xs">Avg Latency</div>
                        <div className="font-bold">{Math.round(a.avgDurationMs / 1000)}s</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-2xs text-text-muted pt-1">
                      <span>Reviews Authored: {a.reviewsAuthored}</span>
                      <span>Reviews Conducted: {a.reviewsConducted}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: DEPARTMENTS */}
          {activeTab === 'departments' && (
            <div className="space-y-4">
              <div className="pixel-panel p-4 border border-border space-y-3">
                <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                  Department Workload & Throughput
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {overview.departmentPerformance.map((d) => (
                    <div key={d.department} className="p-3 bg-bg-dark border border-border space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-xs">{d.department}</div>
                        <div className="text-2xs font-bold text-accent">
                          {d.completionRatePercent}% Completion
                        </div>
                      </div>
                      <div className="w-full bg-border h-2 overflow-hidden">
                        <div
                          className="bg-accent h-full"
                          style={{ width: `${Math.min(100, d.completionRatePercent)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-2xs text-text-muted">
                        <span>Total Tasks: {d.totalTasks}</span>
                        <span>Completed: {d.completedTasks}</span>
                        <span>Failed: {d.failedTasks}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: TASK LIFECYCLE */}
          {activeTab === 'tasks' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="pixel-panel p-4 border border-border space-y-2">
                  <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                    Tasks by Status
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {Object.entries(overview.taskMetrics.statusCounts).map(([status, count]) => (
                      <div key={status} className="flex items-center justify-between py-1 border-b border-border/30">
                        <span className="capitalize">{status}</span>
                        <span className="font-bold px-2 py-0.5 bg-bg-dark border border-border">{count}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pixel-panel p-4 border border-border space-y-2">
                  <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                    Tasks by Priority
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {Object.entries(overview.taskMetrics.priorityCounts).map(([priority, count]) => (
                      <div key={priority} className="flex items-center justify-between py-1 border-b border-border/30">
                        <span className="capitalize">{priority}</span>
                        <span className="font-bold px-2 py-0.5 bg-bg-dark border border-border">{count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pixel-panel p-4 border border-border flex items-center justify-between">
                <div>
                  <div className="font-bold text-sm">Average Task Completion Latency</div>
                  <div className="text-2xs text-text-muted">Across all completed historical tasks</div>
                </div>
                <div className="text-xl font-bold text-accent">
                  {Math.round(overview.taskMetrics.avgCompletionDurationMs / 1000)} seconds
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: WORKER EXECUTIONS */}
          {activeTab === 'executions' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted uppercase">Total Executions</div>
                  <div className="text-xl font-bold">{overview.executionMetrics.totalExecutions}</div>
                </div>
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted uppercase">Avg Worker Duration</div>
                  <div className="text-xl font-bold">
                    {Math.round((overview.executionMetrics.avgWorkerDurationMs || 0) / 1000)}s
                  </div>
                </div>
                <div className="pixel-panel p-3 border border-border">
                  <div className="text-2xs text-text-muted uppercase">Runtimes Used</div>
                  <div className="text-xs font-bold space-x-2 pt-1">
                    {Object.entries(overview.executionMetrics.runtimeCounts).map(([rt, c]) => (
                      <span key={rt} className="px-1.5 py-0.5 bg-bg-dark border border-border">
                        {rt}: {c}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pixel-panel p-4 border border-border space-y-2">
                <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                  Execution Status Breakdown
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                  {Object.entries(overview.executionMetrics.statusCounts).map(([status, count]) => (
                    <div key={status} className="bg-bg-dark p-2 border border-border">
                      <div className="text-2xs text-text-muted capitalize">{status}</div>
                      <div className="font-bold text-sm">{count}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pixel-panel p-4 border border-border space-y-2">
                <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                  Process Exit Code Distribution
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                  {Object.entries(overview.executionMetrics.exitCodeDistribution).map(([code, count]) => (
                    <div key={code} className="bg-bg-dark p-2 border border-border">
                      <div className="text-2xs text-text-muted">Exit Code {code}</div>
                      <div className="font-bold text-sm text-accent">{count}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: COLLABORATION */}
          {activeTab === 'collaboration' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="pixel-panel p-4 border border-border space-y-2">
                  <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                    Messaging Bus
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Total Messages:</span>
                      <span className="font-bold">{overview.collaboration.totalMessages}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Delivered:</span>
                      <span className="font-bold text-success">{overview.collaboration.messagesDelivered}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Acknowledged:</span>
                      <span className="font-bold text-accent">{overview.collaboration.messagesAcknowledged}</span>
                    </div>
                  </div>
                </div>

                <div className="pixel-panel p-4 border border-border space-y-2">
                  <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                    Task Handoffs
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Total Handoffs:</span>
                      <span className="font-bold">{overview.collaboration.totalHandoffs}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Accepted:</span>
                      <span className="font-bold text-success">{overview.collaboration.handoffsAccepted}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Rejected:</span>
                      <span className="font-bold text-warning">{overview.collaboration.handoffsRejected}</span>
                    </div>
                  </div>
                </div>

                <div className="pixel-panel p-4 border border-border space-y-2">
                  <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                    Peer Reviews
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Total Reviews:</span>
                      <span className="font-bold">{overview.collaboration.totalReviews}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Approved:</span>
                      <span className="font-bold text-success">{overview.collaboration.reviewsApproved}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Needs Revision:</span>
                      <span className="font-bold text-warning">{overview.collaboration.reviewsNeedsRevision}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Rejected:</span>
                      <span className="font-bold text-warning">{overview.collaboration.reviewsRejected}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: DATABASE & OPERATIONS */}
          {activeTab === 'database' && (
            <div className="space-y-4">
              <div className="pixel-panel p-4 border border-border space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <div className="font-bold text-xs uppercase tracking-wider">
                    Embedded SQLite Engine Status
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 border font-bold ${
                      dbHealth?.integrity.ok
                        ? 'border-success text-success bg-bg-dark'
                        : 'border-warning text-warning bg-bg-dark'
                    }`}
                  >
                    Integrity: {dbHealth?.integrity.ok ? 'Verified (OK)' : 'Corrupt'}
                  </span>
                </div>

                <div className="text-xs space-y-1">
                  <div>
                    <span className="text-text-muted">Database File: </span>
                    <span className="font-mono text-2xs">{dbHealth?.stats.dbPath}</span>
                  </div>
                  <div className="flex gap-4">
                    <span>
                      Size: <strong>{Math.round((dbHealth?.stats.fileSizeBytes || 0) / 1024)} KB</strong>
                    </span>
                    <span>
                      WAL Buffer: <strong>{Math.round((dbHealth?.stats.walSizeBytes || 0) / 1024)} KB</strong>
                    </span>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap gap-2">
                  <Button variant="accent" size="sm" onClick={() => void handleBackup()}>
                    💾 Create Hot Backup
                  </Button>
                  <Button variant="default" size="sm" onClick={() => void handleCheckpoint()}>
                    ⚡ Checkpoint WAL
                  </Button>
                  <Button variant="default" size="sm" onClick={() => void fetchAnalytics()}>
                    🔍 Verify Integrity
                  </Button>
                </div>
              </div>

              {/* Relational Table Row Counts */}
              <div className="pixel-panel p-4 border border-border space-y-2">
                <div className="font-bold text-xs uppercase tracking-wider border-b border-border pb-1">
                  Relational Tables & Verified Row Counts
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {dbHealth?.stats.tableCounts &&
                    Object.entries(dbHealth.stats.tableCounts).map(([table, count]) => (
                      <div key={table} className="bg-bg-dark p-2 border border-border flex justify-between">
                        <span className="text-text-muted font-mono text-2xs">{table}</span>
                        <span className="font-bold text-accent">{count}</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
