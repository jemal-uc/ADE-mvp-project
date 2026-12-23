import React, { useState, useEffect, useRef } from 'react';
import type {
  TaskRecord,
  InterAgentEvent,
  ExecutionAttemptRecord,
  TaskCheckpointRecord,
  ResumePreviewResult,
  PreflightRecoveryPreview,
  ValidationRunRecord,
  ValidationPolicyInfo
} from '../api';
import {
  fetchTaskDetail,
  cancelTask,
  subscribeToTaskEvents,
  fetchInterAgentEvents,
  fetchTaskContinuations,
  requestHumanReview,
  pauseRevisions,
  fetchTaskAttempts,
  fetchTaskCheckpoints,
  previewResume,
  confirmResume,
  cancelResume,
  previewPreflightRecovery,
  confirmPreflightRecovery,
  previewRevalidation,
  confirmRevalidation,
  fetchValidationHistory,
  fetchValidationPolicy,
  confirmValidationPolicy
} from '../api';
import { InterAgentConversationView } from './InterAgentConversationView';
import { ExecutionStatusPanel } from './ExecutionStatusPanel';
import { HumanReviewPanel } from './HumanReviewPanel';
import { MilestoneExecutionView } from './MilestoneExecutionView';

interface TaskDetailViewProps {
  taskId: string;
  onBack: () => void;
  onNavigateTask?: (taskId: string) => void;
}

const STEPS = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVIEWING', 'COMPLETED'];

export const TaskDetailView: React.FC<TaskDetailViewProps> = ({ taskId, onBack, onNavigateTask }) => {
  const [task, setTask] = useState<TaskRecord | null>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [interAgentEvents, setInterAgentEvents] = useState<InterAgentEvent[]>([]);
  const [continuations, setContinuations] = useState<any[]>([]);
  const [attempts, setAttempts] = useState<ExecutionAttemptRecord[]>([]);
  const [checkpoints, setCheckpoints] = useState<TaskCheckpointRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'stream' | 'feed' | 'plan' | 'diff' | 'verification' | 'tests' | 'review' | 'raw' | 'evidence' | 'intel' | 'artifacts' | 'attempts' | 'milestones'>('feed');
  const [cancelling, setCancelling] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [showResumeModal, setShowResumeModal] = useState(false);
  const [resumePreview, setResumePreview] = useState<ResumePreviewResult | null>(null);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryPreview, setRecoveryPreview] = useState<PreflightRecoveryPreview | null>(null);
  const [recoveryConfirming, setRecoveryConfirming] = useState(false);

  // Phase 10.11.3: Revalidation & Validation Policy State
  const [validationHistory, setValidationHistory] = useState<ValidationRunRecord[]>([]);
  const [revalidationLoading, setRevalidationLoading] = useState(false);
  const [showRevalidationModal, setShowRevalidationModal] = useState(false);
  const [revalidationPreview, setRevalidationPreview] = useState<any>(null);
  const [revalidating, setRevalidating] = useState(false);

  const [policyLoading, setPolicyLoading] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [policyInfo, setPolicyInfo] = useState<ValidationPolicyInfo | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState<string>('html_document_validation');
  const [customCommand, setCustomCommand] = useState<string>('');
  const [autoRevalidate, setAutoRevalidate] = useState<boolean>(true);
  const [policyConfirming, setPolicyConfirming] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'warning' | 'error' | 'info';
    title: string;
    message: string;
  } | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Initial fetch
    fetchTaskDetail(taskId)
      .then((res) => {
        setTask(res.task);
        if (res.task.events) {
          setEvents(res.task.events);
        }
      })
      .catch((err) => setError(err.message));

    fetchInterAgentEvents(taskId)
      .then((res) => setInterAgentEvents(res.events || []))
      .catch(() => {});

    fetchTaskContinuations(taskId)
      .then((res) => setContinuations(res.continuations || []))
      .catch(() => {});

    fetchTaskAttempts(taskId)
      .then((res) => setAttempts(res.attempts || []))
      .catch(() => {});

    fetchTaskCheckpoints(taskId)
      .then((res) => setCheckpoints(res.checkpoints || []))
      .catch(() => {});

    fetchValidationHistory(taskId)
      .then((res) => setValidationHistory(res.validationRuns || []))
      .catch(() => {});

    // Connect SSE live stream
    const unsubscribe = subscribeToTaskEvents(taskId, {
      onHistory: (historicalEvents) => {
        setEvents(historicalEvents);
      },
      onProgress: (payload) => {
        setEvents((prev) => [
          ...prev,
          {
            id: Date.now(),
            stage: payload.stage,
            message: payload.message,
            timestamp: payload.timestamp || new Date().toISOString()
          }
        ]);
        // Refresh full task record on stage progress
        fetchTaskDetail(taskId).then((r) => setTask(r.task)).catch(() => {});
      },
      onInterAgentEvent: (newEvent) => {
        setInterAgentEvents((prev) => {
          const newId = newEvent.sequenceNumber || newEvent.id;
          if (prev.some((e) => (e.sequenceNumber || e.id) === newId)) {
            return prev;
          }
          const updated = [...prev, newEvent];
          updated.sort((a, b) => (a.sequenceNumber || a.id) - (b.sequenceNumber || b.id));
          return updated;
        });
      },
      onCancelled: () => {
        fetchTaskDetail(taskId).then((r) => setTask(r.task)).catch(() => {});
      },
      onTerminal: (data) => {
        if (data.task) setTask(data.task);
        else fetchTaskDetail(taskId).then((r) => setTask(r.task)).catch(() => {});
      }
    });

    return () => {
      unsubscribe();
    };
  }, [taskId]);

  useEffect(() => {
    if (activeTab === 'stream') {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [events, activeTab]);

  const handleCancel = async () => {
    setCancelling(true);
    setActionFeedback(null);
    try {
      await cancelTask(taskId, 'Cancelled via Web Dashboard UI.');
      const updated = await fetchTaskDetail(taskId);
      setTask(updated.task);
      setActionFeedback({
        type: 'info',
        title: 'Task Cancelled',
        message: 'The orchestration task has been cancelled.'
      });
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Cancellation Failed',
        message: err.message
      });
    } finally {
      setCancelling(false);
    }
  };

  const handlePauseRevisions = async () => {
    setActionLoading(true);
    setActionFeedback(null);
    try {
      await pauseRevisions(taskId, 'Revisions paused by user via Web Dashboard.');
      const updated = await fetchTaskDetail(taskId);
      setTask(updated.task);
      setActionFeedback({
        type: 'success',
        title: 'Revisions Paused',
        message: 'Automated revision loop paused by user. No further revision cycles will be scheduled.'
      });
    } catch (err: any) {
      if (err.statusCode === 409) {
        setActionFeedback({
          type: 'warning',
          title: 'Action Not Applicable',
          message: err.message || 'Cannot pause revisions for a task that is already finished or paused.'
        });
      } else {
        setActionFeedback({
          type: 'error',
          title: 'Pause Revisions Failed',
          message: err.message
        });
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleRequestReview = async () => {
    setActionLoading(true);
    setActionFeedback(null);
    try {
      await requestHumanReview(taskId, 'Human review requested by user via Web Dashboard.');
      const updated = await fetchTaskDetail(taskId);
      setTask(updated.task);
      setActionFeedback({
        type: 'success',
        title: 'Human Review Requested',
        message: 'Task status transitioned to NEEDS_HUMAN_REVIEW. Revisions are paused for human inspection.'
      });
    } catch (err: any) {
      if (err.statusCode === 409) {
        setActionFeedback({
          type: 'warning',
          title: 'Action Not Applicable',
          message: err.message || 'Task is already in a terminal state or awaiting human review.'
        });
      } else {
        setActionFeedback({
          type: 'error',
          title: 'Request Human Review Failed',
          message: err.message
        });
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenResume = async () => {
    setResumeLoading(true);
    setActionFeedback(null);
    try {
      const preview = await previewResume(taskId);
      setResumePreview(preview);
      setShowResumeModal(true);
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Resume Preview Failed',
        message: err.message || 'Task cannot be resumed.'
      });
    } finally {
      setResumeLoading(false);
    }
  };

  const handleConfirmResume = async () => {
    if (!resumePreview || resumeLoading) return;
    setResumeLoading(true);
    setActionFeedback(null);
    try {
      const res = await confirmResume(taskId, resumePreview.confirmationToken, { async: true });
      setShowResumeModal(false);
      setResumePreview(null);
      setActionFeedback({
        type: 'success',
        title: 'Task Resumed Successfully',
        message: `Attempt ${res.attemptNumber} launched with adaptive execution budget.`
      });
      const updated = await fetchTaskDetail(taskId);
      setTask(updated.task);
      fetchTaskAttempts(taskId).then((r) => setAttempts(r.attempts || [])).catch(() => {});
      fetchTaskCheckpoints(taskId).then((r) => setCheckpoints(r.checkpoints || [])).catch(() => {});
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Resume Confirmation Failed',
        message: err.message || 'Failed to confirm task resume.'
      });
    } finally {
      setResumeLoading(false);
    }
  };

  const handleCancelResume = async () => {
    try {
      await cancelResume(taskId);
    } catch {}
    setShowResumeModal(false);
    setResumePreview(null);
  };

  const handleOpenPreflightRecovery = async () => {
    if (!task) return;
    setRecoveryLoading(true);
    setActionFeedback(null);
    try {
      const preview = await previewPreflightRecovery(task.id);
      if (preview.ok && preview.eligible) {
        setRecoveryPreview(preview);
        setShowRecoveryModal(true);
      } else {
        setActionFeedback({
          type: 'warning',
          title: 'Recovery Blocked',
          message: preview.reason || 'Task is not eligible for preflight recovery.'
        });
      }
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Recovery Evaluation Failed',
        message: err.message || 'Failed to evaluate preflight recovery eligibility.'
      });
    } finally {
      setRecoveryLoading(false);
    }
  };

  const handleConfirmPreflightRecovery = async () => {
    if (!task || !recoveryPreview?.token) return;
    setRecoveryConfirming(true);
    setActionFeedback(null);
    try {
      const res = await confirmPreflightRecovery(task.id, recoveryPreview.token);
      if (res.success) {
        setShowRecoveryModal(false);
        setRecoveryPreview(null);
        setActionFeedback({
          type: 'success',
          title: 'Task Recovery Launched',
          message: `Task ${task.id} has been re-queued with verified provider runtimes.`
        });
        const updated = await fetchTaskDetail(task.id);
        if (updated?.task) setTask(updated.task);
      }
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Recovery Failed',
        message: err.message || 'Failed to confirm task recovery.'
      });
    } finally {
      setRecoveryConfirming(false);
    }
  };

  const handleOpenRevalidation = async () => {
    setRevalidationLoading(true);
    setActionFeedback(null);
    try {
      const preview = await previewRevalidation(taskId);
      setRevalidationPreview(preview);
      setShowRevalidationModal(true);
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Revalidation Preview Failed',
        message: err.message || 'Failed to generate revalidation preview.'
      });
    } finally {
      setRevalidationLoading(false);
    }
  };

  const handleConfirmRevalidation = async () => {
    if (!revalidationPreview || revalidating) return;
    setRevalidating(true);
    setActionFeedback(null);
    try {
      const res = await confirmRevalidation(taskId, revalidationPreview.revalidationToken, { dryRun: false });
      setShowRevalidationModal(false);
      setRevalidationPreview(null);
      setActionFeedback({
        type: res.run?.passed ? 'success' : 'warning',
        title: res.run?.passed ? 'Revalidation Completed (Passed)' : 'Revalidation Completed (Issues Found)',
        message: `Validation run completed with status ${res.run?.status || 'COMPLETED'} (${res.assessment?.status || 'Assessed'}).`
      });
      const updated = await fetchTaskDetail(taskId);
      if (updated?.task) setTask(updated.task);
      fetchValidationHistory(taskId).then((r) => setValidationHistory(r.validationRuns || [])).catch(() => {});
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Revalidation Failed',
        message: err.message || 'Failed to execute revalidation.'
      });
    } finally {
      setRevalidating(false);
    }
  };

  const handleOpenPolicyModal = async () => {
    setPolicyLoading(true);
    setActionFeedback(null);
    try {
      const res = await fetchValidationPolicy(taskId);
      setPolicyInfo(res.policy);
      setSelectedStrategy(res.policy.effectiveStrategy || res.policy.strategy || 'html_document_validation');
      setCustomCommand(res.policy.originalCommand || res.policy.command || '');
      setShowPolicyModal(true);
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Failed to Fetch Policy',
        message: err.message || 'Could not load task validation policy.'
      });
    } finally {
      setPolicyLoading(false);
    }
  };

  const handleConfirmPolicy = async () => {
    setPolicyConfirming(true);
    setActionFeedback(null);
    try {
      const res = await confirmValidationPolicy(taskId, {
        strategy: selectedStrategy,
        command: customCommand,
        autoRevalidate
      });
      setShowPolicyModal(false);
      setPolicyInfo(null);
      setActionFeedback({
        type: 'success',
        title: 'Validation Policy Updated',
        message: `Validation policy updated to "${res.policy?.strategy || selectedStrategy}".${autoRevalidate ? ' Auto-revalidation triggered.' : ''}`
      });
      const updated = await fetchTaskDetail(taskId);
      if (updated?.task) setTask(updated.task);
      fetchValidationHistory(taskId).then((r) => setValidationHistory(r.validationRuns || [])).catch(() => {});
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Policy Update Failed',
        message: err.message || 'Failed to update validation policy.'
      });
    } finally {
      setPolicyConfirming(false);
    }
  };

  const isVerificationInconsistent = Boolean(
    task && (
      (task.verificationAssessment && !task.verificationAssessment.isConsistent) ||
      (task.status === 'COMPLETED' && task.testResults && (!task.testResults.passed || task.testResults.status === 'TEST_FAILED' || task.testResults.status === 'TEST_ENVIRONMENT_ERROR'))
    )
  );

  const isPreflightFailure = Boolean(
    task &&
    task.status === 'FAILED' &&
    !task.plan &&
    !task.gitDiff &&
    (
      (task.error as any)?.name === 'CodexPreflightError' ||
      (task.error as any)?.name === 'ProviderPreflightError' ||
      String(task.error?.code || '').startsWith('PROVIDER_') ||
      (task.durationMs && task.durationMs < 10000)
    )
  );

  const isTerminal = task
    ? ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'BLOCKED', 'INTERRUPTED', 'NEEDS_HUMAN_REVIEW'].includes(task.status)
    : false;

  const renderDiff = (diffText: string | null | undefined) => {
    if (!diffText || !diffText.trim()) {
      return (
        <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          No Git diff generated. The implementation worker did not modify any files.
        </div>
      );
    }

    const lines = diffText.split('\n');
    return (
      <div className="diff-container">
        {lines.map((line, idx) => {
          let className = '';
          if (line.startsWith('+') && !line.startsWith('+++')) {
            className = 'diff-line-add';
          } else if (line.startsWith('-') && !line.startsWith('---')) {
            className = 'diff-line-del';
          } else if (line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) {
            className = 'diff-line-meta';
          }
          return (
            <div key={idx} className={className}>
              {line || ' '}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button className="btn btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <div>
            <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              Task <span style={{ fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>{taskId}</span>
              {task && <span className={`badge badge-${task.status.toLowerCase()}`}>{task.status}</span>}
              {task?.revisionCount !== undefined && task.revisionCount > 0 && (
                <span className="badge badge-warning" style={{ fontSize: '0.75rem' }}>
                  Revision {task.revisionCount} / {task.maxRevisions ?? 2}
                </span>
              )}
            </h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              Workspace: <code>{task?.workspace}</code>
              {(task?.projectRoots?.projectRoot || task?.contract?.projectRoot) && (
                <span style={{ marginLeft: '1rem' }}>
                  Project Root: <code style={{ color: 'var(--accent-cyan)' }}>{task?.projectRoots?.projectRoot || task?.contract?.projectRoot}</code>
                </span>
              )}
              {task?.durationMs && (
                <span style={{ marginLeft: '1rem' }}>
                  Duration: <strong>{(task.durationMs / 1000).toFixed(1)}s</strong>
                </span>
              )}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          {!isTerminal && (
            <>
              <button className="btn btn-warning" onClick={handlePauseRevisions} disabled={actionLoading} style={{ fontSize: '0.82rem' }}>
                ⏸ Pause Revisions
              </button>
              <button className="btn btn-secondary" onClick={handleRequestReview} disabled={actionLoading} style={{ fontSize: '0.82rem' }}>
                ✋ Request Human Review
              </button>
              <button className="btn btn-danger" onClick={handleCancel} disabled={cancelling} style={{ fontSize: '0.82rem' }}>
                {cancelling ? 'Cancelling...' : '⏹ Cancel Task'}
              </button>
            </>
          )}
          {(task?.status === 'TIMED_OUT' || task?.resumeEligibility === 'RESUME_AVAILABLE') && (
            <button
              className="btn btn-primary"
              onClick={handleOpenResume}
              disabled={resumeLoading}
              style={{
                fontSize: '0.82rem',
                backgroundColor: '#ea580c',
                borderColor: '#c2410c',
                color: '#fff',
                fontWeight: 700,
                boxShadow: '0 0 10px rgba(234, 88, 12, 0.4)'
              }}
            >
              {resumeLoading ? 'Evaluating...' : '⚡ Resume Task'}
            </button>
          )}
          {isPreflightFailure && (
            <button
              className="btn"
              onClick={handleOpenPreflightRecovery}
              disabled={recoveryLoading}
              style={{
                fontSize: '0.82rem',
                backgroundColor: '#2563eb',
                borderColor: '#1d4ed8',
                color: '#fff',
                fontWeight: 700,
                boxShadow: '0 0 10px rgba(37, 99, 235, 0.4)'
              }}
            >
              {recoveryLoading ? 'Evaluating...' : '🔄 Recover Task'}
            </button>
          )}
          <button className="btn btn-secondary" onClick={() => fetchTaskDetail(taskId).then((r) => setTask(r.task))} style={{ fontSize: '0.82rem' }}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {error && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          {error}
        </div>
      )}

      {/* Action Feedback Banner (Non-blocking) */}
      {actionFeedback && (
        <div
          style={{
            backgroundColor:
              actionFeedback.type === 'success'
                ? 'rgba(16, 185, 129, 0.15)'
                : actionFeedback.type === 'warning'
                ? 'rgba(245, 158, 11, 0.15)'
                : actionFeedback.type === 'info'
                ? 'rgba(56, 189, 248, 0.15)'
                : 'rgba(239, 68, 68, 0.15)',
            border: `1px solid ${
              actionFeedback.type === 'success'
                ? '#10b981'
                : actionFeedback.type === 'warning'
                ? '#f59e0b'
                : actionFeedback.type === 'info'
                ? '#38bdf8'
                : '#ef4444'
            }`,
            color:
              actionFeedback.type === 'success'
                ? '#34d399'
                : actionFeedback.type === 'warning'
                ? '#fbbf24'
                : actionFeedback.type === 'info'
                ? '#38bdf8'
                : '#f87171',
            padding: '0.85rem 1.15rem',
            borderRadius: '8px',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '1.1rem' }}>
              {actionFeedback.type === 'success' ? '✅' : actionFeedback.type === 'warning' ? '⚠️' : actionFeedback.type === 'info' ? 'ℹ️' : '❌'}
            </span>
            <div>
              <strong>{actionFeedback.title}:</strong> {actionFeedback.message}
            </div>
          </div>
          <button
            onClick={() => setActionFeedback(null)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'inherit',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: '1rem',
              padding: '0.2rem 0.5rem'
            }}
            title="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* Preflight Failure Banner (Prompting for Discovery / Configuration / Recovery) */}
      {isPreflightFailure && (
        <div
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid #ef4444',
            borderRadius: '8px',
            padding: '1.25rem',
            marginBottom: '1.5rem',
            boxShadow: '0 4px 12px rgba(239, 68, 68, 0.15)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '280px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem' }}>
                <span style={{ fontSize: '1.25rem' }}>⚠️</span>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#f87171', fontWeight: 700 }}>
                  Provider Preflight Check Failed Before Implementation
                </h3>
              </div>
              <p style={{ margin: '0 0 0.6rem 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                This task failed during initial environment preflight before the implementation worker executed. No workspace files were modified.
              </p>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1', backgroundColor: 'rgba(0, 0, 0, 0.3)', padding: '0.6rem 0.8rem', borderRadius: '4px', fontFamily: 'monospace', marginBottom: '0.75rem' }}>
                <div><strong>Error Code:</strong> {task?.error?.code || 'PREFLIGHT_FAILURE'}</div>
                <div><strong>Message:</strong> {task?.error?.message || 'Provider CLI executable could not be resolved or failed preflight validation.'}</div>
              </div>
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                💡 <em>Resolution:</em> Verify that the provider CLI is installed or configure the path in <strong>Settings → Provider Runtime Settings</strong>, then click <strong>Recover Task</strong> below to re-queue execution.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <button
                className="btn btn-primary"
                onClick={handleOpenPreflightRecovery}
                disabled={recoveryLoading}
                style={{
                  backgroundColor: '#2563eb',
                  borderColor: '#1d4ed8',
                  color: '#fff',
                  fontWeight: 700,
                  whiteSpace: 'nowrap'
                }}
              >
                {recoveryLoading ? 'Evaluating...' : '🔄 Recover Task'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Worker Timeout & Resumable Execution Banner */}
      {task?.status === 'TIMED_OUT' && (
        <div
          style={{
            backgroundColor: 'rgba(234, 88, 12, 0.1)',
            border: '1px solid #ea580c',
            borderRadius: '8px',
            padding: '1.25rem',
            marginBottom: '1.5rem',
            boxShadow: '0 4px 12px rgba(234, 88, 12, 0.15)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '280px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '1.25rem' }}>⏱</span>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#fb923c', fontWeight: 700 }}>
                  Worker Execution Timed Out
                </h3>
                <span className="badge" style={{ backgroundColor: '#431407', color: '#fb923c', border: '1px solid #c2410c', fontSize: '0.75rem' }}>
                  {task.error?.terminationTrigger || 'TIMED_OUT'}
                </span>
                <span className="badge" style={{
                  backgroundColor: task.resumeEligibility === 'RESUME_AVAILABLE' ? 'rgba(52, 211, 153, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                  color: task.resumeEligibility === 'RESUME_AVAILABLE' ? '#34d399' : '#f87171',
                  border: `1px solid ${task.resumeEligibility === 'RESUME_AVAILABLE' ? '#059669' : '#dc2626'}`,
                  fontSize: '0.75rem'
                }}>
                  {task.resumeEligibility === 'RESUME_AVAILABLE' ? 'RESUME AVAILABLE' : 'RESUME BLOCKED'}
                </span>
                <span className="badge" style={{ backgroundColor: '#1e293b', color: '#38bdf8', border: '1px solid #0284c7', fontSize: '0.75rem' }}>
                  {task.recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN' ? 'RETRY FROM VALIDATED PLAN' : (task.recommendedStrategy || 'RESUME FROM CHECKPOINT')}
                </span>
              </div>
              <p style={{ margin: '0 0 0.6rem 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                {task.error?.message || 'Worker exceeded the allotted execution threshold.'}
              </p>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1', backgroundColor: 'rgba(0, 0, 0, 0.35)', padding: '0.6rem 0.8rem', borderRadius: '4px', fontFamily: 'monospace', marginBottom: '0.75rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.4rem' }}>
                <div><strong>Elapsed Time:</strong> {task.durationMs ? `${(task.durationMs / 1000).toFixed(1)}s` : '—'}</div>
                <div><strong>Configured Deadline:</strong> {task.error?.configuredHardDeadlineMs ? `${Math.round(task.error.configuredHardDeadlineMs / 1000)}s` : '180s'}</div>
                <div><strong>Checkpoint:</strong> {task.latestCheckpointId || 'CHK-PRESERVED'}</div>
                <div><strong>Preserved Files:</strong> {task.error?.hasPreservedFiles ? 'Deliverables preserved' : '0 files (Clean contract intact)'}</div>
              </div>
              {task.resumeEligibilityReasons && task.resumeEligibilityReasons.length > 0 && (
                <div style={{ fontSize: '0.82rem', color: task.resumeEligibility === 'RESUME_AVAILABLE' ? '#34d399' : '#f87171', marginBottom: '0.5rem' }}>
                  💡 <em>Eligibility Diagnostics:</em> {task.resumeEligibilityReasons.join('; ')}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <button
                className="btn btn-primary"
                onClick={handleOpenResume}
                disabled={resumeLoading || task.resumeEligibility !== 'RESUME_AVAILABLE'}
                style={{
                  backgroundColor: task.resumeEligibility === 'RESUME_AVAILABLE' ? '#ea580c' : '#475569',
                  borderColor: task.resumeEligibility === 'RESUME_AVAILABLE' ? '#c2410c' : '#334155',
                  color: '#fff',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  cursor: task.resumeEligibility === 'RESUME_AVAILABLE' ? 'pointer' : 'not-allowed'
                }}
              >
                {resumeLoading ? 'Evaluating...' : (task.recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN' ? '⚡ Retry from Validated Plan' : '⚡ Resume Task')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Verification Inconsistency Banner (Phase 10.11.3) */}
      {isVerificationInconsistent && (
        <div
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid #f59e0b',
            borderRadius: '8px',
            padding: '1.25rem',
            marginBottom: '1.5rem',
            boxShadow: '0 4px 12px rgba(245, 158, 11, 0.15)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '280px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '1.25rem' }}>⚠️</span>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#fbbf24', fontWeight: 700 }}>
                  Verification Evidence Inconsistency Detected
                </h3>
                <span className="badge" style={{ backgroundColor: '#78350f', color: '#fde68a', border: '1px solid #d97706', fontSize: '0.75rem' }}>
                  {task?.verificationAssessment?.status || 'CURRENT_VERIFICATION_INCONSISTENT'}
                </span>
                <span className="badge" style={{ backgroundColor: 'rgba(239, 68, 68, 0.2)', color: '#f87171', border: '1px solid #ef4444', fontSize: '0.75rem' }}>
                  {task?.verificationAssessment?.gateStatus || 'VALIDATION_ENVIRONMENT_ERROR'}
                </span>
              </div>
              <p style={{ margin: '0 0 0.6rem 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                This task was historically marked completed, but technical verification evidence contradicts this status.
                {task?.verificationAssessment?.failureReason ? ` Reason: ${task.verificationAssessment.failureReason}` : ' Mandatory automated test suite failed or encountered environment issues.'}
              </p>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1', backgroundColor: 'rgba(0, 0, 0, 0.35)', padding: '0.6rem 0.8rem', borderRadius: '4px', fontFamily: 'monospace', marginBottom: '0.75rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.4rem' }}>
                <div><strong>Historical Status:</strong> {task?.status}</div>
                <div><strong>Technically Verified:</strong> {task?.verificationAssessment?.isTechnicallyVerified ? 'YES' : 'NO'}</div>
                <div><strong>Configured Test:</strong> <code>{task?.testCmd || 'npm test'}</code></div>
                <div><strong>Action Required:</strong> {task?.verificationAssessment?.actionRequired || 'REVALIDATION_REQUIRED'}</div>
              </div>
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                💡 <em>Resolution:</em> Revalidate the deliverable using read-only checks, or adjust the validation policy to match the static website contract.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <button
                className="btn btn-primary"
                onClick={handleOpenRevalidation}
                disabled={revalidationLoading}
                style={{
                  backgroundColor: '#f59e0b',
                  borderColor: '#d97706',
                  color: '#000',
                  fontWeight: 700,
                  whiteSpace: 'nowrap'
                }}
              >
                {revalidationLoading ? 'Evaluating...' : '⚡ Revalidate Task'}
              </button>
              <button
                className="btn btn-secondary"
                onClick={handleOpenPolicyModal}
                disabled={policyLoading}
                style={{
                  fontSize: '0.82rem',
                  whiteSpace: 'nowrap'
                }}
              >
                {policyLoading ? 'Loading...' : '📋 Review Validation Policy'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stepper Progress Bar */}
      <div className="stepper-container">
        {STEPS.map((step, idx) => {
          let statusClass = '';
          if (task) {
            const hasStartedImplementing =
              task.status === 'IMPLEMENTING' ||
              Boolean(task.gitDiff) ||
              ['VERIFYING', 'TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status) ||
              events.some((e: any) => e.stage === 'IMPLEMENTING' || e.stage === 'IMPLEMENTATION_STARTED');

            const hasStartedVerifying =
              task.status === 'VERIFYING' ||
              Boolean(task.analystVerification) ||
              ['TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status) ||
              events.some((e: any) => e.stage === 'VERIFYING' || e.stage === 'ANALYST_VERIFICATION');

            if (step === 'QUEUED') {
              statusClass = task.status === 'QUEUED' ? 'active' : 'completed';
            } else if (step === 'PLANNING') {
              if (task.status === 'PLANNING') {
                statusClass = 'active';
              } else if (task.status === 'FAILED' && !task.plan && !hasStartedImplementing) {
                statusClass = 'failed';
              } else if (Boolean(task.plan) || hasStartedImplementing) {
                statusClass = 'completed';
              }
            } else if (step === 'IMPLEMENTING') {
              if (task.status === 'IMPLEMENTING') {
                statusClass = 'active';
              } else if (task.status === 'TIMED_OUT' && !task.review && !task.testResults) {
                statusClass = 'failed';
              } else if (task.status === 'FAILED' && hasStartedImplementing && !task.analystVerification && !task.testResults) {
                statusClass = 'failed';
              } else if (hasStartedVerifying || Boolean(task.gitDiff) || Boolean(task.analystVerification) || Boolean(task.testResults) || Boolean(task.review)) {
                statusClass = 'completed';
              }
            } else if (step === 'VERIFYING') {
              if (task.status === 'VERIFYING') {
                statusClass = 'active';
              } else if (task.analystVerification) {
                statusClass = task.analystVerification.aligned ? 'completed' : (task.status === 'FAILED' ? 'failed' : 'completed');
              } else if (['TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status)) {
                statusClass = 'completed';
              }
            } else if (step === 'TESTING') {
              if (task.status === 'TESTING') {
                statusClass = 'active';
              } else if (task.testResults && (!task.testResults.passed || task.testResults.status === 'TEST_FAILED' || task.testResults.status === 'TEST_ENVIRONMENT_ERROR')) {
                statusClass = 'failed';
              } else if (task.testResults || ['REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status)) {
                statusClass = 'completed';
              }
            } else if (step === 'REVIEWING') {
              if (task.status === 'REVIEWING' || task.status === 'NEEDS_HUMAN_REVIEW') {
                statusClass = 'active';
              } else if (task.status === 'FAILED' && task.review && !task.review.isApproved) {
                statusClass = 'failed';
              } else if (task.review && task.status === 'COMPLETED') {
                statusClass = 'completed';
              }
            } else if (step === 'COMPLETED') {
              if (task.status === 'COMPLETED') {
                statusClass = 'completed';
              }
            }
          }

          const isLineActive = statusClass === 'completed';

          return (
            <React.Fragment key={step}>
              <div className={`step-item ${statusClass}`}>
                <div className="step-bubble">
                  {statusClass === 'completed' ? '✓' : statusClass === 'failed' ? '✗' : idx + 1}
                </div>
                <span className="step-label">{step}</span>
              </div>
              {idx < STEPS.length - 1 && (
                <div className={`stepper-line ${isLineActive ? 'active' : ''}`} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Task Prompt Summary */}
      <div className="card" style={{ marginBottom: '1.5rem', padding: '1.25rem' }}>
        <div className="card-title">Task Prompt & Objectives</div>
        <div style={{ fontSize: '1rem', color: '#fff', whiteSpace: 'pre-wrap' }}>
          {task?.prompt}
        </div>
      </div>

      {/* Persistent Execution Status Panel */}
      <ExecutionStatusPanel
        taskId={taskId}
        task={task}
        events={events}
        continuations={continuations}
        onRefresh={() => {
          fetchTaskDetail(taskId).then((res) => setTask(res.task)).catch(() => {});
          fetchTaskContinuations(taskId).then((res) => setContinuations(res.continuations || [])).catch(() => {});
          fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {});
        }}
        onNavigateTask={onNavigateTask}
        onCancelTask={handleCancel}
      />

      {/* Persistent Human Review Panel */}
      <HumanReviewPanel
        taskId={taskId}
        task={task}
        onRefresh={() => {
          fetchTaskDetail(taskId).then((res) => setTask(res.task)).catch(() => {});
          fetchTaskContinuations(taskId).then((res) => setContinuations(res.continuations || [])).catch(() => {});
          fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {});
        }}
        onTaskUpdated={(updated) => setTask(updated)}
        onNavigateTask={onNavigateTask}
        onOpenFeedWithPrompt={() => {
          setActiveTab('feed');
        }}
      />

      {/* Detail Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
        <button
          className={`btn ${activeTab === 'feed' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setActiveTab('feed');
            fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {});
          }}
          style={{
            fontWeight: 700,
            boxShadow: activeTab === 'feed' ? '0 0 10px rgba(59, 130, 246, 0.4)' : undefined,
            border: activeTab === 'feed' ? '1px solid var(--accent-blue)' : undefined
          }}
        >
          💬 Agent Chat (Collaboration Room) {interAgentEvents.length > 0 ? `(${interAgentEvents.length})` : ''}
        </button>
        <button
          className={`btn ${activeTab === 'stream' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('stream')}
        >
          Live Stream & Logs ({events.length})
        </button>
        <button
          className={`btn ${activeTab === 'plan' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('plan')}
        >
          Task Plan {task?.plan ? '✓' : ''}
        </button>
        <button
          className={`btn ${activeTab === 'diff' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('diff')}
        >
          Git Diff {task?.gitDiff ? `(${task.gitDiff.length} B)` : ''}
        </button>
        <button
          className={`btn ${activeTab === 'verification' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('verification')}
        >
          Analyst Gate {task?.analystVerification ? (task.analystVerification.aligned ? '✓ ALIGNED' : '✗ MISMATCH') : ''}
        </button>
        <button
          className={`btn ${activeTab === 'tests' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('tests')}
        >
          Test Evidence {task?.testResults ? (task.testResults.passed ? '✓' : '✗') : ''}
        </button>
        <button
          className={`btn ${activeTab === 'review' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('review')}
        >
          QA Review {task?.review ? (task.review.isApproved ? '✓ APPROVED' : '✗ REJECTED') : ''}
        </button>
        <button
          className={`btn ${activeTab === 'evidence' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('evidence')}
        >
          Evidence Manifest {task?.evidenceManifest ? `(${task.evidenceManifest.summary?.verifiedCount}/${task.evidenceManifest.summary?.totalRequirements})` : ''}
        </button>
        <button
          className={`btn ${activeTab === 'intel' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('intel')}
        >
          Project Overview {task?.projectIntelligence ? `(${task.projectIntelligence.profileName})` : ''}
        </button>
        <button
          className={`btn ${activeTab === 'artifacts' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('artifacts')}
        >
          Artifacts & Deliverables {task?.artifactManifest ? `(${task.artifactManifest.summary?.totalArtifacts})` : ''}
        </button>
        <button
          className={`btn ${activeTab === 'attempts' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setActiveTab('attempts');
            fetchTaskAttempts(taskId).then((res) => setAttempts(res.attempts || [])).catch(() => {});
            fetchTaskCheckpoints(taskId).then((res) => setCheckpoints(res.checkpoints || [])).catch(() => {});
          }}
          style={{
            fontWeight: attempts.length > 1 ? 700 : undefined,
            borderColor: attempts.length > 1 ? '#ea580c' : undefined
          }}
        >
          Attempts & Checkpoints ({attempts.length || 1})
        </button>
        <button
          className={`btn ${activeTab === 'milestones' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('milestones')}
          style={{
            fontWeight: 700,
            boxShadow: activeTab === 'milestones' ? '0 0 10px rgba(99, 102, 241, 0.4)' : undefined,
            borderColor: activeTab === 'milestones' ? '#6366f1' : undefined
          }}
        >
          🎯 Milestones & Auto-Recovery
        </button>
        <button
          className={`btn ${activeTab === 'raw' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('raw')}
        >
          Raw JSON & Audit
        </button>
      </div>

      {/* Tab Panels */}
      {activeTab === 'milestones' && (
        <MilestoneExecutionView
          taskId={taskId}
          onRefresh={() => {
            fetchTaskDetail(taskId).then((res) => setTask(res.task)).catch(() => {});
          }}
        />
      )}

      {activeTab === 'stream' && (
        <div className="card">
          <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Real-Time Execution Event Stream</span>
            {!isTerminal && <span style={{ color: 'var(--accent-cyan)' }}>● Streaming Live</span>}
          </div>
          <div className="event-stream">
            {events.map((ev, i) => (
              <div key={i} className="event-entry">
                <span className="event-time">
                  {ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString() : '—'}
                </span>
                <span className="event-stage">{ev.stage}</span>
                <span className="event-msg">{ev.message}</span>
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>
      )}

      {activeTab === 'feed' && (
        <InterAgentConversationView
          taskId={taskId}
          task={task}
          events={interAgentEvents}
          isLive={!isTerminal}
          currentStage={task?.status}
          onRefresh={() => {
            fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {});
            fetchTaskDetail(taskId).then((res) => setTask(res.task)).catch(() => {});
          }}
          onTaskUpdated={(updated) => setTask(updated)}
        />
      )}

      {activeTab === 'plan' && (
        <div className="card">
          <div className="card-title">Analyst Task Plan (Codex)</div>
          {task?.plan ? (
            <div>
              <div style={{ marginBottom: '1rem', display: 'flex', gap: '2rem', flexWrap: 'wrap' }}>
                {(task?.projectRoots?.projectRoot || task?.contract?.projectRoot) && (
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Project Root:</span>{' '}
                    <code style={{ fontSize: '0.95rem', color: 'var(--accent-cyan)' }}>
                      {task.projectRoots?.projectRoot || task.contract?.projectRoot}
                    </code>
                  </div>
                )}
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Target Implementation File:</span>{' '}
                  <code style={{ fontSize: '0.95rem', color: 'var(--accent-cyan)' }}>{task.plan.targetFile}</code>
                </div>
              </div>
              <div style={{ marginBottom: '1.25rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>Summary:</span>
                <p style={{ marginTop: '0.35rem', color: '#fff' }}>{task.plan.description}</p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                  Defined Acceptance Criteria:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {task.plan.acceptanceCriteria.map((c, i) => (
                    <div
                      key={i}
                      style={{
                        padding: '0.6rem 0.85rem',
                        backgroundColor: 'var(--bg-secondary)',
                        borderRadius: '6px',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem'
                      }}
                    >
                      <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>#{i + 1}</span>
                      <span>{c}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              Planning phase has not completed yet.
            </div>
          )}
        </div>
      )}

      {activeTab === 'diff' && (
        <div className="card">
          <div className="card-title">Implementation Changes (Antigravity CLI)</div>
          {renderDiff(task?.gitDiff)}
        </div>
      )}

      {activeTab === 'verification' && (
        <div className="card">
          <div className="card-title">Analyst Verification Gate (OpenAI Codex Analyst)</div>
          {task?.analystVerification ? (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Analyst Verdict:</span>{' '}
                  <strong style={{ fontSize: '1.1rem', color: task.analystVerification.aligned ? '#34d399' : '#f87171' }}>
                    {task.analystVerification.verdict}
                  </strong>
                </div>
                <div>
                  <span className={`badge ${task.analystVerification.aligned ? 'badge-completed' : 'badge-failed'}`}>
                    {task.analystVerification.aligned ? 'ALIGNED WITH CONTRACT' : 'MISMATCH DETECTED'}
                  </span>
                </div>
                {typeof task.analystVerification.decisionExplanation?.confidenceScore === 'number' && (
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Confidence:</span>{' '}
                    <strong style={{ color: 'var(--accent-cyan)' }}>
                      {(task.analystVerification.decisionExplanation.confidenceScore * 100).toFixed(0)}%
                    </strong>
                  </div>
                )}
              </div>

              <div style={{ marginBottom: '1.25rem', backgroundColor: 'var(--bg-secondary)', padding: '1rem', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', fontWeight: 700 }}>
                  Decision Rationale:
                </span>
                <p style={{ marginTop: '0.4rem', color: '#fff', fontSize: '0.92rem', lineHeight: 1.5 }}>
                  {task.analystVerification.decisionExplanation?.rationale || task.analystVerification.decisionExplanation?.summary}
                </p>
                {task.analystVerification.decisionExplanation?.evidence && task.analystVerification.decisionExplanation.evidence.length > 0 && (
                  <div style={{ marginTop: '0.75rem' }}>
                    <span style={{ color: 'var(--accent-cyan)', fontSize: '0.8rem', fontWeight: 600 }}>Evidence Points:</span>
                    <ul style={{ margin: '0.35rem 0 0 1.25rem', padding: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                      {task.analystVerification.decisionExplanation.evidence.map((evItem, idx) => (
                        <li key={idx} style={{ marginBottom: '0.2rem' }}>{evItem}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {task.analystVerification.criteriaEvaluations && task.analystVerification.criteriaEvaluations.length > 0 && (
                <div>
                  <span style={{ color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                    Acceptance Criteria Verification:
                  </span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    {task.analystVerification.criteriaEvaluations.map((item, i) => (
                      <div
                        key={i}
                        style={{
                          padding: '0.8rem',
                          backgroundColor: 'var(--bg-secondary)',
                          borderRadius: '6px',
                          border: '1px solid var(--border-subtle)'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.3rem' }}>
                          <strong>{item.criterion}</strong>
                          <span className={`badge ${item.satisfied ? 'badge-completed' : 'badge-failed'}`}>
                            {item.satisfied ? 'SATISFIED' : 'UNMET'}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                          {item.evidence}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              Analyst Verification Gate has not run for this task yet.
            </div>
          )}
        </div>
      )}

      {activeTab === 'tests' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Card 1: Verification Assessment & Completion Gate */}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div className="card-title" style={{ margin: 0 }}>Verification Assessment & Completion Gate</div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  onClick={handleOpenRevalidation}
                  disabled={revalidationLoading}
                  style={{
                    fontSize: '0.82rem',
                    backgroundColor: '#f59e0b',
                    borderColor: '#d97706',
                    color: '#000',
                    fontWeight: 700
                  }}
                >
                  {revalidationLoading ? 'Evaluating...' : '⚡ Revalidate Task'}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={handleOpenPolicyModal}
                  disabled={policyLoading}
                  style={{ fontSize: '0.82rem' }}
                >
                  {policyLoading ? 'Loading...' : '📋 Configure Policy'}
                </button>
              </div>
            </div>

            {task?.verificationAssessment ? (
              <div>
                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                  <div style={{ padding: '0.75rem 1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Assessment Status</div>
                    <div style={{
                      fontSize: '1rem',
                      fontWeight: 700,
                      color: task.verificationAssessment.isConsistent ? '#34d399' : '#f59e0b'
                    }}>
                      {task.verificationAssessment.status || 'CURRENTLY_VERIFIED'}
                    </div>
                  </div>
                  <div style={{ padding: '0.75rem 1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Gate Status</div>
                    <div style={{
                      fontSize: '1rem',
                      fontWeight: 700,
                      color: task.verificationAssessment.gateStatus === 'PASSED' ? '#34d399' :
                             task.verificationAssessment.gateStatus === 'VALIDATION_ENVIRONMENT_ERROR' ? '#f59e0b' : '#f87171'
                    }}>
                      {task.verificationAssessment.gateStatus}
                    </div>
                  </div>
                  <div style={{ padding: '0.75rem 1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Technically Verified</div>
                    <div style={{
                      fontSize: '1rem',
                      fontWeight: 700,
                      color: task.verificationAssessment.isTechnicallyVerified ? '#34d399' : '#f87171'
                    }}>
                      {task.verificationAssessment.isTechnicallyVerified ? 'YES' : 'NO'}
                    </div>
                  </div>
                  <div style={{ padding: '0.75rem 1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Consistency</div>
                    <div style={{
                      fontSize: '1rem',
                      fontWeight: 700,
                      color: task.verificationAssessment.isConsistent ? '#34d399' : '#f59e0b'
                    }}>
                      {task.verificationAssessment.isConsistent ? 'CONSISTENT' : 'INCONSISTENT'}
                    </div>
                  </div>
                </div>

                {task.verificationAssessment.failureReason && (
                  <div style={{
                    padding: '0.75rem 1rem',
                    backgroundColor: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: '6px',
                    color: '#fbbf24',
                    fontSize: '0.85rem'
                  }}>
                    <strong>Assessment Rationale:</strong> {task.verificationAssessment.failureReason}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>
                No persistent verification assessment recorded yet. Click Revalidate Task to perform verification against deliverables.
              </div>
            )}
          </div>

          {/* Card 2: Active Validation Policy */}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <div className="card-title" style={{ margin: 0 }}>Validation Policy</div>
              <button
                className="btn btn-secondary"
                onClick={handleOpenPolicyModal}
                disabled={policyLoading}
                style={{ fontSize: '0.78rem' }}
              >
                Change Policy
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.85rem', fontSize: '0.85rem' }}>
              <div>
                <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase' }}>Strategy</span>
                <strong style={{ color: '#fff' }}>{task?.validationPolicy?.strategy || 'legacy_test_cmd'}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase' }}>Configured Command</span>
                <code>{task?.validationPolicy?.command || task?.testCmd || 'None'}</code>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase' }}>Provenance</span>
                <span className="badge" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--accent-cyan)' }}>
                  {task?.validationPolicy?.provenance || 'UNKNOWN_PROVENANCE'}
                </span>
              </div>
            </div>
          </div>

          {/* Card 3: Latest Test Suite Output */}
          <div className="card">
            <div className="card-title">Latest Automated Test Run</div>
            {task?.testResults ? (
              <div>
                <div style={{ display: 'flex', gap: '2rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Command:</span>{' '}
                    <code>{task.testResults.command}</code>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Result:</span>{' '}
                    <span className={`badge ${task.testResults.passed ? 'badge-completed' : 'badge-failed'}`}>
                      {task.testResults.passed
                        ? 'PASSED (Exit 0)'
                        : `${(task.testResults as any).status || 'FAILED'} (Exit ${task.testResults.exitCode ?? 'N/A'})`}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Duration:</span>{' '}
                    {task.testResults.durationMs ? `${(task.testResults.durationMs / 1000).toFixed(1)}s` : '—'}
                  </div>
                </div>

                <pre
                  style={{
                    backgroundColor: '#050811',
                    padding: '1rem',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    color: '#e2e8f0',
                    fontSize: '0.85rem',
                    maxHeight: '350px',
                    overflowY: 'auto'
                  }}
                >
                  {task.testResults.output || 'No test output captured.'}
                </pre>
              </div>
            ) : (
              <div style={{ color: 'var(--text-muted)', padding: '1.5rem', textAlign: 'center' }}>
                {task?.testCmd ? 'Automated test suite has not run yet.' : 'No automated test command configured for this task.'}
              </div>
            )}
          </div>

          {/* Card 4: Historical Validation Runs */}
          {validationHistory.length > 0 && (
            <div className="card">
              <div className="card-title">Validation Runs Audit Log ({validationHistory.length})</div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '0.5rem' }}>Run ID</th>
                      <th style={{ padding: '0.5rem' }}>Time</th>
                      <th style={{ padding: '0.5rem' }}>Strategy</th>
                      <th style={{ padding: '0.5rem' }}>Command</th>
                      <th style={{ padding: '0.5rem' }}>Classification</th>
                      <th style={{ padding: '0.5rem' }}>Exit Code</th>
                      <th style={{ padding: '0.5rem' }}>Duration</th>
                      <th style={{ padding: '0.5rem' }}>Triggered By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validationHistory.map((run) => (
                      <tr key={run.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '0.5rem', fontFamily: 'monospace' }}>{run.id}</td>
                        <td style={{ padding: '0.5rem', color: 'var(--text-secondary)' }}>
                          {run.executedAt ? new Date(run.executedAt).toLocaleTimeString() : '—'}
                        </td>
                        <td style={{ padding: '0.5rem', color: '#fff' }}>{run.strategy}</td>
                        <td style={{ padding: '0.5rem', fontFamily: 'monospace', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {run.command || '—'}
                        </td>
                        <td style={{ padding: '0.5rem' }}>
                          <span className={`badge ${
                            run.classification === 'PASSED' ? 'badge-completed' :
                            run.classification === 'TEST_ENVIRONMENT_ERROR' ? 'badge-warning' : 'badge-failed'
                          }`}>
                            {run.classification || (run.passed ? 'PASSED' : 'FAILED')}
                          </span>
                        </td>
                        <td style={{ padding: '0.5rem', fontFamily: 'monospace' }}>{run.exitCode ?? '0'}</td>
                        <td style={{ padding: '0.5rem' }}>{run.durationMs ? `${(run.durationMs / 1000).toFixed(2)}s` : '—'}</td>
                        <td style={{ padding: '0.5rem', color: 'var(--accent-cyan)' }}>{run.triggeredBy || 'orchestrator'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'review' && (
        <div className="card">
          <div className="card-title">Independent QA Evaluation (Codex Reviewer)</div>
          {task?.review ? (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem', marginBottom: '1.25rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Review Verdict:</span>{' '}
                  <strong style={{ fontSize: '1.1rem', color: task.review.isApproved ? '#34d399' : '#f87171' }}>
                    {task.review.qaVerdict}
                  </strong>
                </div>
                <div>
                  <span className={`badge ${task.review.isApproved ? 'badge-completed' : 'badge-failed'}`}>
                    {task.review.isApproved ? 'APPROVED FOR LOCAL COMMIT' : 'REJECTED — DEFECTS DETECTED'}
                  </span>
                </div>
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <span style={{ color: 'var(--text-muted)', display: 'block', marginBottom: '0.5rem' }}>
                  Criteria Evaluation Breakdown:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {task.review.criteriaEvaluations?.map((item, i) => (
                    <div
                      key={i}
                      style={{
                        padding: '0.85rem',
                        backgroundColor: 'var(--bg-secondary)',
                        borderRadius: '6px',
                        border: '1px solid var(--border-subtle)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                        <strong>{item.criterion}</strong>
                        <span className={`badge ${item.satisfied ? 'badge-completed' : 'badge-failed'}`}>
                          {item.satisfied ? 'SATISFIED' : 'UNSATISFIED'}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                        Evidence: {item.evidence}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="safety-banner" style={{ marginTop: '1.5rem' }}>
                <span>ℹ️</span>
                <span>
                  <strong>Governance Policy:</strong> QA Review approval signals technical satisfaction of the acceptance criteria. It does not perform Git push, branch merge, or deployment. Human action is required for release.
                </span>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              QA Review has not completed yet.
            </div>
          )}
        </div>
      )}

      {activeTab === 'raw' && (
        <div className="card">
          <div className="card-title">Persisted SQLite Record & Audit Log</div>
          {task?.logPath && (
            <div style={{ marginBottom: '1rem', fontSize: '0.85rem' }}>
              Audit Log File: <code>{task.logPath}</code>
            </div>
          )}
          <pre
            style={{
              backgroundColor: '#050811',
              padding: '1rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              color: '#38bdf8',
              fontSize: '0.82rem',
              maxHeight: '450px',
              overflowY: 'auto'
            }}
          >
            {JSON.stringify(task, null, 2)}
          </pre>
        </div>
      )}

      {activeTab === 'evidence' && (
        <div className="card">
          <div className="card-title">Evidence-Aware Validation Manifest & Requirement Coverage (Phase 10.4.3)</div>
          {task?.evidenceManifest ? (
            <div>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
                <div style={{ padding: '0.75rem 1.25rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Failure Classification</div>
                  <div style={{
                    fontSize: '1.1rem',
                    fontWeight: 700,
                    color: task.evidenceManifest.summary.overallCategory === 'SUCCESS' ? '#34d399' :
                           task.evidenceManifest.summary.overallCategory === 'IMPLEMENTATION_DEFECT' ? '#f87171' :
                           task.evidenceManifest.summary.overallCategory === 'VALIDATION_INFRASTRUCTURE_ISSUE' ? '#fbbf24' : '#60a5fa'
                  }}>
                    {task.evidenceManifest.summary.overallCategory}
                  </div>
                </div>
                <div style={{ padding: '0.75rem 1.25rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Coverage Breakdown</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff' }}>
                    {task.evidenceManifest.summary.verifiedCount} Verified / {task.evidenceManifest.summary.totalRequirements} Total
                  </div>
                </div>
                <div style={{ padding: '0.75rem 1.25rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Approval Eligibility</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700, color: task.evidenceManifest.summary.canApproveTechnically ? '#34d399' : '#f87171' }}>
                    {task.evidenceManifest.summary.canApproveTechnically ? 'Eligible for Technical Approval' : 'Action Required'}
                  </div>
                </div>
              </div>

              {task.evidenceManifest.summary.remediationSummary && (
                <div style={{
                  padding: '1rem',
                  backgroundColor: 'rgba(251, 191, 36, 0.1)',
                  borderRadius: '6px',
                  border: '1px solid rgba(251, 191, 36, 0.4)',
                  marginBottom: '1.5rem',
                  color: '#fbbf24'
                }}>
                  <strong>Suggested Remediation:</strong> {task.evidenceManifest.summary.remediationSummary}
                </div>
              )}

              <div style={{ marginBottom: '1.5rem' }}>
                <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem', color: '#fff' }}>
                  Acceptance Criteria Verification Matrix
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: '0.5rem' }}>ID</th>
                        <th style={{ padding: '0.5rem' }}>Criterion Description</th>
                        <th style={{ padding: '0.5rem' }}>Status</th>
                        <th style={{ padding: '0.5rem' }}>Validation Method</th>
                        <th style={{ padding: '0.5rem' }}>Observed Result / Evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {task.evidenceManifest.requirements.map((req, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '0.6rem 0.5rem', fontWeight: 700, color: 'var(--accent-cyan)' }}>{req.requirementId}</td>
                          <td style={{ padding: '0.6rem 0.5rem', color: '#fff' }}>{req.description}</td>
                          <td style={{ padding: '0.6rem 0.5rem' }}>
                            <span className={`badge ${
                              req.coverageStatus === 'VERIFIED' ? 'badge-completed' :
                              req.coverageStatus === 'PARTIALLY_VERIFIED' ? 'badge-warning' :
                              req.coverageStatus === 'BLOCKED' ? 'badge-failed' : 'badge-neutral'
                            }`}>
                              {req.coverageStatus}
                            </span>
                          </td>
                          <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>{req.validationMethod}</td>
                          <td style={{ padding: '0.6rem 0.5rem', color: '#cbd5e1' }}>
                            {req.observedResult || 'No evidence recorded yet.'}
                            {req.confidenceLimitations && (
                              <div style={{ fontSize: '0.75rem', color: '#f87171', marginTop: '0.2rem' }}>
                                Limitation: {req.confidenceLimitations}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              Evidence Manifest has not been generated for this task yet.
            </div>
          )}
        </div>
      )}

      {activeTab === 'intel' && (
        <div className="card">
          <div className="card-title">Project Intelligence & Host Compatibility (Phase 10.6)</div>
          {task?.projectIntelligence ? (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                <div style={{ padding: '1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Project Profile</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff' }}>{task.projectIntelligence.profileName}</div>
                  <code style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>{task.projectIntelligence.profileId}</code>
                </div>
                <div style={{ padding: '1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Target Platform</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff', textTransform: 'uppercase' }}>{task.projectIntelligence.platform}</div>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Packaging: {task.projectIntelligence.packagingFormat}</span>
                </div>
                <div style={{ padding: '1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Primary Language & Framework</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff' }}>{task.projectIntelligence.primaryLanguage}</div>
                  <span style={{ fontSize: '0.85rem', color: 'var(--accent-blue)' }}>Framework: {task.projectIntelligence.framework}</span>
                </div>
                <div style={{ padding: '1rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Host Toolchain Compatibility</div>
                  <div style={{
                    fontSize: '1.1rem',
                    fontWeight: 700,
                    color: task.projectIntelligence.toolchainStatus.isCompatible ? '#34d399' : '#f87171'
                  }}>
                    {task.projectIntelligence.toolchainStatus.isCompatible ? 'COMPATIBLE' : 'TOOLCHAIN MISSING'}
                  </div>
                  {task.projectIntelligence.toolchainStatus.missingToolchains.length > 0 && (
                    <span style={{ fontSize: '0.8rem', color: '#f87171' }}>
                      Missing: {task.projectIntelligence.toolchainStatus.missingToolchains.join(', ')}
                    </span>
                  )}
                </div>
              </div>

              {task.projectIntelligence.suggestedTestCommand && (
                <div style={{ marginBottom: '1rem' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                    Detected Automated Test Strategy:
                  </span>
                  <code style={{ fontSize: '0.9rem', padding: '0.5rem 0.75rem', backgroundColor: '#050811', borderRadius: '4px', display: 'inline-block' }}>
                    {task.projectIntelligence.suggestedTestCommand}
                  </code>
                </div>
              )}
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              Project intelligence analysis has not run for this task.
            </div>
          )}
        </div>
      )}

      {activeTab === 'artifacts' && (
        <div className="card">
          <div className="card-title">Cryptographic Artifact Manifest & Deliverables (Phase 10.7)</div>
          {task?.artifactManifest ? (
            <div>
              <div style={{ display: 'flex', gap: '1.5rem', marginBottom: '1.25rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Total Tracked Deliverables:</span>{' '}
                  <strong style={{ color: '#fff' }}>{task.artifactManifest.summary.totalArtifacts}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Total Deliverable Size:</span>{' '}
                  <strong style={{ color: 'var(--accent-cyan)' }}>{(task.artifactManifest.summary.totalBytes / 1024).toFixed(1)} KB</strong>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '0.5rem' }}>File Name</th>
                      <th style={{ padding: '0.5rem' }}>SHA-256 Digest</th>
                      <th style={{ padding: '0.5rem' }}>Size</th>
                      <th style={{ padding: '0.5rem' }}>MIME Type</th>
                      <th style={{ padding: '0.5rem' }}>Architecture / OS</th>
                      <th style={{ padding: '0.5rem' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {task.artifactManifest.artifacts.map((a, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '0.6rem 0.5rem', fontWeight: 600, color: '#fff' }}>{a.fileName}</td>
                        <td style={{ padding: '0.6rem 0.5rem', fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>
                          {a.sha256.substring(0, 16)}...{a.sha256.substring(48)}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#cbd5e1' }}>{a.sizeBytes} B</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)' }}>{a.mimeType}</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)' }}>{a.targetArch} / {a.targetOs}</td>
                        <td style={{ padding: '0.6rem 0.5rem' }}>
                          <span className={`badge ${a.isDeliverable ? 'badge-completed' : 'badge-neutral'}`}>
                            {a.isDeliverable ? 'DELIVERABLE' : 'INTERNAL'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              No artifact manifest available for this task.
            </div>
          )}
        </div>
      )}

      {activeTab === 'attempts' && (
        <div className="card">
          <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Execution Attempts & Durable Checkpoints (Phase 10.11)</span>
            <button
              className="btn btn-secondary"
              onClick={() => {
                fetchTaskAttempts(taskId).then((res) => setAttempts(res.attempts || [])).catch(() => {});
                fetchTaskCheckpoints(taskId).then((res) => setCheckpoints(res.checkpoints || [])).catch(() => {});
              }}
              style={{ fontSize: '0.78rem', padding: '0.2rem 0.5rem' }}
            >
              ↻ Refresh Attempts
            </button>
          </div>

          <div style={{ marginBottom: '1.5rem' }}>
            <h3 style={{ fontSize: '1rem', color: '#fff', marginBottom: '0.75rem' }}>Durable Execution Attempts ({attempts.length})</h3>
            {attempts.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', padding: '1rem', textAlign: 'center' }}>
                No execution attempts recorded yet.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '0.5rem' }}>Attempt #</th>
                      <th style={{ padding: '0.5rem' }}>Status</th>
                      <th style={{ padding: '0.5rem' }}>Stage</th>
                      <th style={{ padding: '0.5rem' }}>Agent / Provider</th>
                      <th style={{ padding: '0.5rem' }}>Duration</th>
                      <th style={{ padding: '0.5rem' }}>Deadlines (Soft / Hard)</th>
                      <th style={{ padding: '0.5rem' }}>Timeout / Diagnostics</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempts.map((att) => (
                      <tr key={att.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '0.6rem 0.5rem', fontWeight: 700, color: '#fff' }}>
                          Attempt {att.attemptNumber}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem' }}>
                          <span
                            className="badge"
                            style={{
                              backgroundColor:
                                att.status === 'COMPLETED'
                                  ? 'rgba(16, 185, 129, 0.2)'
                                  : att.status === 'TIMED_OUT'
                                  ? 'rgba(249, 115, 22, 0.2)'
                                  : att.status === 'RUNNING' || att.status === 'RESUMING'
                                  ? 'rgba(56, 189, 248, 0.2)'
                                  : 'rgba(239, 68, 68, 0.2)',
                              color:
                                att.status === 'COMPLETED'
                                  ? '#34d399'
                                  : att.status === 'TIMED_OUT'
                                  ? '#fb923c'
                                  : att.status === 'RUNNING' || att.status === 'RESUMING'
                                  ? '#38bdf8'
                                  : '#f87171'
                            }}
                          >
                            {att.status}
                          </span>
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#cbd5e1' }}>{att.stage}</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)' }}>{att.provider || att.agentId || '—'}</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#cbd5e1' }}>
                          {att.durationMs ? `${(att.durationMs / 1000).toFixed(1)}s` : '—'}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)' }}>
                          {att.softDeadlineMs ? `${Math.round(att.softDeadlineMs / 1000)}s` : '—'} /{' '}
                          {att.hardDeadlineMs ? `${Math.round(att.hardDeadlineMs / 1000)}s` : '—'}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#fca5a5', maxWidth: '300px', wordBreak: 'break-word' }}>
                          {att.timeoutReason || (att.diagnostics?.remediation ? att.diagnostics.remediation : '—')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3 style={{ fontSize: '1rem', color: '#fff', marginBottom: '0.75rem' }}>Durable Execution Checkpoints ({checkpoints.length})</h3>
            {checkpoints.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', padding: '1rem', textAlign: 'center' }}>
                No execution checkpoints saved yet.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '0.5rem' }}>Checkpoint ID</th>
                      <th style={{ padding: '0.5rem' }}>Type</th>
                      <th style={{ padding: '0.5rem' }}>Stage</th>
                      <th style={{ padding: '0.5rem' }}>Timestamp</th>
                      <th style={{ padding: '0.5rem' }}>Milestone</th>
                      <th style={{ padding: '0.5rem' }}>Preserved Files</th>
                      <th style={{ padding: '0.5rem' }}>Pending Criteria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checkpoints.map((chk) => (
                      <tr key={chk.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '0.6rem 0.5rem', fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>
                          {chk.id}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem' }}>
                          <span className="badge badge-neutral" style={{ fontSize: '0.75rem' }}>
                            {chk.checkpointType}
                          </span>
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#cbd5e1' }}>{chk.stage}</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: 'var(--text-muted)' }}>
                          {new Date(chk.timestamp).toLocaleTimeString()}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#fff' }}>{chk.lastMilestone || '—'}</td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#38bdf8' }}>
                          {chk.workspaceSnapshot?.fileCount ? `${chk.workspaceSnapshot.fileCount} files` : '0 files'}
                        </td>
                        <td style={{ padding: '0.6rem 0.5rem', color: '#f59e0b' }}>
                          {chk.pendingCriteria?.length ? `${chk.pendingCriteria.length} remaining` : '0'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Two-Phase Task Resume Confirmation Modal */}
      {showResumeModal && resumePreview && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: '#0f172a',
              border: '1px solid #334155',
              borderRadius: '10px',
              padding: '1.5rem',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                ⚡ {resumePreview.recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN' ? 'Retry from Validated Plan' : 'Resume Task Execution'}
                <span className="badge" style={{ fontSize: '0.75rem', backgroundColor: '#1e293b', color: '#38bdf8', border: '1px solid #0284c7' }}>
                  {resumePreview.recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN' ? 'RETRY FROM VALIDATED PLAN' : (resumePreview.recommendedStrategy || 'RESUME FROM CHECKPOINT')}
                </span>
              </h2>
              <button
                onClick={handleCancelResume}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.2rem' }}
              >
                ✕
              </button>
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              {resumePreview.instructions}
            </p>

            {/* Preserved Deliverables */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                📁 Preserved Deliverables ({resumePreview.preservedDeliverables.length} files intact on disk)
              </div>
              {resumePreview.preservedDeliverables.length === 0 ? (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  No existing files modified on disk. Resumed attempt will start worker implementation from clean contract.
                </div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.82rem', color: '#38bdf8' }}>
                  {resumePreview.preservedDeliverables.map((f, i) => (
                    <li key={i}>
                      <code>{f.path}</code> ({f.size} bytes)
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Adaptive Execution Budget */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.5rem' }}>
                ⏱ Adaptive Execution Budget
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', fontSize: '0.82rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Workload Category:</span>{' '}
                  <strong style={{ color: '#fff', textTransform: 'uppercase' }}>{resumePreview.budget.category}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Worker Timeout:</span>{' '}
                  <strong style={{ color: '#34d399' }}>{Math.round(resumePreview.budget.workerTimeoutMs / 1000)}s ({Math.round(resumePreview.budget.workerTimeoutMs / 60000)}m)</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Soft Deadline:</span>{' '}
                  <strong style={{ color: '#fbbf24' }}>{Math.round(resumePreview.budget.workerSoftDeadlineMs / 1000)}s</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Max Extensions:</span>{' '}
                  <strong style={{ color: '#38bdf8' }}>{resumePreview.budget.maxSoftExtensions} (+{Math.round(resumePreview.budget.softExtensionMs / 1000)}s each)</strong>
                </div>
              </div>
            </div>

            {/* Remaining Acceptance Criteria */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1.25rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                🎯 Acceptance Criteria to Complete ({resumePreview.pendingCriteria.length})
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.82rem', color: '#cbd5e1' }}>
                {resumePreview.pendingCriteria.map((c, i) => (
                  <li key={i}>{typeof c === 'string' ? c : (c.description || JSON.stringify(c))}</li>
                ))}
              </ul>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                className="btn btn-secondary"
                onClick={handleCancelResume}
                disabled={resumeLoading}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleConfirmResume}
                disabled={resumeLoading}
                style={{
                  backgroundColor: '#ea580c',
                  borderColor: '#c2410c',
                  color: '#fff',
                  fontWeight: 700
                }}
              >
                {resumeLoading ? 'Launching Resumed Worker...' : 'Confirm & Launch Resumed Attempt'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preflight Task Recovery Confirmation Modal */}
      {showRecoveryModal && recoveryPreview && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: '#0f172a',
              border: '1px solid #334155',
              borderRadius: '10px',
              padding: '1.5rem',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                🔄 Confirm Task Preflight Recovery
              </h2>
              <button
                onClick={() => {
                  setShowRecoveryModal(false);
                  setRecoveryPreview(null);
                }}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.2rem' }}
              >
                ✕
              </button>
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              Review the verified provider status before re-queueing the task for execution.
            </p>

            {/* Task Details */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                📋 Task Details
              </div>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                <div><strong>Task ID:</strong> <code>{recoveryPreview.taskId}</code></div>
                <div><strong>Workspace:</strong> <code>{recoveryPreview.preview?.workspace || task?.workspace}</code></div>
                <div style={{ marginTop: '0.4rem', color: '#94a3b8' }}>
                  <strong>Prompt:</strong> {recoveryPreview.preview?.prompt || task?.prompt}
                </div>
              </div>
            </div>

            {/* Runtime Provider Status */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.5rem' }}>
                ⚙️ Verified Runtime Providers
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.82rem' }}>
                {recoveryPreview.preview?.providers && Object.entries(recoveryPreview.preview.providers).map(([pId, pData]: [string, any]) => (
                  <div key={pId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.4rem 0.6rem', backgroundColor: 'rgba(0, 0, 0, 0.25)', borderRadius: '4px' }}>
                    <div>
                      <strong style={{ color: '#fff', textTransform: 'uppercase' }}>{pId}</strong>:{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>{pData.version || 'Version detected'}</span>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}><code>{pData.path || 'Auto-discovery'}</code></div>
                    </div>
                    <span className="badge badge-completed" style={{ fontSize: '0.72rem' }}>
                      {pData.status || 'HEALTHY'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Recovery Safety Guarantee */}
            <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1.25rem' }}>
              <div style={{ fontWeight: 700, color: '#34d399', fontSize: '0.88rem', marginBottom: '0.3rem' }}>
                🛡️ Safe Re-Execution Guarantee
              </div>
              <div style={{ fontSize: '0.82rem', color: '#a7f3d0' }}>
                The historical failed record is preserved. A clean execution attempt will begin at Stage 1 (Planning) with verified provider executables. Single-use token: <code>{recoveryPreview.token}</code>.
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setShowRecoveryModal(false);
                  setRecoveryPreview(null);
                }}
                disabled={recoveryConfirming}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleConfirmPreflightRecovery}
                disabled={recoveryConfirming}
                style={{
                  backgroundColor: '#2563eb',
                  borderColor: '#1d4ed8',
                  color: '#fff',
                  fontWeight: 700
                }}
              >
                {recoveryConfirming ? 'Re-Queueing Task...' : 'Confirm & Re-Queue Task'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Revalidation Confirmation Modal (Phase 10.11.3) */}
      {showRevalidationModal && revalidationPreview && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: '#0f172a',
              border: '1px solid #334155',
              borderRadius: '10px',
              padding: '1.5rem',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                ⚡ Confirm Safe Task Revalidation
              </h2>
              <button
                onClick={() => {
                  setShowRevalidationModal(false);
                  setRevalidationPreview(null);
                }}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.2rem' }}
              >
                ✕
              </button>
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              Preview of automated, strictly read-only validation check against existing deliverables.
            </p>

            {/* Assessment State */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                📊 Current Verification Assessment
              </div>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                <div><strong>Status:</strong> <span style={{ color: revalidationPreview.isConsistent ? '#34d399' : '#f59e0b' }}>{revalidationPreview.currentAssessment?.status || 'CURRENT_VERIFICATION_INCONSISTENT'}</span></div>
                <div><strong>Gate Status:</strong> {revalidationPreview.currentAssessment?.gateStatus}</div>
                {revalidationPreview.currentAssessment?.failureReason && (
                  <div style={{ color: '#fbbf24', marginTop: '0.3rem' }}>
                    <strong>Reason:</strong> {revalidationPreview.currentAssessment.failureReason}
                  </div>
                )}
              </div>
            </div>

            {/* Candidate Policy */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                🧪 Validation Policy to Execute
              </div>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                <div><strong>Strategy:</strong> <code>{revalidationPreview.candidatePolicy?.strategy}</code></div>
                <div><strong>Command / Harness:</strong> <code>{revalidationPreview.candidatePolicy?.command || '(Built-in Document Validator)'}</code></div>
                <div><strong>Provenance:</strong> {revalidationPreview.candidatePolicy?.provenance}</div>
              </div>
            </div>

            {/* Deliverables Preflight */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1rem', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                📁 Deliverables Preflight
              </div>
              <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                <div><strong>Target Files:</strong> {(revalidationPreview.targetFiles || []).join(', ') || 'index.html'}</div>
                <div style={{ marginTop: '0.3rem' }}>
                  <strong>File Check:</strong> {revalidationPreview.preflightChecks?.allTargetFilesPresent ? '✅ All target deliverables exist' : '⚠️ Missing target deliverables'}
                </div>
              </div>
            </div>

            {/* Safety Guarantees */}
            <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)', padding: '0.85rem', borderRadius: '6px', marginBottom: '1.25rem' }}>
              <div style={{ fontWeight: 700, color: '#34d399', fontSize: '0.88rem', marginBottom: '0.3rem' }}>
                🛡️ Read-Only Safety Guarantees
              </div>
              <ul style={{ margin: '0 0 0 1.25rem', padding: 0, fontSize: '0.8rem', color: '#a7f3d0' }}>
                <li>No Worker, Planner, or external AI CLI will be invoked.</li>
                <li>Zero source code modifications will be performed.</li>
                <li>Historical task records and logs remain untouched.</li>
                <li>Single-use token: <code>{revalidationPreview.revalidationToken}</code> (expires in 10 minutes).</li>
              </ul>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setShowRevalidationModal(false);
                  setRevalidationPreview(null);
                }}
                disabled={revalidating}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleConfirmRevalidation}
                disabled={revalidating}
                style={{
                  backgroundColor: '#f59e0b',
                  borderColor: '#d97706',
                  color: '#000',
                  fontWeight: 700
                }}
              >
                {revalidating ? 'Running Revalidation...' : 'Confirm & Execute Revalidation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Validation Policy Configuration Modal (Phase 10.11.3) */}
      {showPolicyModal && policyInfo && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: '#0f172a',
              border: '1px solid #334155',
              borderRadius: '10px',
              padding: '1.5rem',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                📋 Validation Policy Configuration
              </h2>
              <button
                onClick={() => {
                  setShowPolicyModal(false);
                  setPolicyInfo(null);
                }}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '1.2rem' }}
              >
                ✕
              </button>
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1rem' }}>
              Select the appropriate automated test strategy for this project.
            </p>

            {/* Provenance Alert if inherited UI default */}
            {(policyInfo.provenance === 'INHERITED_UI_DEFAULT' || policyInfo.isLegacyIncompatible) && (
              <div style={{ backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid #f59e0b', borderRadius: '6px', padding: '0.75rem 1rem', marginBottom: '1rem', color: '#fbbf24', fontSize: '0.82rem' }}>
                <strong>Legacy Default Detected:</strong> The test command <code>{policyInfo.originalCommand || 'npm test'}</code> was inherited from a legacy UI default. For static websites without a package.json, this test will fail during preflight.
              </div>
            )}

            {/* Recommended Strategy Banner */}
            <div style={{ backgroundColor: 'rgba(56, 189, 248, 0.1)', border: '1px solid #0284c7', borderRadius: '6px', padding: '0.75rem 1rem', marginBottom: '1.25rem', color: '#38bdf8', fontSize: '0.82rem' }}>
              💡 <strong>Recommended Strategy:</strong> <code>html_document_validation</code> based on project intent ({task?.contract?.intent || 'STATIC_WEBSITE'}).
            </div>

            {/* Strategy Options */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.25rem' }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '0.75rem', backgroundColor: selectedStrategy === 'html_document_validation' ? 'rgba(56, 189, 248, 0.1)' : 'var(--bg-secondary)', borderRadius: '6px', border: selectedStrategy === 'html_document_validation' ? '1px solid #0284c7' : '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="validationStrategy"
                  value="html_document_validation"
                  checked={selectedStrategy === 'html_document_validation'}
                  onChange={(e) => setSelectedStrategy(e.target.value)}
                  style={{ marginTop: '0.2rem' }}
                />
                <div>
                  <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem' }}>HTML Document Validation (Recommended for Static HTML)</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.2rem' }}>
                    Runs built-in DOM, HTML5 doctype, charset, title, viewport, meta tags, external resource, internal anchor (#id), heading structure, and script syntax validator.
                  </div>
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '0.75rem', backgroundColor: selectedStrategy === 'npm_test_preflight' ? 'rgba(56, 189, 248, 0.1)' : 'var(--bg-secondary)', borderRadius: '6px', border: selectedStrategy === 'npm_test_preflight' ? '1px solid #0284c7' : '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="validationStrategy"
                  value="npm_test_preflight"
                  checked={selectedStrategy === 'npm_test_preflight'}
                  onChange={(e) => setSelectedStrategy(e.target.value)}
                  style={{ marginTop: '0.2rem' }}
                />
                <div>
                  <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem' }}>npm test (Node.js Test Suite)</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.2rem' }}>
                    Runs <code>npm test</code>. Requires package.json with a test script in the workspace root.
                  </div>
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '0.75rem', backgroundColor: selectedStrategy === 'custom_command' ? 'rgba(56, 189, 248, 0.1)' : 'var(--bg-secondary)', borderRadius: '6px', border: selectedStrategy === 'custom_command' ? '1px solid #0284c7' : '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="validationStrategy"
                  value="custom_command"
                  checked={selectedStrategy === 'custom_command'}
                  onChange={(e) => setSelectedStrategy(e.target.value)}
                  style={{ marginTop: '0.2rem' }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem' }}>Custom Test Command</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.2rem' }}>
                    Specify an explicit shell test command to run inside the project workspace directory.
                  </div>
                  {selectedStrategy === 'custom_command' && (
                    <input
                      type="text"
                      className="form-control"
                      value={customCommand}
                      onChange={(e) => setCustomCommand(e.target.value)}
                      placeholder="e.g. pytest, cargo test, vitest run"
                      style={{ marginTop: '0.5rem', width: '100%', fontSize: '0.85rem' }}
                    />
                  )}
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '0.75rem', backgroundColor: selectedStrategy === 'none' ? 'rgba(56, 189, 248, 0.1)' : 'var(--bg-secondary)', borderRadius: '6px', border: selectedStrategy === 'none' ? '1px solid #0284c7' : '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="validationStrategy"
                  value="none"
                  checked={selectedStrategy === 'none'}
                  onChange={(e) => setSelectedStrategy(e.target.value)}
                  style={{ marginTop: '0.2rem' }}
                />
                <div>
                  <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem' }}>No Automated Tests (Manual / Analyst Only)</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.2rem' }}>
                    Validation will not require automated tests. Task will complete on Analyst and QA alignment.
                  </div>
                </div>
              </label>
            </div>

            {/* Auto Revalidate Checkbox */}
            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', color: '#cbd5e1', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={autoRevalidate}
                  onChange={(e) => setAutoRevalidate(e.target.checked)}
                />
                Automatically revalidate existing deliverables immediately after saving policy
              </label>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setShowPolicyModal(false);
                  setPolicyInfo(null);
                }}
                disabled={policyConfirming}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleConfirmPolicy}
                disabled={policyConfirming}
                style={{
                  backgroundColor: '#2563eb',
                  borderColor: '#1d4ed8',
                  color: '#fff',
                  fontWeight: 700
                }}
              >
                {policyConfirming ? 'Updating Policy...' : 'Save & Adopt Policy'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
