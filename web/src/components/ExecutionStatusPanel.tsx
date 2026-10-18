import React from 'react';
import type { TaskRecord } from '../api';

interface ExecutionStatusPanelProps {
  taskId: string;
  task: TaskRecord | null;
  events?: any[];
  continuations?: any[];
  onRefresh: () => void;
  onNavigateTask?: (taskId: string) => void;
  onCancelTask?: () => void;
}

export const ExecutionStatusPanel: React.FC<ExecutionStatusPanelProps> = ({
  taskId,
  task,
  events = [],
  continuations = [],
  onRefresh,
  onNavigateTask,
  onCancelTask
}) => {
  if (!task) return null;

  // Derive operational stage badge
  const pendingContinuation = continuations.find(
    (c) => c.status === 'PENDING_CONFIRMATION' || c.status === 'AWAITING_CONFIRMATION'
  );

  let stageLabel = task.status;
  let stageColor = 'var(--text-muted)';
  let stageBg = 'var(--bg-secondary)';
  let stageBorder = 'var(--border-subtle)';
  let isPulsing = false;

  if (pendingContinuation) {
    stageLabel = 'Awaiting your confirmation';
    stageColor = '#fbbf24';
    stageBg = 'rgba(245, 158, 11, 0.15)';
    stageBorder = '#f59e0b';
    isPulsing = true;
  } else if (task.status === 'NEEDS_HUMAN_REVIEW') {
    if (task.humanDisposition === 'ACCEPTED_WITH_EXCEPTIONS') {
      stageLabel = 'Accepted with exceptions';
      stageColor = '#fbbf24';
      stageBg = 'rgba(245, 158, 11, 0.15)';
      stageBorder = '#f59e0b';
    } else if (task.humanDisposition === 'APPROVED') {
      stageLabel = 'Approved by reviewer';
      stageColor = '#34d399';
      stageBg = 'rgba(16, 185, 129, 0.15)';
      stageBorder = '#10b981';
    } else if (task.humanDisposition === 'REJECTED') {
      stageLabel = 'Rejected by reviewer';
      stageColor = '#f87171';
      stageBg = 'rgba(239, 68, 68, 0.15)';
      stageBorder = '#ef4444';
    } else {
      stageLabel = 'Review required';
      stageColor = '#f59e0b';
      stageBg = 'rgba(245, 158, 11, 0.2)';
      stageBorder = '#f59e0b';
      isPulsing = true;
    }
  } else if (task.status === 'COMPLETED') {
    if (task.verificationAssessment && !task.verificationAssessment.isConsistent) {
      stageLabel = 'Completed (Verification Inconsistent)';
      stageColor = '#fbbf24';
      stageBg = 'rgba(245, 158, 11, 0.15)';
      stageBorder = '#f59e0b';
    } else {
      stageLabel = 'Completed and verified';
      stageColor = '#34d399';
      stageBg = 'rgba(16, 185, 129, 0.15)';
      stageBorder = '#10b981';
    }
  } else if (task.status === 'IMPLEMENTING') {
    stageLabel = 'Worker implementing';
    stageColor = '#38bdf8';
    stageBg = 'rgba(56, 189, 248, 0.15)';
    stageBorder = '#0284c7';
    isPulsing = true;
  } else if (task.status === 'PLANNING') {
    stageLabel = 'Analyst planning';
    stageColor = '#22d3ee';
    stageBg = 'rgba(34, 211, 238, 0.15)';
    stageBorder = '#06b6d4';
    isPulsing = true;
  } else if (task.status === 'VERIFYING') {
    stageLabel = 'Analyst verification gate';
    stageColor = '#a78bfa';
    stageBg = 'rgba(167, 139, 250, 0.15)';
    stageBorder = '#8b5cf6';
    isPulsing = true;
  } else if (task.status === 'TESTING') {
    stageLabel = 'Automated test harness';
    stageColor = '#c084fc';
    stageBg = 'rgba(192, 132, 252, 0.15)';
    stageBorder = '#a855f7';
    isPulsing = true;
  } else if (task.status === 'TIMED_OUT') {
    stageLabel = 'Execution timed out';
    stageColor = '#f97316';
    stageBg = 'rgba(249, 115, 22, 0.15)';
    stageBorder = '#ea580c';
  } else if (task.status === 'RESUMING') {
    stageLabel = 'Worker resuming execution';
    stageColor = '#38bdf8';
    stageBg = 'rgba(56, 189, 248, 0.15)';
    stageBorder = '#0284c7';
    isPulsing = true;
  } else if (task.status === 'FAILED') {
    stageLabel = 'Execution failed';
    stageColor = '#f87171';
    stageBg = 'rgba(239, 68, 68, 0.15)';
    stageBorder = '#ef4444';
  } else if (task.status === 'CANCELLED') {
    stageLabel = 'Task cancelled';
    stageColor = '#94a3b8';
    stageBg = 'rgba(148, 163, 184, 0.15)';
    stageBorder = '#64748b';
  }

  // Active Agent details
  let activeAgentText = 'Coordinator (OpenAI Codex CLI)';
  let activeProviderCli = 'OpenAI Codex CLI (o3-mini)';
  if (task.status === 'IMPLEMENTING') {
    activeAgentText = 'Implementation Worker (Google Antigravity CLI)';
    activeProviderCli = 'Google Antigravity CLI (gemini-2.5-pro)';
  } else if (task.status === 'PLANNING' || task.status === 'VERIFYING') {
    activeAgentText = 'Software Analyst (OpenAI Codex CLI)';
    activeProviderCli = 'OpenAI Codex CLI (o3-mini)';
  } else if (task.status === 'TESTING' || task.status === 'REVIEWING') {
    activeAgentText = 'QA Specialist (OpenAI Codex CLI)';
    activeProviderCli = 'OpenAI Codex CLI (o3-mini)';
  }

  // Last verified action
  let lastVerifiedAction = 'Task initialized and queued.';
  if (task.verificationAssessment && !task.verificationAssessment.isConsistent) {
    lastVerifiedAction = `Verification Inconsistent: ${task.verificationAssessment.failureReason || task.verificationAssessment.gateStatus || 'Tests reported failure'} (${task.verificationAssessment.actionRequired})`;
  } else if (task.analystVerification?.verdict) {
    lastVerifiedAction = `Analyst Gate: ${task.analystVerification.verdict} (${task.analystVerification.decisionExplanation?.summary || 'Verification completed'})`;
  } else if (task.testResults) {
    const testStatus = (task.testResults as any).status || (task.testResults.passed ? 'PASSED' : 'FAILED');
    lastVerifiedAction = `Test Suite: ${testStatus} (Exit: ${task.testResults.exitCode ?? 'N/A'})`;
  } else if (events.length > 0) {
    const lastEv = events[events.length - 1];
    lastVerifiedAction = `[${lastEv.stage || 'STAGE'}] ${lastEv.message || ''}`;
  }

  // Files count
  const targetFilesCount = task.contract?.targetFiles?.length || 0;
  const artifactCount = task.artifactManifest?.artifacts?.length || (task.gitDiff ? 1 : 0);

  // Timestamps
  const startedAtStr = task.createdAt ? new Date(task.createdAt).toLocaleTimeString() : '—';
  const lastActivityStr = events.length > 0 && events[events.length - 1].timestamp
    ? new Date(events[events.length - 1].timestamp).toLocaleTimeString()
    : (task.updatedAt ? new Date(task.updatedAt).toLocaleTimeString() : '—');

  const elapsedSec = task.durationMs ? (task.durationMs / 1000).toFixed(1) : '—';
  const isTerminal = ['COMPLETED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'NEEDS_HUMAN_REVIEW'].includes(task.status);

  return (
    <div
      className="card"
      style={{
        padding: '1rem 1.25rem',
        marginBottom: '1.25rem',
        backgroundColor: '#0c1220',
        border: '1px solid var(--border-color)',
        borderRadius: '8px',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '1rem', fontWeight: 700, color: '#fff' }}>
            Operational Status
          </span>

          {/* Operational Stage Badge */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.25rem 0.65rem',
              borderRadius: '9999px',
              backgroundColor: stageBg,
              color: stageColor,
              border: `1px solid ${stageBorder}`,
              fontSize: '0.78rem',
              fontWeight: 700,
              letterSpacing: '0.02em',
              textTransform: 'uppercase'
            }}
          >
            <span
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                backgroundColor: stageColor,
                boxShadow: isPulsing ? `0 0 8px ${stageColor}` : 'none'
              }}
            />
            {stageLabel}
          </div>

          {task.parentTaskId && (
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              (Continuation of{' '}
              <button
                className="btn btn-secondary"
                style={{ fontSize: '0.72rem', padding: '0.1rem 0.4rem', marginLeft: '0.2rem' }}
                onClick={() => onNavigateTask?.(task.parentTaskId!)}
              >
                {task.parentTaskId}
              </button>
              )
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            className="btn btn-secondary"
            onClick={onRefresh}
            style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
            title="Refresh operational telemetry"
          >
            ↻ Refresh Telemetry
          </button>
          {!isTerminal && onCancelTask && (
            <button
              className="btn btn-danger"
              onClick={onCancelTask}
              style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
            >
              ⏹ Safe Cancel
            </button>
          )}
        </div>
      </div>

      {/* Grid of Key Execution Metrics */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '0.85rem',
          backgroundColor: 'var(--bg-secondary)',
          padding: '0.85rem',
          borderRadius: '6px',
          border: '1px solid var(--border-subtle)',
          fontSize: '0.82rem'
        }}
      >
        <div>
          <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 600 }}>
            Active Agent & Role
          </span>
          <span style={{ color: '#fff', fontWeight: 600 }}>{activeAgentText}</span>
        </div>

        <div>
          <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 600 }}>
            Active Provider CLI
          </span>
          <span style={{ color: 'var(--accent-cyan)', fontFamily: 'monospace' }}>{activeProviderCli}</span>
        </div>

        <div>
          <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 600 }}>
            Timing & Duration
          </span>
          <span style={{ color: '#fff' }}>
            Started: {startedAtStr} | Last: {lastActivityStr} ({elapsedSec}s)
          </span>
        </div>

        <div>
          <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 600 }}>
            Files Affected
          </span>
          <span style={{ color: '#fff' }}>
            {targetFilesCount} target files / {artifactCount} deliverable(s)
          </span>
        </div>
      </div>

      {/* Last Verified Action Banner */}
      <div style={{ marginTop: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem' }}>
        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Last Verified Action:</span>
        <span style={{ color: '#e2e8f0', fontFamily: 'monospace' }}>{lastVerifiedAction}</span>
      </div>

      {/* Linked Task Lineage Breadcrumbs */}
      {(task.parentTaskId || continuations.length > 0) && (
        <div
          style={{
            marginTop: '0.65rem',
            paddingTop: '0.65rem',
            borderTop: '1px dashed var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.78rem',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Task Lineage:</span>
          {task.parentTaskId && (
            <>
              <button
                className="btn btn-secondary"
                style={{ fontSize: '0.72rem', padding: '0.15rem 0.45rem' }}
                onClick={() => onNavigateTask?.(task.parentTaskId!)}
              >
                ← Parent: {task.parentTaskId}
              </button>
              <span style={{ color: 'var(--text-muted)' }}>→</span>
            </>
          )}
          <span style={{ fontWeight: 700, color: 'var(--accent-cyan)' }}>Current: {taskId}</span>
          {continuations.map((cont) => (
            cont.childTaskId && (
              <React.Fragment key={cont.id}>
                <span style={{ color: 'var(--text-muted)' }}>→</span>
                <button
                  className="btn btn-secondary"
                  style={{ fontSize: '0.72rem', padding: '0.15rem 0.45rem' }}
                  onClick={() => onNavigateTask?.(cont.childTaskId!)}
                >
                  Child: {cont.childTaskId} ({cont.continuationType}) [Status: {cont.status}]
                </button>
              </React.Fragment>
            )
          ))}
        </div>
      )}
    </div>
  );
};
