import React, { useState, useEffect, useRef } from 'react';
import type { TaskRecord, InterAgentEvent } from '../api';
import { fetchTaskDetail, cancelTask, subscribeToTaskEvents, fetchInterAgentEvents } from '../api';

interface TaskDetailViewProps {
  taskId: string;
  onBack: () => void;
}

const STEPS = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'TESTING', 'REVIEWING', 'COMPLETED'];

export const TaskDetailView: React.FC<TaskDetailViewProps> = ({ taskId, onBack }) => {
  const [task, setTask] = useState<TaskRecord | null>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [interAgentEvents, setInterAgentEvents] = useState<InterAgentEvent[]>([]);
  const [activeTab, setActiveTab] = useState<'stream' | 'feed' | 'plan' | 'diff' | 'tests' | 'review' | 'raw'>('stream');
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    if (!confirm('Are you sure you want to cancel this orchestration task?')) return;
    setCancelling(true);
    try {
      await cancelTask(taskId, 'Cancelled via Web Dashboard UI.');
      const updated = await fetchTaskDetail(taskId);
      setTask(updated.task);
    } catch (err: any) {
      alert(`Cancellation failed: ${err.message}`);
    } finally {
      setCancelling(false);
    }
  };

  const isTerminal = task
    ? ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'BLOCKED', 'INTERRUPTED'].includes(task.status)
    : false;

  const currentStepIndex = task ? STEPS.indexOf(task.status) : 0;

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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button className="btn btn-secondary" onClick={onBack}>
            ← Back
          </button>
          <div>
            <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              Task <span style={{ fontFamily: 'monospace', color: 'var(--accent-cyan)' }}>{taskId}</span>
              {task && <span className={`badge badge-${task.status.toLowerCase()}`}>{task.status}</span>}
            </h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              Workspace: <code>{task?.workspace}</code>
              {task?.durationMs && (
                <span style={{ marginLeft: '1rem' }}>
                  Duration: <strong>{(task.durationMs / 1000).toFixed(1)}s</strong>
                </span>
              )}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          {!isTerminal && (
            <button className="btn btn-danger" onClick={handleCancel} disabled={cancelling}>
              {cancelling ? 'Cancelling...' : '⏹ Cancel Task'}
            </button>
          )}
          <button className="btn btn-secondary" onClick={() => fetchTaskDetail(taskId).then((r) => setTask(r.task))}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {error && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          {error}
        </div>
      )}

      {/* Stepper Progress Bar */}
      <div className="stepper-container">
        {STEPS.map((step, idx) => {
          let statusClass = '';
          if (task) {
            if (task.status === step) {
              statusClass = 'active';
            } else if (STEPS.indexOf(task.status) > idx || task.status === 'COMPLETED') {
              statusClass = 'completed';
            } else if (['FAILED', 'TIMED_OUT', 'BLOCKED', 'CANCELLED'].includes(task.status) && idx >= currentStepIndex) {
              statusClass = 'failed';
            }
          }

          return (
            <React.Fragment key={step}>
              <div className={`step-item ${statusClass}`}>
                <div className="step-bubble">
                  {statusClass === 'completed' ? '✓' : statusClass === 'failed' ? '✗' : idx + 1}
                </div>
                <span className="step-label">{step}</span>
              </div>
              {idx < STEPS.length - 1 && (
                <div className={`stepper-line ${STEPS.indexOf(task?.status || '') > idx ? 'active' : ''}`} />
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

      {/* Detail Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
        <button
          className={`btn ${activeTab === 'stream' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setActiveTab('stream')}
        >
          Live Stream & Logs ({events.length})
        </button>
        <button
          className={`btn ${activeTab === 'feed' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setActiveTab('feed');
            fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {});
          }}
        >
          Inter-Agent Feed ({interAgentEvents.length})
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
        <div className="card">
          <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Inter-Agent Communication & Delegation Feed</span>
            <button
              className="btn btn-secondary"
              style={{ fontSize: '0.78rem', padding: '0.25rem 0.65rem' }}
              onClick={() => fetchInterAgentEvents(taskId).then((res) => setInterAgentEvents(res.events || [])).catch(() => {})}
            >
              ↻ Refresh Feed
            </button>
          </div>

          {interAgentEvents.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', padding: '2.5rem', textAlign: 'center' }}>
              No inter-agent communication events recorded yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
              {interAgentEvents.map((ev) => {
                let parsedPayload = ev.payload;
                if (typeof ev.payload === 'string') {
                  try {
                    parsedPayload = JSON.parse(ev.payload);
                  } catch {
                    parsedPayload = ev.payload;
                  }
                }

                let badgeColor = '#3b82f6';
                if (ev.event_type.includes('APPROVED')) badgeColor = '#10b981';
                else if (ev.event_type.includes('REJECTED') || ev.event_type.includes('ERROR')) badgeColor = '#ef4444';
                else if (ev.event_type.includes('PLAN')) badgeColor = '#8b5cf6';
                else if (ev.event_type.includes('IMPLEMENTATION')) badgeColor = '#f59e0b';

                return (
                  <div
                    key={ev.id}
                    style={{
                      padding: '1rem',
                      backgroundColor: 'var(--bg-secondary)',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span
                          className="badge"
                          style={{ backgroundColor: `${badgeColor}22`, color: badgeColor, border: `1px solid ${badgeColor}`, fontSize: '0.75rem' }}
                        >
                          {ev.event_type}
                        </span>
                        <span style={{ fontSize: '0.85rem', color: '#fff', fontWeight: 600 }}>
                          <code>{ev.source_agent}</code> → <code>{ev.target_agent}</code>
                        </span>
                      </div>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {new Date(ev.created_at).toLocaleTimeString()} ({new Date(ev.created_at).toLocaleDateString()})
                      </span>
                    </div>

                    {parsedPayload && (
                      <details style={{ marginTop: '0.5rem' }}>
                        <summary style={{ fontSize: '0.78rem', color: 'var(--accent-cyan)', cursor: 'pointer' }}>
                          View Payload Data
                        </summary>
                        <pre
                          style={{
                            marginTop: '0.5rem',
                            padding: '0.75rem',
                            backgroundColor: '#050811',
                            borderRadius: '4px',
                            border: '1px solid var(--border-subtle)',
                            color: '#94a3b8',
                            fontSize: '0.75rem',
                            maxHeight: '200px',
                            overflowY: 'auto'
                          }}
                        >
                          {typeof parsedPayload === 'object' ? JSON.stringify(parsedPayload, null, 2) : String(parsedPayload)}
                        </pre>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'plan' && (
        <div className="card">
          <div className="card-title">Analyst Task Plan (Codex)</div>
          {task?.plan ? (
            <div>
              <div style={{ marginBottom: '1rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>Target Implementation File:</span>{' '}
                <code style={{ fontSize: '0.95rem', color: 'var(--accent-cyan)' }}>{task.plan.targetFile}</code>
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
    </div>
  );
};
