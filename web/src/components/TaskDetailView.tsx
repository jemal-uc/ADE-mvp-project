import React, { useState, useEffect, useRef } from 'react';
import type { TaskRecord, InterAgentEvent } from '../api';
import {
  fetchTaskDetail,
  cancelTask,
  subscribeToTaskEvents,
  fetchInterAgentEvents,
  fetchTaskContinuations,
  requestHumanReview,
  pauseRevisions
} from '../api';
import { InterAgentConversationView } from './InterAgentConversationView';
import { ExecutionStatusPanel } from './ExecutionStatusPanel';
import { HumanReviewPanel } from './HumanReviewPanel';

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
  const [activeTab, setActiveTab] = useState<'stream' | 'feed' | 'plan' | 'diff' | 'verification' | 'tests' | 'review' | 'raw' | 'evidence' | 'intel' | 'artifacts'>('feed');
  const [cancelling, setCancelling] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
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
              } else if (task.status === 'FAILED' && task.testResults && !task.testResults.passed) {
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
          className={`btn ${activeTab === 'raw' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('raw')}
        >
          Raw JSON & Audit
        </button>
      </div>

      {/* Tab Panels */}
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
        <div className="card">
          <div className="card-title">Automated Verification Evidence</div>
          {task?.testResults ? (
            <div>
              <div style={{ display: 'flex', gap: '2rem', marginBottom: '1rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Command:</span>{' '}
                  <code>{task.testResults.command}</code>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Result:</span>{' '}
                  <span className={`badge ${task.testResults.passed ? 'badge-completed' : 'badge-failed'}`}>
                    {task.testResults.passed ? 'PASSED (Exit 0)' : `FAILED (Exit ${task.testResults.exitCode})`}
                  </span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Duration:</span>{' '}
                  {(task.testResults.durationMs / 1000).toFixed(1)}s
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
            <div style={{ color: 'var(--text-muted)', padding: '2rem', textAlign: 'center' }}>
              {task?.testCmd ? 'Automated test suite has not run yet.' : 'No automated test command configured for this task.'}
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
    </div>
  );
};
