import React, { useState, useEffect } from 'react';
import type { TaskRecord, HumanReviewStatus } from '../api';
import {
  fetchHumanReviewStatus,
  approveTask,
  rejectTask,
  previewRevision,
  confirmRevision,
  cancelContinuation
} from '../api';

interface HumanReviewPanelProps {
  taskId: string;
  task: TaskRecord | null;
  onRefresh: () => void;
  onTaskUpdated?: (updatedTask: TaskRecord) => void;
  onNavigateTask?: (taskId: string) => void;
  onOpenFeedWithPrompt?: (promptText: string) => void;
}

export const HumanReviewPanel: React.FC<HumanReviewPanelProps> = ({
  taskId,
  task,
  onRefresh,
  onTaskUpdated,
  onNavigateTask,
  onOpenFeedWithPrompt
}) => {
  const [reviewStatus, setReviewStatus] = useState<HumanReviewStatus | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Modals state
  const [showApprovalModal, setShowApprovalModal] = useState<boolean>(false);
  const [showRejectionModal, setShowRejectionModal] = useState<boolean>(false);
  const [showRevisionModal, setShowRevisionModal] = useState<boolean>(false);

  // Approval form state
  const [selectedExceptions, setSelectedExceptions] = useState<string[]>([]);
  const [approvalNotes, setApprovalNotes] = useState<string>('');

  // Rejection form state
  const [rejectionNotes, setRejectionNotes] = useState<string>('');

  // Revision form state
  const [revisionInstructions, setRevisionInstructions] = useState<string>('');
  const [isFollowUp, setIsFollowUp] = useState<boolean>(false);
  const [previewPlan, setPreviewPlan] = useState<any | null>(null);
  const [confirmedChildTaskId, setConfirmedChildTaskId] = useState<string | null>(null);

  const loadReviewStatus = async () => {
    try {
      const res = await fetchHumanReviewStatus(taskId);
      setReviewStatus(res);
    } catch {
      // Ignore background status failure if endpoint offline
    }
  };

  useEffect(() => {
    loadReviewStatus();
  }, [taskId, task?.humanDisposition, task?.status]);

  if (!task) return null;

  const analystVer = task.analystVerification;
  const isAligned = analystVer?.aligned ?? false;
  const verdict = analystVer?.verdict || 'MISMATCH';
  const humanDisposition = task.humanDisposition;
  const unmetCriteria = (analystVer?.criteriaEvaluations || []).filter((c) => !c.satisfied);

  // Handle standard approval
  const handleApproveClean = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await approveTask(taskId, {
        withExceptions: false,
        message: 'Approved by human reviewer without exceptions.'
      });
      onTaskUpdated?.(res.task);
      loadReviewStatus();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Approval failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle approval with exceptions
  const handleSubmitApprovalWithExceptions = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await approveTask(taskId, {
        withExceptions: true,
        exceptions: selectedExceptions,
        message: approvalNotes.trim() || 'Approved with accepted exceptions by human reviewer.'
      });
      onTaskUpdated?.(res.task);
      setShowApprovalModal(false);
      loadReviewStatus();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Approval failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle rejection
  const handleSubmitRejection = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await rejectTask(taskId, {
        message: rejectionNotes.trim() || 'Result rejected by human reviewer.'
      });
      onTaskUpdated?.(res.task);
      setShowRejectionModal(false);
      loadReviewStatus();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Rejection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle generate revision preview
  const handleGeneratePreview = async () => {
    if (!revisionInstructions.trim() || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const preview = await previewRevision(taskId, {
        instructions: revisionInstructions.trim(),
        isFollowUp
      });
      setPreviewPlan(preview);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to generate preview.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle confirm revision (with double-click protection)
  const handleConfirmRevision = async () => {
    if (!previewPlan?.confirmationToken || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const confirmed = await confirmRevision(taskId, previewPlan.confirmationToken, true);
      setConfirmedChildTaskId(confirmed.childTaskId);
      loadReviewStatus();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Confirmation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle cancel preview
  const handleCancelPreview = async () => {
    if (previewPlan?.confirmationToken) {
      try {
        await cancelContinuation(taskId, previewPlan.confirmationToken);
      } catch {}
    }
    setPreviewPlan(null);
    setShowRevisionModal(false);
    setConfirmedChildTaskId(null);
  };

  // Determine review panel status color styling
  const isReviewPending = (task.status === 'NEEDS_HUMAN_REVIEW') && !humanDisposition;
  let panelBorderColor = 'var(--border-color)';
  let panelBg = '#0d1527';

  if (humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS') {
    panelBorderColor = '#f59e0b';
    panelBg = 'rgba(245, 158, 11, 0.05)';
  } else if (humanDisposition === 'APPROVED') {
    panelBorderColor = '#10b981';
    panelBg = 'rgba(16, 185, 129, 0.05)';
  } else if (humanDisposition === 'REJECTED') {
    panelBorderColor = '#ef4444';
    panelBg = 'rgba(239, 68, 68, 0.05)';
  } else if (isReviewPending) {
    panelBorderColor = '#f59e0b';
    panelBg = 'rgba(245, 158, 11, 0.08)';
  }

  return (
    <div
      className="card"
      style={{
        padding: '1.25rem',
        marginBottom: '1.25rem',
        backgroundColor: panelBg,
        border: `1px solid ${panelBorderColor}`,
        borderRadius: '8px',
        boxShadow: isReviewPending ? '0 0 12px rgba(245, 158, 11, 0.2)' : '0 2px 8px rgba(0, 0, 0, 0.25)'
      }}
    >
      {/* Review Header Banner */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.3rem' }}>
              {humanDisposition === 'APPROVED' ? '✅' : humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS' ? '⚠️' : humanDisposition === 'REJECTED' ? '❌' : '⚖️'}
            </span>
            <h2 style={{ fontSize: '1.15rem', color: '#fff', margin: 0, fontWeight: 700 }}>
              Human Review & Verification Panel
            </h2>

            {/* Technical Verdict Badge */}
            <span
              style={{
                fontSize: '0.75rem',
                fontWeight: 700,
                padding: '0.2rem 0.6rem',
                borderRadius: '6px',
                backgroundColor: isAligned ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                color: isAligned ? '#34d399' : '#f87171',
                border: `1px solid ${isAligned ? '#10b981' : '#ef4444'}`
              }}
            >
              Technical Verdict: {verdict}
            </span>

            {/* Human Disposition Badge */}
            {humanDisposition ? (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.6rem',
                  borderRadius: '6px',
                  backgroundColor:
                    humanDisposition === 'APPROVED'
                      ? 'rgba(16, 185, 129, 0.25)'
                      : humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS'
                      ? 'rgba(245, 158, 11, 0.25)'
                      : 'rgba(239, 68, 68, 0.25)',
                  color:
                    humanDisposition === 'APPROVED'
                      ? '#34d399'
                      : humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS'
                      ? '#fbbf24'
                      : '#f87171',
                  border: `1px solid ${
                    humanDisposition === 'APPROVED'
                      ? '#10b981'
                      : humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS'
                      ? '#f59e0b'
                      : '#ef4444'
                  }`
                }}
              >
                Human Disposition: {humanDisposition}
              </span>
            ) : (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.6rem',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(245, 158, 11, 0.2)',
                  color: '#fbbf24',
                  border: '1px solid #f59e0b'
                }}
              >
                Disposition: PENDING REVIEW
              </span>
            )}
          </div>
          <p style={{ margin: '0.35rem 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Centralized review controls. Review technical findings, approve results, record exceptions, or request scoped revisions.
          </p>
        </div>

        {/* Action Buttons Toolbar (ALWAYS VISIBLE & ACCESSIBLE) */}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className="btn btn-secondary"
            onClick={() => onOpenFeedWithPrompt?.('Which tests actually ran?')}
            style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
          >
            💬 Grounded Q&A
          </button>

          <button
            className="btn btn-warning"
            onClick={() => {
              setRevisionInstructions('');
              setPreviewPlan(null);
              setConfirmedChildTaskId(null);
              setShowRevisionModal(true);
            }}
            style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
          >
            ⚡ Request Revision
          </button>

          {(!humanDisposition || humanDisposition === 'NONE') && isAligned && (
            <button
              className="btn btn-primary"
              onClick={handleApproveClean}
              disabled={submitting}
              style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
            >
              {submitting ? 'Submitting...' : '✓ Approve Result'}
            </button>
          )}

          <button
            className="btn btn-primary"
            onClick={() => {
              setSelectedExceptions(unmetCriteria.map((c) => c.criterion));
              setShowApprovalModal(true);
            }}
            style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem', backgroundColor: '#d97706', borderColor: '#b45309' }}
          >
            ✓ Accept With Exceptions
          </button>

          <button
            className="btn btn-danger"
            onClick={() => setShowRejectionModal(true)}
            style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
          >
            ✕ Reject Result
          </button>
        </div>
      </div>

      {errorMessage && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.65rem 0.85rem', borderRadius: '6px', marginBottom: '0.85rem', fontSize: '0.82rem' }}>
          {errorMessage}
        </div>
      )}

      {/* Decision History Card (When human decision has already been recorded) */}
      {reviewStatus?.decisionHistory && reviewStatus.decisionHistory.length > 0 && (
        <div
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.85rem 1rem',
            marginBottom: '1rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--accent-cyan)', textTransform: 'uppercase' }}>
              Recorded Human Decision History ({reviewStatus.decisionHistory.length})
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              Controls remain accessible for follow-up continuations
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {reviewStatus.decisionHistory.map((dec) => (
              <div
                key={dec.id}
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-subtle)',
                  fontSize: '0.82rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.25rem' }}>
                  <div>
                    <strong style={{ color: '#fff' }}>Decision: {dec.decision}</strong>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>by</span>{' '}
                    <code style={{ color: 'var(--accent-cyan)' }}>{dec.actor}</code>
                  </div>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                    {new Date(dec.createdAt).toLocaleString()}
                  </span>
                </div>

                <div style={{ color: '#e2e8f0', margin: '0.25rem 0' }}>
                  {dec.message}
                </div>

                {dec.exceptions && dec.exceptions.length > 0 && (
                  <div style={{ marginTop: '0.4rem', paddingLeft: '0.5rem', borderLeft: '2px solid #f59e0b' }}>
                    <span style={{ color: '#fbbf24', fontSize: '0.75rem', fontWeight: 600 }}>Accepted Exceptions:</span>
                    <ul style={{ margin: '0.2rem 0 0 1rem', padding: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {dec.exceptions.map((ex: any, idx: number) => (
                        <li key={idx}>{typeof ex === 'string' ? ex : (ex.criterion || JSON.stringify(ex))}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unmet Criteria & Analyst Gate Findings */}
      {unmetCriteria.length > 0 && (
        <div
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '6px',
            padding: '0.85rem 1rem',
            fontSize: '0.82rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.4rem' }}>
            <span style={{ color: '#f87171', fontWeight: 700 }}>Failing Acceptance Criteria ({unmetCriteria.length}):</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {unmetCriteria.map((c, idx) => (
              <div key={idx} style={{ padding: '0.5rem', backgroundColor: 'rgba(0, 0, 0, 0.25)', borderRadius: '4px' }}>
                <div style={{ fontWeight: 600, color: '#fca5a5' }}>#{idx + 1} {c.criterion}</div>
                {c.evidence && (
                  <div style={{ fontSize: '0.78rem', color: '#cbd5e1', marginTop: '0.2rem' }}>
                    Evidence: {c.evidence}
                  </div>
                )}
              </div>
            ))}
          </div>

          {analystVer?.decisionExplanation?.rationale && (
            <div style={{ marginTop: '0.65rem', paddingTop: '0.5rem', borderTop: '1px dashed rgba(239, 68, 68, 0.25)', color: 'var(--text-secondary)' }}>
              <strong>Analyst Rationale:</strong> {analystVer.decisionExplanation.rationale}
            </div>
          )}
        </div>
      )}

      {/* ---------------- MODAL: APPROVAL WITH EXCEPTIONS ---------------- */}
      {showApprovalModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: '600px',
              width: '100%',
              backgroundColor: '#0f172a',
              border: '1px solid #f59e0b',
              padding: '1.5rem',
              boxShadow: '0 10px 30px rgba(0,0,0,0.5)'
            }}
          >
            <h3 style={{ margin: '0 0 1rem', color: '#fbbf24', fontSize: '1.2rem' }}>
              ✓ Accept Result With Exceptions
            </h3>

            <p style={{ fontSize: '0.85rem', color: '#cbd5e1', marginBottom: '1rem' }}>
              Select the unmet criteria to approve as accepted exceptions. This records an explicit human override without altering historical analyst records.
            </p>

            {unmetCriteria.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '0.4rem' }}>
                  Select Exceptions to Accept:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {unmetCriteria.map((c, i) => (
                    <label key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={selectedExceptions.includes(c.criterion)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedExceptions([...selectedExceptions, c.criterion]);
                          } else {
                            setSelectedExceptions(selectedExceptions.filter((x) => x !== c.criterion));
                          }
                        }}
                      />
                      <span>{c.criterion}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '0.4rem' }}>
                Reviewer Rationale & Notes:
              </label>
              <textarea
                rows={3}
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                placeholder="Explain why exceptions are acceptable for this deployment..."
                style={{
                  width: '100%',
                  backgroundColor: 'var(--bg-secondary)',
                  color: '#fff',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.5rem',
                  fontSize: '0.85rem'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button className="btn btn-secondary" onClick={() => setShowApprovalModal(false)} disabled={submitting}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleSubmitApprovalWithExceptions} disabled={submitting} style={{ backgroundColor: '#d97706', borderColor: '#b45309' }}>
                {submitting ? 'Recording Decision...' : 'Confirm Acceptance with Exceptions'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- MODAL: REJECTION ---------------- */}
      {showRejectionModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: '550px',
              width: '100%',
              backgroundColor: '#0f172a',
              border: '1px solid #ef4444',
              padding: '1.5rem',
              boxShadow: '0 10px 30px rgba(0,0,0,0.5)'
            }}
          >
            <h3 style={{ margin: '0 0 1rem', color: '#f87171', fontSize: '1.2rem' }}>
              ✕ Reject Result
            </h3>

            <p style={{ fontSize: '0.85rem', color: '#cbd5e1', marginBottom: '1rem' }}>
              Provide rejection rationale. This records a final human rejection disposition.
            </p>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '0.4rem' }}>
                Rejection Rationale:
              </label>
              <textarea
                rows={3}
                value={rejectionNotes}
                onChange={(e) => setRejectionNotes(e.target.value)}
                placeholder="State why this implementation is rejected..."
                style={{
                  width: '100%',
                  backgroundColor: 'var(--bg-secondary)',
                  color: '#fff',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.5rem',
                  fontSize: '0.85rem'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button className="btn btn-secondary" onClick={() => setShowRejectionModal(false)} disabled={submitting}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleSubmitRejection} disabled={submitting}>
                {submitting ? 'Submitting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- MODAL: REVISION & PERMISSIONS CONFIRMATION ---------------- */}
      {showRevisionModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: '650px',
              width: '100%',
              backgroundColor: '#0f172a',
              border: '1px solid var(--accent-cyan)',
              padding: '1.5rem',
              boxShadow: '0 10px 30px rgba(0,0,0,0.6)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, color: '#fff', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>⚡</span> Scoped Continuation & Revision Plan
              </h3>
              <button className="btn btn-secondary" style={{ padding: '0.2rem 0.5rem', fontSize: '0.8rem' }} onClick={handleCancelPreview}>
                ✕
              </button>
            </div>

            {/* If Revision Already Confirmed */}
            {confirmedChildTaskId ? (
              <div style={{ padding: '1.5rem 0', textAlign: 'center' }}>
                <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>🚀</div>
                <h4 style={{ color: '#34d399', fontSize: '1.2rem', marginBottom: '0.5rem' }}>
                  Continuation Confirmed & Launched!
                </h4>
                <p style={{ color: '#cbd5e1', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
                  Linked child task <code style={{ color: 'var(--accent-cyan)' }}>{confirmedChildTaskId}</code> was created against the existing project root.
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem' }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setShowRevisionModal(false);
                      onNavigateTask?.(confirmedChildTaskId);
                    }}
                  >
                    View Child Task →
                  </button>
                  <button className="btn btn-secondary" onClick={() => setShowRevisionModal(false)}>
                    Close
                  </button>
                </div>
              </div>
            ) : !previewPlan ? (
              /* Step 1: Input Instructions */
              <div>
                <p style={{ fontSize: '0.85rem', color: '#cbd5e1', marginBottom: '1rem' }}>
                  Describe the scoped revision or follow-up feature. The system will inspect your existing project files and generate a bounded continuation plan for your confirmation.
                </p>

                <div style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', marginBottom: '0.65rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={isFollowUp}
                      onChange={(e) => setIsFollowUp(e.target.checked)}
                    />
                    <span>Treat as a linked follow-up feature (rather than repair revision)</span>
                  </label>

                  <textarea
                    rows={4}
                    value={revisionInstructions}
                    onChange={(e) => setRevisionInstructions(e.target.value)}
                    placeholder="e.g., Fix the responsive layout overflow on 360px mobile viewport without altering other components..."
                    style={{
                      width: '100%',
                      backgroundColor: 'var(--bg-secondary)',
                      color: '#fff',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.65rem',
                      fontSize: '0.85rem'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button className="btn btn-secondary" onClick={() => setShowRevisionModal(false)}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-warning"
                    onClick={handleGeneratePreview}
                    disabled={!revisionInstructions.trim() || submitting}
                  >
                    {submitting ? 'Generating Preview...' : 'Preview Continuation Plan →'}
                  </button>
                </div>
              </div>
            ) : (
              /* Step 2: Confirmation Dialog with Permissions & Scope Explanation */
              <div>
                <div
                  style={{
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid #f59e0b',
                    borderRadius: '6px',
                    padding: '0.75rem 1rem',
                    marginBottom: '1rem',
                    fontSize: '0.82rem'
                  }}
                >
                  <strong style={{ color: '#fbbf24' }}>Status: AWAITING_CONFIRMATION</strong>
                  <p style={{ margin: '0.25rem 0 0', color: '#cbd5e1' }}>
                    Execution has NOT started yet. Files will not be modified until you explicitly confirm below.
                  </p>
                </div>

                {/* Permission and Execution Scope Details */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    borderRadius: '6px',
                    border: '1px solid var(--border-subtle)',
                    padding: '0.85rem 1rem',
                    marginBottom: '1rem',
                    fontSize: '0.82rem'
                  }}
                >
                  <div style={{ marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Assigned Agent:</span>{' '}
                    <strong style={{ color: '#fff' }}>Implementation Worker (Google Antigravity CLI)</strong>
                  </div>
                  <div style={{ marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Project Root:</span>{' '}
                    <code style={{ color: 'var(--accent-cyan)' }}>{previewPlan.reusedProjectRoot}</code>
                  </div>
                  <div style={{ marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Scoped Target Files:</span>{' '}
                    <code style={{ color: '#fff' }}>
                      {(previewPlan.scopedPlan?.targetFiles || []).join(', ') || 'Project root'}
                    </code>
                  </div>
                  <div style={{ marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Excluded Folders:</span>{' '}
                    <span style={{ color: '#cbd5e1' }}>All parent workspaces and unrelated folders (Strict Sandbox Root Boundary)</span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Confirmation Token:</span>{' '}
                    <code style={{ fontSize: '0.75rem' }}>{previewPlan.confirmationToken?.substring(0, 16)}...</code>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button className="btn btn-secondary" onClick={() => setPreviewPlan(null)} disabled={submitting}>
                    EDIT REQUEST
                  </button>
                  <button className="btn btn-secondary" onClick={handleCancelPreview} disabled={submitting}>
                    CANCEL
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={handleConfirmRevision}
                    disabled={submitting}
                    style={{ fontWeight: 700 }}
                  >
                    {submitting ? 'Launching Continuation...' : 'CONFIRM REVISION'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
