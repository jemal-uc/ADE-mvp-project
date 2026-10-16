import React, { useState, useEffect, useRef } from 'react';
import type { InterAgentEvent, ArtifactDetail } from '../api';
import { fetchTaskArtifact } from '../api';

interface InterAgentConversationViewProps {
  taskId: string;
  events: InterAgentEvent[];
  isLive: boolean;
  onRefresh: () => void;
}

function getRoleInfo(role?: string | null) {
  const r = (role || 'system').toLowerCase();
  if (r.includes('user')) return { label: 'User', icon: '👤', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.15)' };
  if (r.includes('orchestrator')) return { label: 'Orchestrator', icon: '🎯', color: '#10b981', bg: 'rgba(16, 185, 129, 0.15)' };
  if (r.includes('analyst')) return { label: 'Analyst', icon: '🧠', color: '#a855f7', bg: 'rgba(168, 85, 247, 0.15)' };
  if (r.includes('worker') || r.includes('implement')) return { label: 'Worker', icon: '⚡', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' };
  if (r.includes('qa') || r.includes('review')) return { label: 'QA Reviewer', icon: '🔍', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.15)' };
  return { label: 'System', icon: '⚙️', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.15)' };
}

function getEventClassBadge(eventClass?: string) {
  const ec = (eventClass || 'SYSTEM_EVENT').toUpperCase();
  let color = '#38bdf8';
  if (ec.includes('USER_TASK')) color = '#3b82f6';
  else if (ec.includes('DELEGATION')) color = '#ec4899';
  else if (ec.includes('ANALYST_INSTRUCTION') || ec.includes('PLAN')) color = '#a855f7';
  else if (ec.includes('WORKER_RESPONSE') || ec.includes('IMPLEMENTATION')) color = '#f59e0b';
  else if (ec.includes('TOOL_ACTIVITY')) color = '#eab308';
  else if (ec.includes('TEST_RESULT')) color = '#06b6d4';
  else if (ec.includes('QA_FEEDBACK') || ec.includes('APPROVED')) color = '#10b981';
  else if (ec.includes('REVISION_REQUEST') || ec.includes('REJECTED') || ec.includes('ERROR')) color = '#ef4444';
  else if (ec.includes('SYSTEM')) color = '#64748b';
  return { label: ec, color };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const InterAgentConversationView: React.FC<InterAgentConversationViewProps> = ({
  taskId,
  events,
  isLive,
  onRefresh
}) => {
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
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

  // Filter events
  const filteredEvents = events.filter((ev) => {
    const sRole = (ev.senderRole || ev.source_agent || '').toUpperCase();
    const rRole = (ev.recipientRole || ev.target_agent || '').toUpperCase();
    const evClass = (ev.eventType || ev.event_type || '').toUpperCase();
    const stage = (ev.executionStage || '').toUpperCase();
    const msg = (ev.message || '').toLowerCase();
    const agentFrom = (ev.sourceAgent || ev.source_agent || '').toLowerCase();
    const agentTo = (ev.targetAgent || ev.target_agent || '').toLowerCase();

    if (roleFilter !== 'ALL') {
      const matchRole = sRole.includes(roleFilter) || rRole.includes(roleFilter);
      if (!matchRole) return false;
    }

    if (classFilter !== 'ALL') {
      if (!evClass.includes(classFilter)) return false;
    }

    if (stageFilter !== 'ALL') {
      if (stage !== stageFilter) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        msg.includes(q) ||
        agentFrom.includes(q) ||
        agentTo.includes(q) ||
        evClass.toLowerCase().includes(q);
      if (!matchSearch) return false;
    }

    return true;
  });

  // Handle auto-scroll
  useEffect(() => {
    if (events.length > prevCountRef.current) {
      if (autoScroll) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      } else {
        setHasNewMessages(true);
      }
    }
    prevCountRef.current = events.length;
  }, [events.length, autoScroll]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 40;
    if (isAtBottom) {
      setAutoScroll(true);
      setHasNewMessages(false);
    } else {
      setAutoScroll(false);
    }
  };

  const scrollToBottom = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    setAutoScroll(true);
    setHasNewMessages(false);
  };

  const openArtifact = async (artId: string, artName: string) => {
    setActiveArtifact({ id: artId, name: artName });
    setArtifactLoading(true);
    setArtifactError(null);
    setArtifactDetail(null);
    setCopyStatus(null);

    try {
      const detail = await fetchTaskArtifact(taskId, artId);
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
      setTimeout(() => setCopyStatus(null), 2500);
    });
  };

  return (
    <div className="card" style={{ padding: '1.25rem', position: 'relative' }}>
      {/* Header & Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem',
          borderBottom: '1px solid var(--border-color)',
          paddingBottom: '1rem',
          marginBottom: '1rem'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <h2 style={{ fontSize: '1.15rem', color: '#fff', fontWeight: 700, margin: 0 }}>
            Inter-Agent Conversation
          </h2>
          <span
            className="badge"
            style={{
              backgroundColor: isLive ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.15)',
              color: isLive ? '#34d399' : '#94a3b8',
              border: `1px solid ${isLive ? 'rgba(16, 185, 129, 0.3)' : 'rgba(148, 163, 184, 0.3)'}`
            }}
          >
            {isLive ? '● Live Stream' : '○ Recorded'}
          </span>
          <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Showing {filteredEvents.length} of {events.length} events
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            className="btn btn-secondary"
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
            onClick={onRefresh}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: '0.75rem',
          marginBottom: '1.25rem',
          backgroundColor: 'var(--bg-secondary)',
          padding: '0.85rem',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle)'
        }}
      >
        <div>
          <label style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>Role Filter</label>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            style={{ fontSize: '0.82rem', padding: '0.4rem 0.6rem' }}
          >
            <option value="ALL">All Roles</option>
            <option value="ORCHESTRATOR">Orchestrator</option>
            <option value="ANALYST">Analyst</option>
            <option value="WORKER">Worker</option>
            <option value="QA">QA Reviewer</option>
            <option value="SYSTEM">System</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>Event Class</label>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            style={{ fontSize: '0.82rem', padding: '0.4rem 0.6rem' }}
          >
            <option value="ALL">All Event Classes</option>
            <option value="USER_TASK">User Task</option>
            <option value="DELEGATION">Delegation</option>
            <option value="ANALYST_INSTRUCTION">Analyst Instruction</option>
            <option value="WORKER_RESPONSE">Worker Response</option>
            <option value="TOOL_ACTIVITY">Tool Activity</option>
            <option value="TEST_RESULT">Test Result</option>
            <option value="QA_FEEDBACK">QA Feedback</option>
            <option value="REVISION_REQUEST">Revision Request</option>
            <option value="SYSTEM_EVENT">System Event</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>Stage</label>
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            style={{ fontSize: '0.82rem', padding: '0.4rem 0.6rem' }}
          >
            <option value="ALL">All Stages</option>
            <option value="PLANNING">Planning</option>
            <option value="IMPLEMENTING">Implementing</option>
            <option value="TESTING">Testing</option>
            <option value="REVIEWING">Reviewing</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: '0.75rem', marginBottom: '0.25rem' }}>Search Messages</label>
          <input
            type="text"
            placeholder="Search text, agent, type..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ fontSize: '0.82rem', padding: '0.4rem 0.6rem' }}
          />
        </div>
      </div>

      {/* Main Conversation Stream */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={{
          maxHeight: '620px',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          paddingRight: '0.5rem'
        }}
      >
        {filteredEvents.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '3rem 1rem' }}>
            No communication events match the selected filters.
          </div>
        ) : (
          filteredEvents.map((ev) => {
            const seqNum = ev.sequenceNumber || ev.id;
            const senderRoleInfo = getRoleInfo(ev.senderRole || ev.source_agent);
            const recipientRoleInfo = getRoleInfo(ev.recipientRole || ev.target_agent);
            const classBadge = getEventClassBadge(ev.eventType || ev.event_type);
            const timestamp = ev.createdAt || ev.created_at;
            const timeStr = timestamp ? new Date(timestamp).toLocaleTimeString() : '—';
            const dateStr = timestamp ? new Date(timestamp).toLocaleDateString() : '';

            let parsedPayload = ev.payload;
            if (typeof ev.payload === 'string') {
              try {
                parsedPayload = JSON.parse(ev.payload);
              } catch {
                parsedPayload = ev.payload;
              }
            }

            return (
              <div
                key={seqNum}
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  border: `1px solid ${senderRoleInfo.color}33`,
                  borderLeft: `4px solid ${senderRoleInfo.color}`,
                  borderRadius: '8px',
                  padding: '1rem 1.15rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                }}
              >
                {/* Message Header Bar */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    borderBottom: '1px solid var(--border-subtle)',
                    paddingBottom: '0.5rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        backgroundColor: '#050811',
                        color: 'var(--accent-cyan)',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '0.15rem 0.45rem',
                        borderRadius: '4px',
                        border: '1px solid var(--border-color)',
                        fontFamily: 'monospace'
                      }}
                    >
                      #{seqNum}
                    </span>

                    {/* Sender -> Recipient */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}>
                      <span
                        style={{
                          backgroundColor: senderRoleInfo.bg,
                          color: senderRoleInfo.color,
                          padding: '0.15rem 0.45rem',
                          borderRadius: '4px',
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem'
                        }}
                      >
                        {senderRoleInfo.icon} {senderRoleInfo.label}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>→</span>
                      <span
                        style={{
                          backgroundColor: recipientRoleInfo.bg,
                          color: recipientRoleInfo.color,
                          padding: '0.15rem 0.45rem',
                          borderRadius: '4px',
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem'
                        }}
                      >
                        {recipientRoleInfo.icon} {recipientRoleInfo.label}
                      </span>
                    </div>

                    {/* Event Class Badge */}
                    <span
                      className="badge"
                      style={{
                        backgroundColor: `${classBadge.color}1a`,
                        color: classBadge.color,
                        border: `1px solid ${classBadge.color}44`,
                        fontSize: '0.68rem'
                      }}
                    >
                      {classBadge.label}
                    </span>

                    {/* Stage Badge */}
                    {ev.executionStage && (
                      <span
                        className="badge"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-secondary)',
                          border: '1px solid var(--border-color)',
                          fontSize: '0.68rem'
                        }}
                      >
                        {ev.executionStage}
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {timeStr} <span style={{ opacity: 0.6 }}>({dateStr})</span>
                  </div>
                </div>

                {/* Primary Message Content */}
                <div style={{ color: '#fff', fontSize: '0.92rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                  {ev.message || (typeof parsedPayload === 'string' ? parsedPayload : (parsedPayload?.summary || parsedPayload?.description || parsedPayload?.message || `${classBadge.label} event from ${senderRoleInfo.label}`))}
                </div>

                {/* Artifact References Chips */}
                {ev.artifactReferences && ev.artifactReferences.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Artifacts:
                    </span>
                    {ev.artifactReferences.map((art) => (
                      <button
                        key={art.id}
                        onClick={() => openArtifact(art.id, art.name)}
                        style={{
                          backgroundColor: '#0c4a6e',
                          color: '#38bdf8',
                          border: '1px solid #0284c7',
                          borderRadius: '5px',
                          padding: '0.25rem 0.6rem',
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <span>📄</span>
                        <strong>{art.name}</strong>
                        {art.sizeBytes !== undefined && (
                          <span style={{ opacity: 0.7, fontSize: '0.7rem' }}>({formatBytes(art.sizeBytes)})</span>
                        )}
                        <span style={{ fontSize: '0.7rem' }}>🔍 View</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Technical Causation & Collapsible Payload Drawer */}
                <details style={{ marginTop: '0.25rem' }}>
                  <summary style={{ fontSize: '0.75rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                    Technical Details & Payload
                  </summary>
                  <div
                    style={{
                      marginTop: '0.5rem',
                      padding: '0.75rem',
                      backgroundColor: '#050811',
                      borderRadius: '6px',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '0.78rem'
                    }}
                  >
                    <div style={{ display: 'flex', gap: '1.5rem', marginBottom: '0.5rem', color: 'var(--text-secondary)' }}>
                      <div>
                        Agent ID:{' '}
                        <code style={{ color: 'var(--accent-cyan)' }}>
                          {ev.sourceAgent || ev.source_agent || 'unknown'}
                        </code>
                      </div>
                      {ev.correlationId && (
                        <div>
                          Correlation ID: <code style={{ color: '#94a3b8' }}>{ev.correlationId}</code>
                        </div>
                      )}
                      {ev.causationId && (
                        <div>
                          Causation ID: <code style={{ color: '#94a3b8' }}>{ev.causationId}</code>
                        </div>
                      )}
                    </div>
                    {parsedPayload && (
                      <pre
                        style={{
                          margin: 0,
                          padding: '0.5rem',
                          backgroundColor: '#080d1a',
                          borderRadius: '4px',
                          color: '#94a3b8',
                          maxHeight: '180px',
                          overflowY: 'auto'
                        }}
                      >
                        {typeof parsedPayload === 'object' ? JSON.stringify(parsedPayload, null, 2) : String(parsedPayload)}
                      </pre>
                    )}
                  </div>
                </details>
              </div>
            );
          })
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
          <span>↓</span> New messages received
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
