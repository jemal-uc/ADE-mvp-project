import React, { useState } from 'react';
import type { TaskRecord } from '../api';

interface HistoryViewProps {
  tasks: TaskRecord[];
  onSelectTask: (taskId: string) => void;
  onRefresh: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  tasks,
  onSelectTask,
  onRefresh
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');

  const filteredTasks = tasks.filter((t) => {
    const matchesSearch =
      t.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.prompt.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.workspace.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus =
      selectedStatus === 'ALL' || t.status.toUpperCase() === selectedStatus.toUpperCase();

    return matchesSearch && matchesStatus;
  });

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

  const statuses = ['ALL', 'COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'QUEUED', 'PLANNING'];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Execution History</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Persistent SQLite audit record of past multi-agent runs, plans, diffs, and verdicts.
          </p>
        </div>
        <button className="btn btn-secondary" onClick={onRefresh}>
          ↻ Refresh List
        </button>
      </div>

      <div className="card" style={{ padding: '1rem', marginBottom: '1.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: '250px' }}>
          <input
            type="text"
            placeholder="Search by Task ID, prompt keyword, or workspace..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ padding: '0.5rem 0.75rem' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {statuses.map((st) => (
            <button
              key={st}
              className={`nav-btn ${selectedStatus === st ? 'active' : ''}`}
              style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
              onClick={() => setSelectedStatus(st)}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Prompt</th>
              <th>Workspace</th>
              <th>Status</th>
              <th>Duration</th>
              <th>Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredTasks.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: '2.5rem' }}>
                  No execution records matching current search and status filters.
                </td>
              </tr>
            ) : (
              filteredTasks.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--accent-cyan)' }}>
                    {t.id}
                  </td>
                  <td style={{ maxWidth: '320px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {t.prompt}
                  </td>
                  <td style={{ maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-muted)' }}>
                    {t.workspace}
                  </td>
                  <td>
                    <span className={`badge ${getStatusBadgeClass(t.status)}`}>
                      {t.status}
                    </span>
                  </td>
                  <td>{t.durationMs ? `${(t.durationMs / 1000).toFixed(1)}s` : '—'}</td>
                  <td>{new Date(t.createdAt).toLocaleString()}</td>
                  <td>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '0.3rem 0.65rem', fontSize: '0.8rem' }}
                      onClick={() => onSelectTask(t.id)}
                    >
                      View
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
