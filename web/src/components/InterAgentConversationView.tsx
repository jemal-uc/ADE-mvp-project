import React, { useState, useEffect, useRef } from 'react';
import type {
  InterAgentEvent,
  TaskRecord,
  TimelineItem,
  TaskContinuationRecord
} from '../api';
import {
  fetchTaskConversation,
  sendConversationMessage,
  approveTask,
  rejectTask,
  previewRevision,
  confirmRevision,
  fetchTaskContinuations
} from '../api';

interface InterAgentConversationViewProps {
  taskId: string;
  task?: TaskRecord | null;
  events: InterAgentEvent[];
  isLive: boolean;
  currentStage?: string;
  onRefresh: () => void;
  onTaskUpdated?: (updatedTask: TaskRecord) => void;
  onNavigateTask?: (taskId: string) => void;
}

function getRoleInfo(role?: string | null) {
  const r = (role || 'system').toLowerCase();
  if (r.includes('user')) return { label: 'User', icon: '👤', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.15)' };
  if (r.includes('coordinator') || r.includes('orchestrator')) return { label: 'Coordinator', icon: '🎯', color: '#10b981', bg: 'rgba(16, 185, 129, 0.15)' };
  if (r.includes('analyst')) return { label: 'Analyst', icon: '🧠', color: '#a855f7', bg: 'rgba(168, 85, 247, 0.15)' };
  if (r.includes('worker') || r.includes('implement')) return { label: 'Worker', icon: '⚡', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' };
  if (r.includes('qa') || r.includes('review')) return { label: 'QA Reviewer', icon: '🔍', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.15)' };
  if (r.includes('human')) return { label: 'Human Reviewer', icon: '✋', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' };
  return { label: 'System', icon: '⚙️', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.15)' };
}

function getCollaborationStatusInfo(isLive: boolean, currentStage?: string, humanDisposition?: string | null) {
  const stage = (currentStage || '').toUpperCase();
  if (humanDisposition) {
    return {
      label: `HUMAN: ${humanDisposition}`,
      dotColor: '#10b981',
      color: '#34d399',
      bg: 'rgba(16, 185, 129, 0.15)',
      border: 'rgba(16, 185, 129, 0.3)',
      pulse: false
    };
  }
  if (isLive) {
    return {
      label: 'LIVE COLLABORATION',
      dotColor: '#10b981',
      color: '#34d399',
      bg: 'rgba(16, 185, 129, 0.15)',
      border: 'rgba(16, 185, 129, 0.3)',
      pulse: true
    };
  }
  if (stage === 'NEEDS_HUMAN_REVIEW') {
    return {
      label: 'REVIEW REQUIRED',
      dotColor: '#f59e0b',
      color: '#fbbf24',
      bg: 'rgba(245, 158, 11, 0.15)',
      border: 'rgba(245, 158, 11, 0.3)',
      pulse: true
    };
  }
  if (stage === 'COMPLETED') {
    return {
      label: 'COMPLETED',
      dotColor: '#38bdf8',
      color: '#38bdf8',
      bg: 'rgba(56, 189, 248, 0.15)',
      border: 'rgba(56, 189, 248, 0.3)',
      pulse: false
    };
  }
  if (stage === 'FAILED') {
    return {
      label: 'FAILED',
      dotColor: '#ef4444',
      color: '#f87171',
      bg: 'rgba(239, 68, 68, 0.15)',
      border: 'rgba(239, 68, 68, 0.3)',
      pulse: false
    };
  }
  return {
    label: stage || 'IDLE',
    dotColor: '#94a3b8',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.15)',
    border: 'rgba(148, 163, 184, 0.3)',
    pulse: false
  };
}

/**
 * Formats message text with highlighted epistemic tags: [VERIFIED], [REPORTED], [NOT_EXECUTED], [UNKNOWN].
 */
function renderFormattedContent(text: string) {
  if (!text) return null;

  const parts = text.split(/(\[(?:VERIFIED|REPORTED|NOT_EXECUTED|UNKNOWN)\])/g);

  return parts.map((part, i) => {
    if (part === '[VERIFIED]') {
      return (
        <span
          key={i}
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.2)',
            color: '#34d399',
            padding: '0.1rem 0.4rem',
            borderRadius: '4px',
            fontWeight: 700,
            fontSize: '0.85em',
            marginRight: '0.2rem'
          }}
        >
          ✓ VERIFIED
        </span>
      );
    }
    if (part === '[REPORTED]') {
      return (
        <span
          key={i}
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.2)',
            color: '#fbbf24',
            padding: '0.1rem 0.4rem',
            borderRadius: '4px',
            fontWeight: 700,
            fontSize: '0.85em',
            marginRight: '0.2rem'
          }}
        >
          ℹ REPORTED
        </span>
      );
    }
    if (part === '[NOT_EXECUTED]') {
      return (
        <span
          key={i}
          style={{
            backgroundColor: 'rgba(56, 189, 248, 0.2)',
            color: '#38bdf8',
            padding: '0.1rem 0.4rem',
            borderRadius: '4px',
            fontWeight: 700,
            fontSize: '0.85em',
            marginRight: '0.2rem'
          }}
        >
          ○ NOT EXECUTED
        </span>
      );
    }
    if (part === '[UNKNOWN]') {
      return (
        <span
          key={i}
          style={{
            backgroundColor: 'rgba(148, 163, 184, 0.2)',
            color: '#94a3b8',
            padding: '0.1rem 0.4rem',
            borderRadius: '4px',
            fontWeight: 700,
            fontSize: '0.85em',
            marginRight: '0.2rem'
          }}
        >
          ? UNKNOWN
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export const InterAgentConversationView: React.FC<InterAgentConversationViewProps> = ({
  taskId,
  task,
  events,
  isLive,
  currentStage,
  onRefresh,
  onTaskUpdated,
  onNavigateTask
}) => {
  const statusInfo = getCollaborationStatusInfo(isLive, currentStage, task?.humanDisposition);

  // Filters & State
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [hasNewMessages, setHasNewMessages] = useState<boolean>(false);

  // Chat composer state
  const [inputText, setInputText] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [composerFeedback, setComposerFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Modals state
  const [showApprovalModal, setShowApprovalModal] = useState<boolean>(false);
  const [approvalExceptions, setApprovalExceptions] = useState<string[]>([]);
  const [approvalNotes, setApprovalNotes] = useState<string>('');
  const [approvalSubmitting, setApprovalSubmitting] = useState<boolean>(false);

  const [showRevisionModal, setShowRevisionModal] = useState<boolean>(false);
  const [revisionInstructions, setRevisionInstructions] = useState<string>('');
  const [revisionPreview, setRevisionPreview] = useState<any | null>(null);
  const [revisionLoading, setRevisionLoading] = useState<boolean>(false);

  const [showRejectionModal, setShowRejectionModal] = useState<boolean>(false);
  const [rejectionNotes, setRejectionNotes] = useState<string>('');
  const [rejectionSubmitting, setRejectionSubmitting] = useState<boolean>(false);

  // Continuations lineage
  const [continuations, setContinuations] = useState<TaskContinuationRecord[]>([]);

  // Unified timeline combining inter-agent events and conversation messages
  const [unifiedTimeline, setUnifiedTimeline] = useState<TimelineItem[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prevCountRef = useRef<number>(0);

  // Load timeline & continuations on mount / taskId change
  const loadConversationData = () => {
    fetchTaskConversation(taskId)
      .then((res) => {
        setUnifiedTimeline(res.timeline || []);
      })
      .catch(() => {});

    fetchTaskContinuations(taskId)
      .then((res) => {
        setContinuations(res.continuations || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadConversationData();
    (window as any).__adeSendChatMessage = (text: string) => {
      setInputText(text);
      sendConversationMessage(taskId, text, `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
        .then((res) => {
          if (res.suggestedAction === 'REQUEST_REVISION' || res.suggestedAction === 'CONFIRM_REVISION') {
            setRevisionInstructions(text);
            if (res.continuation) {
              setRevisionPreview(res.continuation);
            }
            setShowRevisionModal(true);
          }
          loadConversationData();
          onRefresh();
        })
        .catch(() => {});
    };
    return () => {
      delete (window as any).__adeSendChatMessage;
    };
  }, [taskId]);

  // When events prop updates, refresh timeline
  useEffect(() => {
    fetchTaskConversation(taskId)
      .then((res) => {
        setUnifiedTimeline(res.timeline || []);
      })
      .catch(() => {});
  }, [events.length, taskId]);

  // Initialize approval exceptions from task unmet criteria if any
  useEffect(() => {
    if (task?.analystVerification?.criteriaEvaluations) {
      const unmet = task.analystVerification.criteriaEvaluations
        .filter((c) => !c.satisfied)
        .map((c) => `${c.criterion} (${c.evidence || 'Unsatisfied'})`);
      setApprovalExceptions(unmet);
    }
  }, [task]);

  // Auto-scroll logic
  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 60;
    if (isAtBottom) {
      setAutoScroll(true);
      setHasNewMessages(false);
    } else {
      setAutoScroll(false);
    }
  };

  useEffect(() => {
    if (unifiedTimeline.length > prevCountRef.current) {
      if (autoScroll) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      } else {
        setHasNewMessages(true);
      }
    }
    prevCountRef.current = unifiedTimeline.length;
  }, [unifiedTimeline.length, autoScroll]);

  const scrollToBottom = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    setAutoScroll(true);
    setHasNewMessages(false);
  };

  // Chat message submit
  const handleSendMessage = async () => {
    if (!inputText.trim() || isSending) return;

    const message = inputText.trim();
    setInputText('');
    setIsSending(true);
    setComposerFeedback(null);

    const idempotencyKey = `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    try {
      const res = await sendConversationMessage(taskId, message, idempotencyKey);
      if (res.suggestedAction === 'APPROVE_RESULT') {
        setShowApprovalModal(true);
      } else if (res.suggestedAction === 'REQUEST_REVISION' || res.suggestedAction === 'CONFIRM_REVISION') {
        setRevisionInstructions(message);
        if (res.continuation) {
          setRevisionPreview(res.continuation);
        }
        setShowRevisionModal(true);
      } else if (res.suggestedAction === 'REJECT_RESULT') {
        setShowRejectionModal(true);
      }

      // Refresh timeline immediately
      loadConversationData();
      onRefresh();
    } catch (err: any) {
      setComposerFeedback({
        type: 'error',
        message: err.message || 'Failed to send message.'
      });
      setInputText(message); // restore
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Quick Prompt click
  const handleQuickPrompt = (promptText: string) => {
    setInputText(promptText);
    textareaRef.current?.focus();
  };

  // Approval Submission
  const handleConfirmApproval = async () => {
    setApprovalSubmitting(true);
    try {
      const withExceptions = approvalExceptions.length > 0;
      const res = await approveTask(taskId, {
        withExceptions,
        exceptions: approvalExceptions,
        message: approvalNotes || (withExceptions ? 'Accepted with known exceptions.' : 'Approved by human reviewer.'),
        idempotencyKey: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });

      setShowApprovalModal(false);
      onTaskUpdated?.(res.task);
      loadConversationData();
      onRefresh();
    } catch (err: any) {
      alert(`Approval error: ${err.message}`);
    } finally {
      setApprovalSubmitting(false);
    }
  };

  // Rejection Submission
  const handleConfirmRejection = async () => {
    setRejectionSubmitting(true);
    try {
      const res = await rejectTask(taskId, {
        message: rejectionNotes || 'Task outcome rejected by human reviewer.',
        idempotencyKey: `rej-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });

      setShowRejectionModal(false);
      onTaskUpdated?.(res.task);
      loadConversationData();
      onRefresh();
    } catch (err: any) {
      alert(`Rejection error: ${err.message}`);
    } finally {
      setRejectionSubmitting(false);
    }
  };

  // Revision Preview
  const handlePreviewRevision = async () => {
    if (!revisionInstructions.trim()) return;
    setRevisionLoading(true);
    try {
      const preview = await previewRevision(taskId, {
        instructions: revisionInstructions.trim(),
        revisionBudget: 2
      });
      setRevisionPreview(preview);
    } catch (err: any) {
      alert(`Preview failed: ${err.message}`);
    } finally {
      setRevisionLoading(false);
    }
  };

  // Revision Confirm
  const handleConfirmRevisionExecution = async () => {
    if (!revisionPreview?.confirmationToken) return;
    setRevisionLoading(true);
    try {
      const result = await confirmRevision(taskId, revisionPreview.confirmationToken, true);
      setShowRevisionModal(false);
      setRevisionPreview(null);
      loadConversationData();
      onRefresh();
      alert(`Revision confirmed! Spawned child continuation task: ${result.childTaskId}`);
      if (result.childTaskId && onNavigateTask) {
        onNavigateTask(result.childTaskId);
      }
    } catch (err: any) {
      alert(`Confirmation failed: ${err.message}`);
    } finally {
      setRevisionLoading(false);
    }
  };

  // Filter unified timeline items
  const filteredTimeline = unifiedTimeline.filter((item) => {
    const sRole = (item.senderRole || '').toUpperCase();
    const msg = (item.content || '').toLowerCase();

    if (roleFilter !== 'ALL') {
      if (!sRole.includes(roleFilter)) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      if (!msg.includes(q) && !sRole.includes(q.toUpperCase())) return false;
    }

    return true;
  });

  const isHumanReviewRequired = (task?.status === 'NEEDS_HUMAN_REVIEW' || currentStage === 'NEEDS_HUMAN_REVIEW') && !task?.humanDisposition;

  return (
    <div className="card" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', minHeight: '750px', position: 'relative' }}>
      {/* Collaboration Room Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '1.25rem', color: '#fff', margin: 0, fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>💬</span> Multi-Agent Collaboration Room
            </h2>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '0.2rem 0.55rem',
                borderRadius: '12px',
                backgroundColor: statusInfo.bg,
                color: statusInfo.color,
                border: `1px solid ${statusInfo.border}`
              }}
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: statusInfo.dotColor,
                  boxShadow: statusInfo.pulse ? `0 0 8px ${statusInfo.dotColor}` : 'none'
                }}
              />
              {statusInfo.label}
            </div>

            {task?.analystVerification?.verdict && (
              <span
                style={{
                  fontSize: '0.72rem',
                  padding: '0.2rem 0.5rem',
                  borderRadius: '6px',
                  backgroundColor: task.analystVerification.verdict === 'ALIGNED' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                  color: task.analystVerification.verdict === 'ALIGNED' ? '#34d399' : '#f87171',
                  border: `1px solid ${task.analystVerification.verdict === 'ALIGNED' ? '#10b981' : '#ef4444'}`,
                  fontWeight: 600
                }}
              >
                Analyst Gate: {task.analystVerification.verdict}
              </span>
            )}

            {task?.humanDisposition && (
              <span
                style={{
                  fontSize: '0.72rem',
                  padding: '0.2rem 0.5rem',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(245, 158, 11, 0.2)',
                  color: '#fbbf24',
                  border: '1px solid #f59e0b',
                  fontWeight: 600
                }}
              >
                Human Disposition: {task.humanDisposition}
              </span>
            )}
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', margin: '0.25rem 0 0' }}>
            Bidirectional conversation with Coordinator. Ask questions, request revisions, or provide approvals.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            className={`btn ${autoScroll ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setAutoScroll(!autoScroll)}
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
          >
            {autoScroll ? '⚡ Auto-scroll: ON' : '⏸ Auto-scroll: OFF'}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => {
              loadConversationData();
              onRefresh();
            }}
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Task Lineage Breadcrumbs (if continuation or has children) */}
      {(task?.parentTaskId || continuations.length > 0) && (
        <div
          style={{
            padding: '0.5rem 0.75rem',
            backgroundColor: 'rgba(148, 163, 184, 0.08)',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            marginBottom: '0.85rem',
            fontSize: '0.8rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ fontWeight: 600, color: 'var(--text-muted)' }}>Task Lineage:</span>
          {task?.parentTaskId && (
            <>
              <button
                className="btn btn-secondary"
                style={{ fontSize: '0.75rem', padding: '0.15rem 0.45rem' }}
                onClick={() => onNavigateTask && onNavigateTask(task.parentTaskId!)}
              >
                ← Parent: {task.parentTaskId}
              </button>
              <span style={{ color: 'var(--text-muted)' }}>→</span>
            </>
          )}
          <span style={{ fontWeight: 700, color: '#fff' }}>Current: {taskId}</span>
          {continuations.map((cont) => (
            cont.childTaskId && (
              <React.Fragment key={cont.id}>
                <span style={{ color: 'var(--text-muted)' }}>→</span>
                <button
                  className="btn btn-secondary"
                  style={{ fontSize: '0.75rem', padding: '0.15rem 0.45rem' }}
                  onClick={() => onNavigateTask && onNavigateTask(cont.childTaskId!)}
                >
                  Child: {cont.childTaskId} ({cont.continuationType})
                </button>
              </React.Fragment>
            )
          ))}
        </div>
      )}

      {/* Prominent Human Review Alert Banner */}
      {isHumanReviewRequired && (
        <div
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid #f59e0b',
            borderRadius: '8px',
            padding: '1rem',
            marginBottom: '1rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.25rem' }}>⚠️</span>
                <h3 style={{ margin: 0, color: '#fbbf24', fontSize: '1.05rem', fontWeight: 700 }}>
                  Your review is required.
                </h3>
              </div>
              <p style={{ margin: '0.35rem 0 0', fontSize: '0.85rem', color: '#e2e8f0' }}>
                Technical Verdict:{' '}
                <strong style={{ color: task?.analystVerification?.verdict === 'ALIGNED' ? '#34d399' : '#f87171' }}>
                  {task?.analystVerification?.verdict || 'MISMATCH'}
                </strong>
                . Automated revisions completed. Please inspect the findings and select a decision.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                className="btn btn-secondary"
                onClick={() => handleQuickPrompt('Why was this task rejected and which criteria failed?')}
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
              >
                💬 Ask Agent
              </button>
              <button
                className="btn btn-warning"
                onClick={() => {
                  setRevisionInstructions('');
                  setShowRevisionModal(true);
                }}
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
              >
                ⚡ Request Revision
              </button>
              <button
                className="btn btn-primary"
                onClick={() => setShowApprovalModal(true)}
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
              >
                ✓ Approve With Exceptions
              </button>
              <button
                className="btn btn-danger"
                onClick={() => setShowRejectionModal(true)}
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
              >
                ✕ Reject Result
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Persistent Disposition Banner when decision already recorded */}
      {task?.humanDisposition && (
        <div
          style={{
            backgroundColor:
              task.humanDisposition === 'APPROVED'
                ? 'rgba(16, 185, 129, 0.12)'
                : task.humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS'
                ? 'rgba(245, 158, 11, 0.12)'
                : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${
              task.humanDisposition === 'APPROVED'
                ? '#10b981'
                : task.humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS'
                ? '#f59e0b'
                : '#ef4444'
            }`,
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            marginBottom: '1rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.2rem' }}>
                  {task.humanDisposition === 'APPROVED' ? '✅' : task.humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS' ? '⚠️' : '❌'}
                </span>
                <h3 style={{ margin: 0, color: task.humanDisposition === 'APPROVED' ? '#34d399' : task.humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS' ? '#fbbf24' : '#f87171', fontSize: '1rem', fontWeight: 700 }}>
                  Human Disposition: {task.humanDisposition}
                </h3>
              </div>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.82rem', color: '#e2e8f0' }}>
                Technical Verdict: <strong>{task.analystVerification?.verdict || 'MISMATCH'}</strong>.
                You can ask grounded questions or request follow-up revisions at any time.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                className="btn btn-secondary"
                onClick={() => handleQuickPrompt('Which tests actually ran?')}
                style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
              >
                💬 Grounded Q&A
              </button>
              <button
                className="btn btn-warning"
                onClick={() => {
                  setRevisionInstructions('');
                  setRevisionPreview(null);
                  setShowRevisionModal(true);
                }}
                style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
              >
                ⚡ Request Follow-up Revision
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.85rem', alignItems: 'center' }}>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          style={{
            backgroundColor: 'var(--bg-secondary)',
            color: '#fff',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.35rem 0.6rem',
            fontSize: '0.8rem'
          }}
        >
          <option value="ALL">All Roles</option>
          <option value="USER">User</option>
          <option value="COORDINATOR">Coordinator</option>
          <option value="ANALYST">Analyst</option>
          <option value="WORKER">Worker</option>
          <option value="REVIEWER">QA Reviewer</option>
          <option value="HUMAN">Human Reviewer</option>
          <option value="SYSTEM">System</option>
        </select>

        <input
          type="text"
          placeholder="Search conversation..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            flex: 1,
            minWidth: '200px',
            backgroundColor: 'var(--bg-secondary)',
            color: '#fff',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.35rem 0.65rem',
            fontSize: '0.8rem'
          }}
        />

        {(roleFilter !== 'ALL' || searchQuery) && (
          <button
            className="btn btn-secondary"
            onClick={() => {
              setRoleFilter('ALL');
              setSearchQuery('');
            }}
            style={{ fontSize: '0.75rem', padding: '0.3rem 0.6rem' }}
          >
            Clear Filters
          </button>
        )}
      </div>

      {/* Main Conversation Feed */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: 'auto',
          backgroundColor: '#070b14',
          borderRadius: '8px',
          padding: '1rem',
          border: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
          maxHeight: '480px'
        }}
      >
        {filteredTimeline.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '3rem 1rem' }}>
            No conversation messages match the current filter.
          </div>
        ) : (
          filteredTimeline.map((item) => {
            const roleInfo = getRoleInfo(item.senderRole);
            const isUser = item.senderType === 'USER';

            return (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignSelf: isUser ? 'flex-end' : 'flex-start',
                  maxWidth: isUser ? '85%' : '92%',
                  backgroundColor: isUser ? 'rgba(59, 130, 246, 0.12)' : 'var(--bg-secondary)',
                  border: `1px solid ${isUser ? 'rgba(59, 130, 246, 0.3)' : 'var(--border-color)'}`,
                  borderRadius: isUser ? '12px 12px 2px 12px' : '12px 12px 12px 2px',
                  padding: '0.75rem 1rem',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                }}
              >
                {/* Message Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.4rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <span style={{ fontSize: '1rem' }}>{roleInfo.icon}</span>
                    <strong style={{ fontSize: '0.82rem', color: roleInfo.color }}>
                      {roleInfo.label}
                    </strong>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      #{item.sequenceNumber}
                    </span>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    {new Date(item.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                {/* Message Content */}
                <div
                  style={{
                    fontSize: '0.88rem',
                    lineHeight: 1.55,
                    color: '#e2e8f0',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word'
                  }}
                >
                  {renderFormattedContent(item.content)}
                </div>

                {/* Rationale / Evidence if present in metadata */}
                {item.metadata?.decisionExplanation?.rationale && (
                  <div
                    style={{
                      marginTop: '0.5rem',
                      padding: '0.45rem 0.65rem',
                      backgroundColor: 'rgba(0,0,0,0.25)',
                      borderRadius: '4px',
                      fontSize: '0.78rem',
                      color: 'var(--text-muted)'
                    }}
                  >
                    <strong>Rationale:</strong> {item.metadata.decisionExplanation.rationale}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Floating scroll bottom pill */}
      {hasNewMessages && (
        <button
          className="btn btn-primary"
          onClick={scrollToBottom}
          style={{
            position: 'absolute',
            bottom: '160px',
            left: '50%',
            transform: 'translateX(-50%)',
            fontSize: '0.78rem',
            padding: '0.35rem 0.85rem',
            borderRadius: '20px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
            zIndex: 10
          }}
        >
          ↓ New messages below
        </button>
      )}

      {/* Quick Prompts Bar */}
      <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
        <button
          className="btn btn-secondary"
          onClick={() => handleQuickPrompt('Why was this task rejected?')}
          style={{ fontSize: '0.75rem', padding: '0.2rem 0.55rem', borderRadius: '12px' }}
        >
          🔍 Why was this rejected?
        </button>
        <button
          className="btn btn-secondary"
          onClick={() => handleQuickPrompt('What files were generated?')}
          style={{ fontSize: '0.75rem', padding: '0.2rem 0.55rem', borderRadius: '12px' }}
        >
          📄 What files were generated?
        </button>
        <button
          className="btn btn-secondary"
          onClick={() => handleQuickPrompt('Which tests actually ran?')}
          style={{ fontSize: '0.75rem', padding: '0.2rem 0.55rem', borderRadius: '12px' }}
        >
          🧪 Which tests ran?
        </button>
      </div>

      {/* Interactive Chat Composer */}
      <div style={{ marginTop: '0.5rem' }}>
        {composerFeedback && (
          <div
            style={{
              padding: '0.4rem 0.75rem',
              borderRadius: '6px',
              fontSize: '0.8rem',
              marginBottom: '0.4rem',
              backgroundColor: composerFeedback.type === 'error' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(56, 189, 248, 0.15)',
              color: composerFeedback.type === 'error' ? '#f87171' : '#38bdf8',
              border: `1px solid ${composerFeedback.type === 'error' ? '#ef4444' : '#38bdf8'}`
            }}
          >
            {composerFeedback.message}
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
          <textarea
            ref={textareaRef}
            rows={2}
            placeholder="Ask Coordinator a question, request a revision, or give approval... (Enter to send, Shift+Enter for newline)"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSending}
            style={{
              flex: 1,
              backgroundColor: 'var(--bg-secondary)',
              color: '#fff',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '0.6rem 0.85rem',
              fontSize: '0.88rem',
              fontFamily: 'inherit',
              resize: 'none'
            }}
          />
          <button
            className="btn btn-primary"
            onClick={handleSendMessage}
            disabled={isSending || !inputText.trim()}
            style={{ padding: '0.65rem 1.25rem', fontSize: '0.88rem', height: '58px' }}
          >
            {isSending ? 'Sending...' : 'Send ↵'}
          </button>
        </div>
      </div>

      {/* APPROVAL MODAL */}
      {showApprovalModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(5, 8, 17, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '600px',
              padding: '1.5rem',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)'
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', color: '#fff', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>✓</span> Confirm Human Approval
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
              Technical verification verdict (<strong>{task?.analystVerification?.verdict || 'MISMATCH'}</strong>) is immutable and will remain preserved.
              Your human acceptance disposition will be recorded with the exceptions noted below.
            </p>

            {approvalExceptions.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#fbbf24', display: 'block', marginBottom: '0.35rem' }}>
                  Accepted Exceptions (Known Unmet Criteria):
                </label>
                <div style={{ maxHeight: '120px', overflowY: 'auto', backgroundColor: '#070b14', padding: '0.5rem', borderRadius: '6px' }}>
                  {approvalExceptions.map((ex, idx) => (
                    <div key={idx} style={{ fontSize: '0.8rem', color: '#e2e8f0', marginBottom: '0.25rem' }}>
                      • {ex}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                Reviewer Notes / Justification:
              </label>
              <textarea
                rows={3}
                placeholder="e.g. Core functionality fully validated; accepted mobile layout nuance for separate enhancement."
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                style={{
                  width: '100%',
                  backgroundColor: '#070b14',
                  color: '#fff',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.5rem',
                  fontSize: '0.85rem'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button className="btn btn-secondary" onClick={() => setShowApprovalModal(false)} disabled={approvalSubmitting}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleConfirmApproval} disabled={approvalSubmitting}>
                {approvalSubmitting ? 'Recording...' : 'Confirm Approval'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REVISION REQUEST MODAL */}
      {showRevisionModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(5, 8, 17, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '650px',
              padding: '1.5rem',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)'
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', color: '#fff', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>⚡</span> Request Scoped Revision
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
              Resumes work on the existing project files without regenerating the workspace.
            </p>

            {!revisionPreview ? (
              <>
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                    Revision Instructions:
                  </label>
                  <textarea
                    rows={4}
                    placeholder="e.g. Fix responsive CSS layout in App.css using minmax(0, 360px) and table horizontal scrolling."
                    value={revisionInstructions}
                    onChange={(e) => setRevisionInstructions(e.target.value)}
                    style={{
                      width: '100%',
                      backgroundColor: '#070b14',
                      color: '#fff',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.5rem',
                      fontSize: '0.85rem'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button className="btn btn-secondary" onClick={() => setShowRevisionModal(false)} disabled={revisionLoading}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-warning"
                    onClick={handlePreviewRevision}
                    disabled={revisionLoading || !revisionInstructions.trim()}
                  >
                    {revisionLoading ? 'Generating Plan...' : 'Preview Revision Plan →'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid #f59e0b',
                    borderRadius: '6px',
                    padding: '0.75rem 0.85rem',
                    marginBottom: '0.85rem',
                    fontSize: '0.82rem'
                  }}
                >
                  <strong style={{ color: '#fbbf24' }}>Status: AWAITING_CONFIRMATION</strong>
                  <p style={{ margin: '0.2rem 0 0', color: '#cbd5e1' }}>
                    Execution has NOT started yet. Files will not be modified until you explicitly confirm below.
                  </p>
                </div>

                <div
                  style={{
                    backgroundColor: '#070b14',
                    padding: '0.85rem',
                    borderRadius: '6px',
                    marginBottom: '1rem',
                    fontSize: '0.82rem',
                    border: '1px solid var(--border-subtle)'
                  }}
                >
                  <div style={{ marginBottom: '0.4rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Assigned Agent:</span>{' '}
                    <strong style={{ color: '#fff' }}>Implementation Worker (Google Antigravity CLI)</strong>
                  </div>
                  <div style={{ marginBottom: '0.4rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Project Root:</span>{' '}
                    <code style={{ color: 'var(--accent-cyan)' }}>{revisionPreview.reusedProjectRoot}</code>
                  </div>
                  <div style={{ marginBottom: '0.4rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Scoped Target Files:</span>{' '}
                    <code style={{ color: '#fff' }}>
                      {revisionPreview.scopedPlan?.targetFiles?.join(', ') || 'Project root'}
                    </code>
                  </div>
                  <div style={{ marginBottom: '0.4rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Excluded Folders:</span>{' '}
                    <span style={{ color: '#cbd5e1' }}>All parent directories (Strict Workspace Boundary)</span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Confirmation Token:</span>{' '}
                    <code style={{ fontSize: '0.75rem' }}>{revisionPreview.confirmationToken?.substring(0, 16)}...</code>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button className="btn btn-secondary" onClick={() => setRevisionPreview(null)} disabled={revisionLoading}>
                    EDIT REQUEST
                  </button>
                  <button className="btn btn-secondary" onClick={() => setShowRevisionModal(false)} disabled={revisionLoading}>
                    CANCEL
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={handleConfirmRevisionExecution}
                    disabled={revisionLoading}
                    style={{ fontWeight: 700 }}
                  >
                    {revisionLoading ? 'Launching Worker...' : 'CONFIRM REVISION'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* REJECTION MODAL */}
      {showRejectionModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(5, 8, 17, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '550px',
              padding: '1.5rem',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)'
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', color: '#f87171', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span>✕</span> Reject Task Outcome
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
              Records a human rejection disposition for this task.
            </p>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                Rejection Reason:
              </label>
              <textarea
                rows={3}
                placeholder="Specify reason for rejecting this deliverable..."
                value={rejectionNotes}
                onChange={(e) => setRejectionNotes(e.target.value)}
                style={{
                  width: '100%',
                  backgroundColor: '#070b14',
                  color: '#fff',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.5rem',
                  fontSize: '0.85rem'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button className="btn btn-secondary" onClick={() => setShowRejectionModal(false)} disabled={rejectionSubmitting}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={handleConfirmRejection} disabled={rejectionSubmitting}>
                {rejectionSubmitting ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
