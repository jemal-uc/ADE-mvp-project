import React from 'react';
import type { TaskRecord, AgentInfo } from '../api';

interface DashboardViewProps {
  tasks: TaskRecord[];
  agents: AgentInfo[];
  roles: Record<string, string>;
  onNavigate: (view: string, taskId?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  tasks,
  agents,
  roles,
  onNavigate
}) => {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.status === 'COMPLETED').length;
  const inProgress = tasks.filter((t) =>
    ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'TESTING', 'REVIEWING'].includes(t.status)
  ).length;
  const failed = tasks.filter((t) =>
    ['FAILED', 'BLOCKED', 'TIMED_OUT', 'INTERRUPTED', 'CANCELLED'].includes(t.status)
  ).length;
  const successRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  const recentTasks = tasks.slice(0, 8);

  const getAgentName = (agentId: string) => {
    const found = agents.find((a) => a.id === agentId);
    return found ? found.name : agentId;
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'COMPLETED':
        return 'badge-completed';
      case 'FAILED':
      case 'BLOCKED':
      case 'TIMED_OUT':
        return 'badge-failed';
      case 'CANCELLED':
      case 'INTERRUPTED':
        return 'badge-cancelled';
      case 'QUEUED':
        return 'badge-queued';
      default:
        return 'badge-planning';
    }
  };

  return (
    <div>
      <div className="safety-banner">
        <span>🛡️</span>
        <div>
          <strong>AI Safety Notice:</strong> All tasks execute strictly within authorized sandbox boundaries.
          AI review approvals are strictly non-human advisory. Automated Git push and remote deployments are permanently disabled.
        </div>
      </div>

      <div className="metrics-grid">
        <div className="card">
          <div className="card-title">Total Tasks</div>
          <div className="metric-value">{total}</div>
          <div className="metric-sub">Executed in local SQLite</div>
        </div>
        <div className="card">
          <div className="card-title">Completed (Approved)</div>
          <div className="metric-value" style={{ color: 'var(--status-success)' }}>
            {completed}
          </div>
          <div className="metric-sub">{successRate}% success rate</div>
        </div>
        <div className="card">
          <div className="card-title">Active / Running</div>
          <div className="metric-value" style={{ color: 'var(--accent-cyan)' }}>
            {inProgress}
          </div>
          <div className="metric-sub">Real-time orchestrated</div>
        </div>
        <div className="card">
          <div className="card-title">Rejected / Failed</div>
          <div className="metric-value" style={{ color: 'var(--status-error)' }}>
            {failed}
          </div>
          <div className="metric-sub">Safety-blocked or QA rejected</div>
        </div>
      </div>

      <h2 style={{ fontSize: '1.1rem', marginBottom: '0.85rem', color: '#fff' }}>
        Active Agent Topology
      </h2>
      <div className="agent-grid">
        <div className="agent-card">
          <div className="agent-header">
            <span className="agent-role-badge">Orchestrator & Analyst</span>
            <span style={{ fontSize: '0.75rem', color: 'var(--status-success)' }}>● Active</span>
          </div>
          <div className="agent-name">{getAgentName(roles.analyst || 'codex')}</div>
          <div className="agent-meta">Assigned roles: Orchestrator, Planning Analyst</div>
          <div className="caps-list">
            <span className="cap-tag">Planning</span>
            <span className="cap-tag">Code Generation</span>
            <span className="cap-tag">Reasoning</span>
          </div>
        </div>

        <div className="agent-card">
          <div className="agent-header">
            <span className="agent-role-badge" style={{ backgroundColor: '#064e3b', color: '#6ee7b7', borderColor: '#047857' }}>
              Implementation Worker
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--status-success)' }}>● Active</span>
          </div>
          <div className="agent-name">{getAgentName(roles.implementer || 'antigravity')}</div>
          <div className="agent-meta">Assigned role: Code Modification Worker</div>
          <div className="caps-list">
            <span className="cap-tag">File Editing</span>
            <span className="cap-tag">Headless CLI</span>
            <span className="cap-tag">Sandbox Isolated</span>
          </div>
        </div>

        <div className="agent-card">
          <div className="agent-header">
            <span className="agent-role-badge">Independent QA Reviewer</span>
            <span style={{ fontSize: '0.75rem', color: 'var(--status-success)' }}>● Active</span>
          </div>
          <div className="agent-name">{getAgentName(roles.reviewer || 'codex')}</div>
          <div className="agent-meta">Assigned role: Diff & Test Evaluation</div>
          <div className="caps-list">
            <span className="cap-tag">Diff Review</span>
            <span className="cap-tag">Criteria Evaluation</span>
            <span className="cap-tag">QA Gate</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <h2 style={{ fontSize: '1.1rem', color: '#fff' }}>Recent Orchestration Tasks</h2>
        <button className="btn btn-primary" onClick={() => onNavigate('new-task')}>
          + New Task
        </button>
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Prompt</th>
              <th>Status</th>
              <th>Duration</th>
              <th>Created</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {recentTasks.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: '2rem' }}>
                  No tasks recorded yet. Click <strong>+ New Task</strong> to run your first multi-agent workflow.
                </td>
              </tr>
            ) : (
              recentTasks.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--accent-cyan)' }}>
                    {t.id}
                  </td>
                  <td style={{ maxWidth: '380px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {t.prompt}
                  </td>
                  <td>
                    <span className={`badge ${getStatusBadgeClass(t.status)}`}>
                      {t.status}
                    </span>
                  </td>
                  <td>{t.durationMs ? `${(t.durationMs / 1000).toFixed(1)}s` : '—'}</td>
                  <td>{new Date(t.createdAt).toLocaleTimeString()}</td>
                  <td>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.3rem 0.7rem', fontSize: '0.8rem' }}
                      onClick={() => onNavigate('task-detail', t.id)}
                    >
                      View Live
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
