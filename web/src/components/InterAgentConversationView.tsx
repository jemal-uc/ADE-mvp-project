import React, { useState, useEffect, useRef } from 'react';
import type { InterAgentEvent, ArtifactDetail } from '../api';
import { fetchTaskArtifact } from '../api';

interface InterAgentConversationViewProps {
  taskId: string;
  events: InterAgentEvent[];
  isLive: boolean;
  currentStage?: string;
  onRefresh: () => void;
}

function getActiveStageDescription(stage?: string) {
  if (!stage) return null;
  const s = stage.toUpperCase();
  if (s === 'PLANNING') {
    return {
      agent: 'OpenAI Codex (Analyst)',
      text: 'Drafting task contract and defining acceptance criteria...',
      icon: '🧠',
      color: '#a855f7'
    };
  }
  if (s === 'IMPLEMENTING') {
    return {
      agent: 'Google Antigravity (Implementation Worker)',
      text: 'Modifying files and writing code in sandbox workspace...',
      icon: '⚡',
      color: '#f59e0b'
    };
  }
  if (s === 'VERIFYING') {
    return {
      agent: 'OpenAI Codex (Analyst Gate)',
      text: 'Verifying implementation alignment against task contract...',
      icon: '🔍',
      color: '#8b5cf6'
    };
  }
  if (s === 'TESTING') {
    return {
      agent: 'Orchestrator Test Harness',
      text: 'Running workspace test suite...',
      icon: '🧪',
      color: '#06b6d4'
    };
  }
  if (s === 'REVIEWING') {
    return {
      agent: 'OpenAI Codex (QA Reviewer)',
      text: 'Evaluating code diff and test evidence for technical approval...',
      icon: '🧐',
      color: '#10b981'
    };
  }
  if (s === 'NEEDS_HUMAN_REVIEW') {
    return {
      agent: 'Awaiting Human Review',
      text: 'Task revisions paused. Awaiting human inspection or approval.',
      icon: '✋',
      color: '#fbbf24'
    };
  }
  return null;
}

function getRoleInfo(role?: string | null) {
  const r = (role || 'system').toLowerCase();
  if (r.includes('user')) return { label: 'User', icon: '👤', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.15)' };
  if (r.includes('coordinator') || r.includes('orchestrator')) return { label: 'Coordinator', icon: '🎯', color: '#10b981', bg: 'rgba(16, 185, 129, 0.15)' };
  if (r.includes('analyst')) return { label: 'Analyst', icon: '🧠', color: '#a855f7', bg: 'rgba(168, 85, 247, 0.15)' };
  if (r.includes('worker') || r.includes('implement')) return { label: 'Worker', icon: '⚡', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' };
  if (r.includes('qa') || r.includes('review')) return { label: 'QA Reviewer', icon: '🔍', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.15)' };
  return { label: 'System', icon: '⚙️', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.15)' };
}

function getEventClassBadge(eventClass?: string) {
  const ec = (eventClass || 'SYSTEM_EVENT').toUpperCase();
  let color = '#38bdf8';
  if (ec.includes('USER_REQUEST') || ec.includes('USER_TASK')) color = '#3b82f6';
  else if (ec.includes('DELEGATION')) color = '#ec4899';
  else if (ec.includes('TASK_PLAN') || ec.includes('PLAN_SUBMITTED') || ec.includes('ANALYST_INSTRUCTION')) color = '#a855f7';
  else if (ec.includes('ANALYST_VERIFICATION')) color = '#8b5cf6';
  else if (ec.includes('IMPLEMENTATION_REPORT') || ec.includes('IMPLEMENTATION_SUBMITTED') || ec.includes('WORKER_RESPONSE')) color = '#f59e0b';
  else if (ec.includes('IMPLEMENTATION_PROGRESS')) color = '#d97706';
  else if (ec.includes('TOOL_ACTIVITY')) color = '#eab308';
  else if (ec.includes('TEST_RESULT')) color = '#06b6d4';
  else if (ec.includes('QA_FINDING') || ec.includes('QA_FEEDBACK')) color = '#0284c7';
  else if (ec.includes('TECHNICAL_APPROVAL') || ec.includes('APPROVED')) color = '#10b981';
  else if (ec.includes('REVISION_REQUEST')) color = '#f97316';
  else if (ec.includes('REVISION_RESPONSE')) color = '#eab308';
  else if (ec.includes('ESCALATION')) color = '#ef4444';
  else if (ec.includes('REJECTED') || ec.includes('ERROR')) color = '#ef4444';
  else if (ec.includes('SYSTEM')) color = '#64748b';
  return { label: ec, color };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function getCollaborationStatusInfo(isLive: boolean, currentStage?: string) {
  const stage = (currentStage || '').toUpperCase();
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
  if (stage === 'COMPLETED') {
    return {
      label: 'TASK COMPLETED (ARCHIVED)',
      dotColor: '#38bdf8',
      color: '#38bdf8',
      bg: 'rgba(56, 189, 248, 0.15)',
      border: 'rgba(56, 189, 248, 0.3)',
      pulse: false
    };
  }
  if (stage === 'FAILED') {
    return {
      label: 'TASK FAILED (ARCHIVED)',
      dotColor: '#ef4444',
      color: '#f87171',
      bg: 'rgba(239, 68, 68, 0.15)',
      border: 'rgba(239, 68, 68, 0.3)',
      pulse: false
    };
  }
  if (stage === 'NEEDS_HUMAN_REVIEW') {
    return {
      label: 'AWAITING HUMAN REVIEW',
      dotColor: '#f59e0b',
      color: '#fbbf24',
      bg: 'rgba(245, 158, 11, 0.15)',
      border: 'rgba(245, 158, 11, 0.3)',
      pulse: true
    };
  }
  if (stage === 'CANCELLED' || stage === 'TIMED_OUT' || stage === 'BLOCKED') {
    return {
      label: `TASK ${stage} (ARCHIVED)`,
      dotColor: '#94a3b8',
      color: '#94a3b8',
      bg: 'rgba(148, 163, 184, 0.15)',
      border: 'rgba(148, 163, 184, 0.3)',
      pulse: false
    };
  }
  return {
    label: 'COLLABORATION ROOM (IDLE)',
    dotColor: '#64748b',
    color: '#94a3b8',
    bg: 'rgba(100, 116, 139, 0.15)',
    border: 'rgba(100, 116, 139, 0.3)',
    pulse: false
  };
}

export const InterAgentConversationView: React.FC<InterAgentConversationViewProps> = ({
  taskId,
  events,
  isLive,
  currentStage,
  onRefresh
}) => {
  const activeStageDesc = getActiveStageDescription(currentStage);
  const statusInfo = getCollaborationStatusInfo(isLive, currentStage);
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [roundFilter, setRoundFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [hasNewMessages, setHasNewMessages] = useState<boolean>(false);
  const [activeArtifact, setActiveArtifact] = useState<{ id: string; name: string } | null>(null);
  const [artifactDetail, setArtifactDetail] = useState<ArtifactDetail | null>(null);
  const [artifactLoading, setArtifactLoading] = useState<boolean>(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef<number>(events.length);

  // Discover all distinct revision rounds present in events
  const rounds = Array.from(new Set(events.map((e) => e.revisionRound || 1))).sort((a, b) => a - b);

  // Filter events
  const filteredEvents = events.filter((ev) => {
    const sRole = (ev.senderRole || ev.source_agent || '').toUpperCase();
    const rRole = (ev.recipientRole || ev.target_agent || '').toUpperCase();
    const evClass = (ev.eventType || ev.event_type || '').toUpperCase();
    const round = ev.revisionRound || 1;
    const msg = (ev.content || ev.message || '').toLowerCase();
    const agentFrom = (ev.sourceAgent || ev.source_agent || '').toLowerCase();
    const agentTo = (ev.targetAgent || ev.target_agent || '').toLowerCase();

    if (roundFilter !== 'ALL') {
      if (round !== Number(roundFilter)) return false;
    }

    if (roleFilter !== 'ALL') {
      const matchRole = sRole.includes(roleFilter) || rRole.includes(roleFilter);
      if (!matchRole) return false;
    }

    if (classFilter !== 'ALL') {
      if (!evClass.includes(classFilter)) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        msg.includes(q) ||
        agentFrom.includes(q) ||
        agentTo.includes(q) ||
        evClass.toLowerCase().includes(q) ||
        (ev.decisionExplanation?.summary || '').toLowerCase().includes(q) ||
        (ev.decisionExplanation?.rationale || '').toLowerCase().includes(q);
      if (!matchSearch) return false;
    }

    return true;
  });

  // Handle scroll detection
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

  // Auto-scroll on new messages
  useEffect(() => {
    if (events.length > prevCountRef.current) {
      if (autoScroll) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      } else {
        setHasNewMessages(true);
      }
    }
    prevCountRef.current = events.length;
  }, [events, autoScroll]);

  const scrollToBottom = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    setAutoScroll(true);
    setHasNewMessages(false);
  };

  const handleOpenArtifact = async (art: { id: string; name: string }) => {
    setActiveArtifact(art);
    setArtifactLoading(true);
    setArtifactError(null);
    setCopyStatus(null);
    try {
      const detail = await fetchTaskArtifact(taskId, art.id);
      setArtifactDetail(detail);
    } catch (err: any) {
      setArtifactError(err.message || 'Failed to load artifact content.');
    } finally {
      setArtifactLoading(false);
    }
  };

  const copyArtifactContent = () => {
    if (!artifactDetail?.content) return;
    navigator.clipboard.writeText(artifactDetail.content).then(() => {
      setCopyStatus('Copied!');
      setTimeout(() => setCopyStatus(null), 2000);
    });
  };

  return (
    <div className="card" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', minHeight: '650px', position: 'relative' }}>
      {/* Collaboration Room Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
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
                  boxShadow: statusInfo.pulse ? `0 0 8px ${statusInfo.dotColor}` : 'none',
                  animation: statusInfo.pulse ? 'pulse 2s infinite' : 'none'
                }}
              />
              {statusInfo.label}
            </div>
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', margin: '0.25rem 0 0' }}>
            Observable, real-time message exchange between Coordinator, Analyst, Implementation Worker, and QA Reviewer.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            className={`btn ${autoScroll ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setAutoScroll(!autoScroll)}
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
            title={autoScroll ? 'Click to pause auto-scroll' : 'Click to resume auto-scroll'}
          >
            {autoScroll ? '⚡ Auto-scroll: ON' : '⏸ Auto-scroll: PAUSED'}
          </button>
          <button
            className="btn btn-secondary"
            onClick={onRefresh}
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '1rem', alignItems: 'center' }}>
        {/* Revision Round Filter Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', marginRight: '0.5rem' }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>Round:</span>
          <button
            className={`btn ${roundFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setRoundFilter('ALL')}
            style={{ fontSize: '0.75rem', padding: '0.2rem 0.55rem', borderRadius: '12px' }}
          >
            All Rounds ({events.length})
          </button>
          {rounds.map((r) => (
            <button
              key={r}
              className={`btn ${roundFilter === String(r) ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setRoundFilter(String(r))}
              style={{ fontSize: '0.75rem', padding: '0.2rem 0.55rem', borderRadius: '12px' }}
            >
              Round {r} {r > 1 ? '(Rev)' : ''}
            </button>
          ))}
        </div>

        {/* Role Filter */}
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
          <option value="COORDINATOR">Coordinator / Orchestrator</option>
          <option value="ANALYST">Analyst</option>
          <option value="WORKER">Worker / Implementer</option>
          <option value="QA">QA Reviewer</option>
          <option value="USER">User</option>
          <option value="SYSTEM">System</option>
        </select>

        {/* Message Type Filter */}
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          style={{
            backgroundColor: 'var(--bg-secondary)',
            color: '#fff',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.35rem 0.6rem',
            fontSize: '0.8rem'
          }}
        >
          <option value="ALL">All Message Types</option>
          <option value="TASK_PLAN">Task Plans</option>
          <option value="DELEGATION">Delegations</option>
          <option value="IMPLEMENTATION">Implementation Reports</option>
          <option value="ANALYST_VERIFICATION">Analyst Verifications</option>
          <option value="TEST_RESULT">Test Results</option>
          <option value="QA">QA Findings / Reviews</option>
          <option value="REVISION">Revision Requests</option>
          <option value="APPROVAL">Technical Approvals</option>
          <option value="ESCALATION">Escalations</option>
        </select>

        {/* Search Input */}
        <input
          type="text"
          placeholder="Search messages, rationales, agents..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            flex: 1,
            minWidth: '220px',
            backgroundColor: 'var(--bg-secondary)',
            color: '#fff',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.35rem 0.65rem',
            fontSize: '0.8rem'
          }}
        />

        {(roleFilter !== 'ALL' || classFilter !== 'ALL' || roundFilter !== 'ALL' || searchQuery) && (
          <button
            className="btn btn-secondary"
            onClick={() => {
              setRoleFilter('ALL');
              setClassFilter('ALL');
              setRoundFilter('ALL');
              setSearchQuery('');
            }}
            style={{ fontSize: '0.75rem', padding: '0.3rem 0.6rem' }}
          >
            Clear Filters
          </button>
        )}
      </div>

      {/* Message Feed Container */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: 'auto',
          maxHeight: '620px',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
          paddingRight: '0.4rem'
        }}
      >
        {filteredEvents.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '4rem 1rem', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📭</div>
            No inter-agent messages match the active filters.
          </div>
        ) : (
          (() => {
            let lastRound = 0;
            return filteredEvents.map((ev, idx) => {
              const senderRole = getRoleInfo(ev.senderRole);
              const recipientRole = getRoleInfo(ev.recipientRole);
              const badge = getEventClassBadge(ev.eventType || ev.event_type);
              const messageText = ev.content || ev.message || '';
              const roundNumber = ev.revisionRound || 1;
              const explanation = ev.decisionExplanation || ev.payload?.decisionExplanation;

              // Check if this is an Analyst Verification event
              const isVerification = (ev.eventType || ev.event_type || '').includes('ANALYST_VERIFICATION');
              const verdict = ev.payload?.verdict;

              const showRoundDivider = roundNumber > 1 && roundNumber !== lastRound;
              lastRound = roundNumber;

              return (
                <React.Fragment key={ev.sequenceNumber || ev.id || idx}>
                  {showRoundDivider && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0.75rem 0',
                        gap: '0.75rem'
                      }}
                    >
                      <div style={{ flex: 1, height: '1px', backgroundColor: 'rgba(245, 158, 11, 0.35)' }} />
                      <div
                        style={{
                          backgroundColor: 'rgba(245, 158, 11, 0.15)',
                          border: '1px solid rgba(245, 158, 11, 0.4)',
                          color: '#fbbf24',
                          padding: '0.25rem 0.75rem',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px'
                        }}
                      >
                        <span>🔄</span>
                        <span>Revision Round {roundNumber} Triggered</span>
                      </div>
                      <div style={{ flex: 1, height: '1px', backgroundColor: 'rgba(245, 158, 11, 0.35)' }} />
                    </div>
                  )}

                  <div
                    style={{
                      backgroundColor: 'var(--bg-secondary)',
                      border: `1px solid ${senderRole.color}33`,
                      borderLeft: `4px solid ${senderRole.color}`,
                      borderRadius: '8px',
                      padding: '0.9rem 1.1rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.55rem',
                      transition: 'box-shadow 0.15s ease',
                      boxShadow: '0 2px 6px rgba(0, 0, 0, 0.2)'
                    }}
                  >
                {/* Message Header Bar */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  {/* Sender & Recipient Avatars and Badges */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {/* Sequence Badge */}
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        backgroundColor: 'rgba(255, 255, 255, 0.05)',
                        padding: '0.15rem 0.4rem',
                        borderRadius: '4px'
                      }}
                    >
                      #{ev.sequenceNumber || idx + 1}
                    </span>

                    {/* Sender Pill */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        backgroundColor: senderRole.bg,
                        color: senderRole.color,
                        padding: '0.2rem 0.55rem',
                        borderRadius: '12px',
                        fontSize: '0.78rem',
                        fontWeight: 600
                      }}
                    >
                      <span>{senderRole.icon}</span>
                      <span>{senderRole.label}</span>
                      <span style={{ opacity: 0.75, fontSize: '0.72rem' }}>({ev.sourceAgent || ev.source_agent || 'orchestrator'})</span>
                    </div>

                    {/* Direction Arrow */}
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>➔</span>

                    {/* Recipient Pill */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        backgroundColor: recipientRole.bg,
                        color: recipientRole.color,
                        padding: '0.2rem 0.55rem',
                        borderRadius: '12px',
                        fontSize: '0.78rem',
                        fontWeight: 600
                      }}
                    >
                      <span>{recipientRole.icon}</span>
                      <span>{recipientRole.label}</span>
                      <span style={{ opacity: 0.75, fontSize: '0.72rem' }}>({ev.targetAgent || ev.target_agent || 'all'})</span>
                    </div>

                    {/* Round Pill */}
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor: roundNumber > 1 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                        color: roundNumber > 1 ? '#fbbf24' : '#34d399',
                        border: `1px solid ${roundNumber > 1 ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
                        padding: '0.15rem 0.5rem',
                        borderRadius: '10px'
                      }}
                    >
                      Round {roundNumber} {roundNumber > 1 ? '(Revision)' : ''}
                    </span>
                  </div>

                  {/* Message Type Badge & Timestamp */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        color: badge.color,
                        backgroundColor: `${badge.color}22`,
                        border: `1px solid ${badge.color}44`,
                        padding: '0.15rem 0.5rem',
                        borderRadius: '4px',
                        textTransform: 'uppercase'
                      }}
                    >
                      {badge.label}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {ev.createdAt ? new Date(ev.createdAt).toLocaleTimeString() : ''}
                    </span>
                  </div>
                </div>

                {/* Main Message Content */}
                <div style={{ fontSize: '0.92rem', color: '#e2e8f0', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {messageText}
                </div>

                {/* Verification Verdict Banner (Analyst Verification Gate) */}
                {isVerification && verdict && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.75rem',
                      padding: '0.6rem 0.85rem',
                      borderRadius: '6px',
                      backgroundColor:
                        verdict === 'ALIGNED'
                          ? 'rgba(16, 185, 129, 0.12)'
                          : verdict === 'MISMATCH'
                          ? 'rgba(239, 68, 68, 0.12)'
                          : 'rgba(234, 179, 8, 0.12)',
                      border: `1px solid ${
                        verdict === 'ALIGNED'
                          ? '#10b981'
                          : verdict === 'MISMATCH'
                          ? '#ef4444'
                          : '#eab308'
                      }`
                    }}
                  >
                    <span style={{ fontSize: '1.1rem' }}>
                      {verdict === 'ALIGNED' ? '✅' : verdict === 'MISMATCH' ? '❌' : '⚠️'}
                    </span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', color: verdict === 'ALIGNED' ? '#34d399' : verdict === 'MISMATCH' ? '#f87171' : '#fde047' }}>
                        Analyst Verdict: {verdict}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        {explanation?.summary || 'Independent verification completed against task contract.'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Structured Decision Explanation Card */}
                {explanation && (
                  <div
                    style={{
                      backgroundColor: 'rgba(15, 23, 42, 0.6)',
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                      borderRadius: '6px',
                      padding: '0.75rem 0.9rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--accent-blue)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        🧠 Structured Decision Explanation
                      </span>
                      {typeof explanation.confidenceScore === 'number' && (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            color: explanation.confidenceScore >= 0.8 ? '#34d399' : '#f59e0b',
                            backgroundColor: explanation.confidenceScore >= 0.8 ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                            padding: '0.15rem 0.5rem',
                            borderRadius: '10px'
                          }}
                        >
                          {(explanation.confidenceScore * 100).toFixed(0)}% Confidence
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '0.84rem', color: '#f1f5f9', fontWeight: 600 }}>
                      {explanation.summary}
                    </div>

                    {explanation.rationale && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        {explanation.rationale}
                      </div>
                    )}

                    {explanation.evidence && Array.isArray(explanation.evidence) && explanation.evidence.length > 0 && (
                      <details style={{ marginTop: '0.2rem' }}>
                        <summary style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', cursor: 'pointer', fontWeight: 600 }}>
                          View Evidence ({explanation.evidence.length} points)
                        </summary>
                        <ul style={{ margin: '0.4rem 0 0 1rem', padding: 0, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          {explanation.evidence.map((evItem: string, eIdx: number) => (
                            <li key={eIdx} style={{ marginBottom: '0.2rem' }}>{evItem}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                )}

                {/* Artifact Attachments */}
                {ev.artifactReferences && ev.artifactReferences.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>Attachments:</span>
                    {ev.artifactReferences.map((art) => (
                      <button
                        key={art.id}
                        onClick={() => handleOpenArtifact(art)}
                        style={{
                          backgroundColor: 'rgba(56, 189, 248, 0.1)',
                          border: '1px solid rgba(56, 189, 248, 0.3)',
                          borderRadius: '4px',
                          color: '#38bdf8',
                          fontSize: '0.75rem',
                          padding: '0.2rem 0.55rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          cursor: 'pointer'
                        }}
                      >
                        <span>📄</span>
                        <span>{art.name}</span>
                        {art.sizeBytes && (
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.68rem' }}>({formatBytes(art.sizeBytes)})</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                </div>
              </React.Fragment>
            );
          });
        })()
      )}

      {/* Live Active Stage Activity Indicator */}
      {isLive && activeStageDesc && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            backgroundColor: 'rgba(30, 41, 59, 0.75)',
            border: `1px solid ${activeStageDesc.color}55`,
            borderRadius: '8px',
            padding: '0.75rem 1rem',
            marginTop: '0.5rem',
            boxShadow: '0 2px 10px rgba(0, 0, 0, 0.3)'
          }}
        >
          <span style={{ fontSize: '1.25rem' }}>{activeStageDesc.icon}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: activeStageDesc.color }}>
              {activeStageDesc.agent}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {activeStageDesc.text}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: activeStageDesc.color,
                animation: 'pulse 1.4s infinite'
              }}
            />
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: activeStageDesc.color,
                animation: 'pulse 1.4s infinite 0.2s'
              }}
            />
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: activeStageDesc.color,
                animation: 'pulse 1.4s infinite 0.4s'
              }}
            />
          </div>
        </div>
      )}
      <div ref={bottomRef} />
      </div>

      {/* Floating Jump to Bottom Button if user scrolled up */}
      {hasNewMessages && (
        <button
          onClick={scrollToBottom}
          style={{
            position: 'absolute',
            bottom: '2rem',
            right: '2.5rem',
            backgroundColor: 'var(--accent-blue)',
            color: '#fff',
            border: 'none',
            borderRadius: '20px',
            padding: '0.5rem 1rem',
            fontSize: '0.82rem',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem'
          }}
        >
          <span>↓</span> New messages below (Click to scroll)
        </button>
      )}

      {/* Artifact Viewer Modal */}
      {activeArtifact && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(5, 8, 17, 0.8)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1.5rem'
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveArtifact(null);
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '850px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
              overflow: 'hidden'
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '1rem 1.25rem',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: 'var(--bg-card)'
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#fff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span>📄</span> {activeArtifact.name}
                </h3>
                {artifactDetail && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                    Type: <code>{artifactDetail.artifact.artifactType}</code> | Size: {formatBytes(artifactDetail.artifact.sizeBytes)} | MIME: {artifactDetail.artifact.mimeType}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  className="btn btn-secondary"
                  onClick={copyArtifactContent}
                  disabled={!artifactDetail?.content}
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
                >
                  {copyStatus || '📋 Copy'}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => setActiveArtifact(null)}
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
                >
                  ✕ Close
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div style={{ padding: '1.25rem', overflowY: 'auto', flex: 1, backgroundColor: '#070b14' }}>
              {artifactLoading ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
                  Loading artifact content...
                </div>
              ) : artifactError ? (
                <div style={{ color: '#ef4444', padding: '1.5rem', backgroundColor: 'rgba(239, 68, 68, 0.1)', borderRadius: '6px' }}>
                  {artifactError}
                </div>
              ) : artifactDetail ? (
                <pre
                  style={{
                    margin: 0,
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                    fontSize: '0.85rem',
                    lineHeight: 1.5,
                    color: '#e2e8f0',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word'
                  }}
                >
                  {artifactDetail.content}
                </pre>
              ) : (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center' }}>No content available.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
