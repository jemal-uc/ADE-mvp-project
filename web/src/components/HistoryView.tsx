import React, { useState, useEffect, useCallback } from 'react';
import type { TaskRecord } from '../api';
import { fetchTasks } from '../api';

interface HistoryViewProps {
  tasks?: TaskRecord[];
  onSelectTask: (taskId: string) => void;
  onRefresh?: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  tasks: initialTasks = [],
  onSelectTask,
  onRefresh
}) => {
  const [tasks, setTasks] = useState<TaskRecord[]>(initialTasks);
  const [totalCount, setTotalCount] = useState<number>(initialTasks.length);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [workspaceFilter, setWorkspaceFilter] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [loading, setLoading] = useState<boolean>(false);

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setPage(1); // reset to page 1 on new search
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchTasks({
        status: selectedStatus,
        limit: pageSize,
        offset: (page - 1) * pageSize,
        search: debouncedSearch,
        workspace: workspaceFilter
      });
      setTasks(res.tasks || []);
      setTotalCount(res.totalCount !== undefined ? res.totalCount : (res.tasks || []).length);
    } catch (err) {
      console.error('Failed to load paginated history tasks:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedStatus, pageSize, page, debouncedSearch, workspaceFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRefresh = () => {
    loadData();
    onRefresh?.();
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentOffset = (page - 1) * pageSize;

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

  const statuses = ['ALL', 'COMPLETED', 'TIMED_OUT', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'QUEUED', 'PLANNING'];

  const isExactTaskId = searchTerm.trim().toUpperCase().startsWith('TASK-');

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Execution History</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Persistent SQLite audit record of all multi-agent runs, plans, checkpoints, diffs, and verdicts ({totalCount.toLocaleString()} total tasks recorded).
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <button className="btn btn-secondary" onClick={handleRefresh} disabled={loading}>
            {loading ? '↻ Loading...' : '↻ Refresh List'}
          </button>
        </div>
      </div>

      {/* Filter and Search Card */}
      <div className="card" style={{ padding: '1rem', marginBottom: '1.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: 2, minWidth: '260px' }}>
          <input
            type="text"
            placeholder="Search by Task ID (e.g. TASK-1792...) or prompt keyword..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ padding: '0.5rem 0.75rem', width: '100%' }}
          />
        </div>

        <div style={{ flex: 1, minWidth: '180px' }}>
          <input
            type="text"
            placeholder="Filter by workspace path..."
            value={workspaceFilter}
            onChange={(e) => {
              setWorkspaceFilter(e.target.value);
              setPage(1);
            }}
            style={{ padding: '0.5rem 0.75rem', width: '100%' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {statuses.map((st) => (
            <button
              key={st}
              className={`nav-btn ${selectedStatus === st ? 'active' : ''}`}
              style={{ fontSize: '0.78rem', padding: '0.35rem 0.65rem' }}
              onClick={() => {
                setSelectedStatus(st);
                setPage(1);
              }}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Direct Task Navigation Bar if Task ID is detected */}
      {isExactTaskId && (
        <div style={{
          backgroundColor: 'rgba(56, 189, 248, 0.1)',
          border: '1px solid #38bdf8',
          borderRadius: '6px',
          padding: '0.75rem 1rem',
          marginBottom: '1rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <span style={{ fontSize: '0.88rem', color: '#e0f2fe' }}>
            Direct Task ID Detected: <strong style={{ fontFamily: 'monospace' }}>{searchTerm.trim()}</strong>
          </span>
          <button
            className="btn btn-primary"
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
            onClick={() => onSelectTask(searchTerm.trim())}
          >
            Open Task Detail →
          </button>
        </div>
      )}

      {/* Table Container */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Prompt</th>
              <th>Workspace</th>
              <th>Status</th>
              <th>Resume</th>
              <th>Duration</th>
              <th>Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && tasks.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                  Loading execution records from SQLite database...
                </td>
              </tr>
            ) : tasks.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '2.5rem' }}>
                  No execution records matching current search and status filters.
                </td>
              </tr>
            ) : (
              tasks.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--accent-cyan)' }}>
                    {t.id}
                  </td>
                  <td style={{ maxWidth: '300px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {t.prompt}
                  </td>
                  <td style={{ maxWidth: '180px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-muted)' }}>
                    {t.workspace}
                  </td>
                  <td>
                    <span className={`badge ${getStatusBadgeClass(t.status)}`}>
                      {t.status}
                    </span>
                  </td>
                  <td>
                    {t.resumeEligibility === 'RESUME_AVAILABLE' ? (
                      <span style={{ color: '#34d399', fontSize: '0.78rem', fontWeight: 600 }}>⚡ Eligible</span>
                    ) : t.status === 'TIMED_OUT' ? (
                      <span style={{ color: '#f87171', fontSize: '0.78rem' }}>Blocked</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>—</span>
                    )}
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

      {/* Pagination Controls */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: '1.25rem',
        padding: '0.75rem 1rem',
        backgroundColor: 'rgba(255, 255, 255, 0.02)',
        borderRadius: '6px',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        flexWrap: 'wrap',
        gap: '0.75rem'
      }}>
        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          Showing <strong>{totalCount > 0 ? currentOffset + 1 : 0}</strong> - <strong>{Math.min(currentOffset + pageSize, totalCount)}</strong> of <strong>{totalCount.toLocaleString()}</strong> tasks
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <label style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Page Size:</label>
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            style={{ fontSize: '0.82rem', padding: '0.25rem 0.5rem', backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }}
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>

          <button
            className="btn btn-secondary"
            disabled={page <= 1 || loading}
            onClick={() => setPage(1)}
            style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
            title="First Page"
          >
            ««
          </button>
          <button
            className="btn btn-secondary"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
            title="Previous Page"
          >
            ‹ Prev
          </button>

          <span style={{ fontSize: '0.85rem', color: '#fff', padding: '0 0.4rem' }}>
            Page <strong>{page}</strong> of <strong>{totalPages}</strong>
          </span>

          <button
            className="btn btn-secondary"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
            title="Next Page"
          >
            Next ›
          </button>
          <button
            className="btn btn-secondary"
            disabled={page >= totalPages || loading}
            onClick={() => setPage(totalPages)}
            style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
            title="Last Page"
          >
            »»
          </button>
        </div>
      </div>
    </div>
  );
};
