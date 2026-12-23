import React, { useState, useEffect } from 'react';
import type { TaskMilestone, TaskRecoveryPolicy } from '../api';
import {
  getTaskMilestones,
  getTaskRecoveryPolicy,
  authorizeTaskRecoveryPolicy,
  revokeTaskRecoveryPolicy,
  pauseTaskRecovery,
  resumeTaskRecovery,
  cancelTaskRecovery
} from '../api';

interface MilestoneExecutionViewProps {
  taskId: string;
  onRefresh?: () => void;
}

export const MilestoneExecutionView: React.FC<MilestoneExecutionViewProps> = ({ taskId, onRefresh }) => {
  const [milestones, setMilestones] = useState<TaskMilestone[]>([]);
  const [activeMilestoneId, setActiveMilestoneId] = useState<string | null>(null);
  const [policy, setPolicy] = useState<TaskRecoveryPolicy | null>(null);
  const [autoStatus, setAutoStatus] = useState<string>('IDLE');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [msData, polData] = await Promise.all([
        getTaskMilestones(taskId).catch(() => ({ taskId, activeMilestoneId: null, milestones: [], totalCount: 0, passedCount: 0 })),
        getTaskRecoveryPolicy(taskId).catch(() => null)
      ]);

      setMilestones(msData.milestones || []);
      setActiveMilestoneId(msData.activeMilestoneId || null);
      if (polData) {
        setPolicy(polData.policy);
        setAutoStatus(polData.autoRecoveryStatus || 'IDLE');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load milestone data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, [taskId]);

  const handleAuthorizePolicy = async () => {
    if (!policy) return;
    try {
      setActionLoading(true);
      const res = await authorizeTaskRecoveryPolicy(taskId, {
        approvedBy: 'web-user'
      });
      setPolicy(res.policy);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Failed to authorize recovery policy: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleRevokePolicy = async () => {
    if (!policy) return;
    if (!confirm('Are you sure you want to revoke autonomous recovery authorization for this task?')) return;
    try {
      setActionLoading(true);
      const res = await revokeTaskRecoveryPolicy(taskId, {
        revokedBy: 'web-user',
        reason: 'Revoked by user via Web UI'
      });
      setPolicy(res.policy);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Failed to revoke recovery authorization: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handlePause = async () => {
    try {
      setActionLoading(true);
      await pauseTaskRecovery(taskId);
      setAutoStatus('PAUSED');
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Error pausing recovery: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleResume = async () => {
    try {
      setActionLoading(true);
      await resumeTaskRecovery(taskId);
      setAutoStatus('RECOVERING');
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Error resuming recovery: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!confirm('Are you sure you want to cancel autonomous recovery for this task?')) return;
    try {
      setActionLoading(true);
      await cancelTaskRecovery(taskId);
      setAutoStatus('CANCELED');
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Error canceling recovery: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PASSED':
        return <span className="badge badge-passed">PASSED</span>;
      case 'RUNNING':
        return <span className="badge badge-implementing">RUNNING</span>;
      case 'VERIFYING':
        return <span className="badge badge-reviewing">VERIFYING</span>;
      case 'READY':
        return <span className="badge badge-planning">READY</span>;
      case 'FAILED':
        return <span className="badge badge-failed">FAILED</span>;
      case 'BLOCKED':
        return <span className="badge badge-blocked">BLOCKED</span>;
      default:
        return <span className="badge badge-queued">PENDING</span>;
    }
  };

  const passedCount = milestones.filter(m => m.status === 'PASSED').length;
  const progressPercent = milestones.length > 0 ? Math.round((passedCount / milestones.length) * 100) : 0;

  if (loading && milestones.length === 0) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
        <div className="pulse-dot" style={{ margin: '0 auto 0.75rem auto' }}></div>
        <p style={{ fontSize: '0.88rem' }}>Loading milestone telemetry...</p>
      </div>
    );
  }

  return (
    <div className="milestone-container">
      {error && (
        <div style={{
          padding: '0.75rem 1rem',
          backgroundColor: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.3)',
          borderRadius: '6px',
          color: '#f87171',
          fontSize: '0.85rem'
        }}>
          {error}
        </div>
      )}

      {/* Overview Card */}
      <div className="milestone-overview-card">
        <div className="milestone-card-header">
          <div className="milestone-title-group">
            <svg
              className="w-5 h-5"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              style={{
                width: '20px',
                height: '20px',
                maxWidth: '20px',
                maxHeight: '20px',
                minWidth: '20px',
                minHeight: '20px',
                flexShrink: 0,
                display: 'inline-block',
                verticalAlign: 'middle',
                color: '#818cf8'
              }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
            <div>
              <h3 className="milestone-title" style={{ margin: 0 }}>
                Milestone Orchestration Progress
              </h3>
              <p className="milestone-subtitle" style={{ margin: 0 }}>
                Phase 10.12 Evidence-driven stage decomposition and verification status
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{
              fontSize: '0.78rem',
              padding: '0.25rem 0.65rem',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-secondary)',
              fontFamily: 'monospace',
              border: '1px solid var(--border-subtle)'
            }}>
              {passedCount} / {milestones.length} Completed
            </span>
            <span className={`badge ${
              autoStatus === 'RECOVERING' ? 'badge-cancelled' :
              autoStatus === 'PAUSED' ? 'badge-queued' :
              autoStatus === 'NEEDS_HUMAN_REVIEW' ? 'badge-failed' :
              'badge-completed'
            }`} style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem' }}>
              Auto-Recovery: {autoStatus}
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div style={{ marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
            <span>Progress: {progressPercent}%</span>
            <span>{passedCount} of {milestones.length} milestones verified</span>
          </div>
          <div className="milestone-progress-bar-bg">
            <div
              className="milestone-progress-bar-fill"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Milestone List */}
      <div>
        {milestones.length === 0 ? (
          <div className="milestone-empty-state">
            <svg
              className="milestone-empty-icon"
              width="36"
              height="36"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              style={{
                width: '36px',
                height: '36px',
                maxWidth: '48px',
                maxHeight: '48px',
                minWidth: '24px',
                minHeight: '24px',
                display: 'block',
                margin: '0 auto 0.75rem auto',
                color: 'var(--text-muted)'
              }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
            <p style={{ fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.25rem', fontSize: '0.9rem' }}>
              No milestone decomposition recorded for this task.
            </p>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
              Milestones are planned during analyst contract establishment.
            </p>
          </div>
        ) : (
          milestones.map((m) => {
            const isActive = m.id === activeMilestoneId;
            return (
              <div
                key={m.id}
                className={`milestone-item ${isActive ? 'active' : ''} ${m.status === 'PASSED' ? 'passed' : ''}`}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <span style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.75rem',
                      fontFamily: 'monospace',
                      fontWeight: 700,
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-color)'
                    }}>
                      #{m.sequenceOrder}
                    </span>
                    <div>
                      <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: '#fff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {m.objective}
                        {isActive && (
                          <span style={{
                            fontSize: '0.65rem',
                            padding: '0.1rem 0.4rem',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(99, 102, 241, 0.2)',
                            color: '#a5b4fc',
                            border: '1px solid rgba(99, 102, 241, 0.4)',
                            textTransform: 'uppercase',
                            fontWeight: 700
                          }}>
                            Active
                          </span>
                        )}
                      </h4>
                      <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                        {m.id}
                      </p>
                    </div>
                  </div>
                  <div>{getStatusBadge(m.status)}</div>
                </div>

                {/* Deliverables */}
                {m.requiredDeliverables && m.requiredDeliverables.length > 0 && (
                  <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-subtle)' }}>
                    <p style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                      Target Deliverables:
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      {m.requiredDeliverables.map((d, i) => (
                        <span key={i} style={{
                          fontSize: '0.75rem',
                          fontFamily: 'monospace',
                          padding: '0.2rem 0.5rem',
                          borderRadius: '4px',
                          backgroundColor: 'var(--bg-secondary)',
                          color: 'var(--accent-cyan)',
                          border: '1px solid var(--border-subtle)'
                        }}>
                          {d}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Acceptance Criteria */}
                {m.acceptanceCriteria && m.acceptanceCriteria.length > 0 && (
                  <div style={{ marginTop: '0.75rem' }}>
                    <p style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.3rem' }}>
                      Acceptance Criteria:
                    </p>
                    <ul style={{ paddingLeft: '1.25rem', margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {m.acceptanceCriteria.map((c, i) => (
                        <li key={i} style={{ marginBottom: '0.15rem' }}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Dependencies */}
                {m.dependencies && m.dependencies.length > 0 && (
                  <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    <span>Dependencies:</span> <strong style={{ color: 'var(--text-secondary)' }}>{m.dependencies.join(', ')}</strong>
                  </div>
                )}

                {/* Failure Reason */}
                {m.failureReason && (
                  <div style={{
                    marginTop: '0.75rem',
                    padding: '0.6rem 0.85rem',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    fontSize: '0.78rem',
                    color: '#f87171'
                  }}>
                    <strong>Failure Rationale:</strong> {m.failureReason}
                  </div>
                )}

                {/* Checkpoint Reference */}
                {m.checkpointId && (
                  <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#34d399', fontFamily: 'monospace' }}>
                    ✓ Verified Checkpoint: {m.checkpointId}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Autonomous Recovery Policy & Containment Card */}
      {policy && (
        <div className="milestone-overview-card">
          <div className="milestone-card-header">
            <div className="milestone-title-group">
              <svg
                className="w-5 h-5"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                style={{
                  width: '20px',
                  height: '20px',
                  maxWidth: '20px',
                  maxHeight: '20px',
                  minWidth: '20px',
                  minHeight: '20px',
                  flexShrink: 0,
                  display: 'inline-block',
                  verticalAlign: 'middle',
                  color: '#f59e0b'
                }}
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div>
                <h3 className="milestone-title" style={{ margin: 0 }}>
                  Autonomous Self-Recovery Governance & Policy
                </h3>
                <p className="milestone-subtitle" style={{ margin: 0 }}>
                  Pre-authorized recovery boundaries, failure classification whitelist, and circuit breaker caps
                </p>
              </div>
            </div>
            <div>
              {(() => {
                const authStatus = policy.authorizationStatus || (policy.userAuthorized ? 'AUTHORIZED' : 'AUTHORIZATION_REQUIRED');
                if (authStatus === 'AUTHORIZED') {
                  return <span className="badge badge-completed" style={{ padding: '0.35rem 0.65rem' }}>AUTHORIZED</span>;
                }
                if (authStatus === 'REVOKED') {
                  return <span className="badge badge-failed" style={{ padding: '0.35rem 0.65rem' }}>REVOKED</span>;
                }
                if (authStatus === 'EXPIRED') {
                  return <span className="badge badge-cancelled" style={{ padding: '0.35rem 0.65rem' }}>EXPIRED</span>;
                }
                return <span className="badge badge-planning" style={{ padding: '0.35rem 0.65rem' }}>AUTHORIZATION REQUIRED</span>;
              })()}
            </div>
          </div>

          <div className="milestone-policy-grid">
            <div className="milestone-policy-stat">
              <div className="milestone-policy-stat-label">Max Recovery Attempts</div>
              <div className="milestone-policy-stat-val">{policy.maxRecoveryAttempts}</div>
            </div>
            <div className="milestone-policy-stat">
              <div className="milestone-policy-stat-label">Max Task Wall-Clock</div>
              <div className="milestone-policy-stat-val">{Math.round(policy.maxTotalTaskDurationMs / 60000)} mins</div>
            </div>
            <div className="milestone-policy-stat">
              <div className="milestone-policy-stat-label">Max Code Revisions</div>
              <div className="milestone-policy-stat-val">{policy.maxAllowedRevisions}</div>
            </div>
          </div>

          <div style={{ marginTop: '1rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>Permitted Classifications:</span>{' '}
            {policy.permittedClassifications.join(', ')}
          </div>

          {policy.approvedAt && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#34d399' }}>
              ✓ Authorized by {policy.approvedBy || 'user'} at {new Date(policy.approvedAt).toLocaleString()}
            </div>
          )}
          {policy.revokedAt && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#f87171' }}>
              ⚠️ Authorization revoked by {policy.revokedBy || 'user'} at {new Date(policy.revokedAt).toLocaleString()}
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ marginTop: '1.25rem', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
            {(!policy.userAuthorized || policy.authorizationStatus === 'REVOKED' || policy.authorizationStatus === 'EXPIRED') ? (
              <button
                onClick={handleAuthorizePolicy}
                disabled={actionLoading}
                className="btn btn-primary"
                style={{ fontSize: '0.82rem' }}
              >
                Authorize Autonomous Recovery
              </button>
            ) : (
              <button
                onClick={handleRevokePolicy}
                disabled={actionLoading}
                className="btn btn-danger"
                style={{ fontSize: '0.82rem' }}
              >
                Revoke Authorization
              </button>
            )}
            {autoStatus === 'RECOVERING' && (
              <button
                onClick={handlePause}
                disabled={actionLoading}
                className="btn"
                style={{ fontSize: '0.82rem', backgroundColor: '#b45309', color: '#fff' }}
              >
                Pause Auto-Recovery
              </button>
            )}
            {autoStatus === 'PAUSED' && (
              <button
                onClick={handleResume}
                disabled={actionLoading}
                className="btn"
                style={{ fontSize: '0.82rem', backgroundColor: '#059669', color: '#fff' }}
              >
                Resume Auto-Recovery
              </button>
            )}
            {autoStatus !== 'CANCELED' && (
              <button
                onClick={handleCancel}
                disabled={actionLoading}
                className="btn"
                style={{ fontSize: '0.82rem', backgroundColor: '#4b5563', color: '#fff' }}
              >
                Cancel Recovery Loop
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
