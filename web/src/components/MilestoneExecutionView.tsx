import React, { useState, useEffect } from 'react';
import type { TaskMilestone, TaskRecoveryPolicy } from '../api';
import {
  getTaskMilestones,
  getTaskRecoveryPolicy,
  updateTaskRecoveryPolicy,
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
      const res = await updateTaskRecoveryPolicy(taskId, {
        enabled: true,
        userAuthorized: true
      });
      setPolicy(res.policy);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert(`Failed to authorize recovery policy: ${err.message}`);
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
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-900/60 text-emerald-300 border border-emerald-600/60">PASSED</span>;
      case 'RUNNING':
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-blue-900/60 text-blue-300 border border-blue-600/60 animate-pulse">RUNNING</span>;
      case 'VERIFYING':
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-purple-900/60 text-purple-300 border border-purple-600/60 animate-pulse">VERIFYING</span>;
      case 'READY':
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-amber-900/60 text-amber-300 border border-amber-600/60">READY</span>;
      case 'FAILED':
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-red-900/60 text-red-300 border border-red-600/60">FAILED</span>;
      case 'BLOCKED':
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-orange-900/60 text-orange-300 border border-orange-600/60">BLOCKED</span>;
      default:
        return <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700">PENDING</span>;
    }
  };

  const passedCount = milestones.filter(m => m.status === 'PASSED').length;
  const progressPercent = milestones.length > 0 ? Math.round((passedCount / milestones.length) * 100) : 0;

  if (loading && milestones.length === 0) {
    return (
      <div className="p-6 text-center text-zinc-400">
        <div className="inline-block animate-spin w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full mb-2"></div>
        <p>Loading milestone telemetry...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 bg-red-950/60 border border-red-800 text-red-200 text-xs rounded-lg">
          {error}
        </div>
      )}
      {/* Overview Card */}
      <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-zinc-800">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <svg className="w-5 h-5 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
              Milestone Orchestration Progress
            </h3>
            <p className="text-sm text-zinc-400 mt-0.5">
              Phase 10.12 Evidence-driven stage decomposition and verification status
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs px-2.5 py-1 rounded-md bg-zinc-800 text-zinc-300 font-mono">
              {passedCount} / {milestones.length} Completed
            </span>
            <span className={`text-xs px-2.5 py-1 rounded-md font-mono font-bold ${
              autoStatus === 'RECOVERING' ? 'bg-amber-900/40 text-amber-300 border border-amber-600/50' :
              autoStatus === 'PAUSED' ? 'bg-zinc-800 text-zinc-400' :
              autoStatus === 'NEEDS_HUMAN_REVIEW' ? 'bg-red-900/40 text-red-300 border border-red-600/50' :
              'bg-emerald-900/40 text-emerald-300 border border-emerald-600/50'
            }`}>
              Auto-Recovery: {autoStatus}
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-zinc-400 mb-1">
            <span>Progress: {progressPercent}%</span>
            <span>{passedCount} of {milestones.length} milestones verified</span>
          </div>
          <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-500 transition-all duration-500 rounded-full"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Milestone List */}
      <div className="space-y-4">
        {milestones.length === 0 ? (
          <div className="bg-zinc-900/70 border border-dashed border-zinc-800 rounded-xl p-8 text-center text-zinc-400">
            <p>No milestone decomposition recorded for this task.</p>
            <p className="text-xs text-zinc-500 mt-1">Milestones are planned during analyst contract establishment.</p>
          </div>
        ) : (
          milestones.map((m) => {
            const isActive = m.id === activeMilestoneId;
            return (
              <div
                key={m.id}
                className={`bg-zinc-900/80 border rounded-xl p-5 transition-all ${
                  isActive
                    ? 'border-indigo-500/80 ring-1 ring-indigo-500/30 bg-zinc-900'
                    : m.status === 'PASSED'
                    ? 'border-emerald-900/50 bg-zinc-900/50'
                    : 'border-zinc-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="w-7 h-7 rounded-lg bg-zinc-800 flex items-center justify-center text-xs font-mono font-bold text-zinc-300 border border-zinc-700">
                      #{m.sequenceOrder}
                    </span>
                    <div>
                      <h4 className="font-semibold text-white text-base flex items-center gap-2">
                        {m.objective}
                        {isActive && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 uppercase tracking-wider font-bold">
                            Active
                          </span>
                        )}
                      </h4>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">{m.id}</p>
                    </div>
                  </div>
                  <div>{getStatusBadge(m.status)}</div>
                </div>

                {/* Deliverables & Confinement */}
                {m.requiredDeliverables && m.requiredDeliverables.length > 0 && (
                  <div className="mt-3.5 pt-3 border-t border-zinc-800/80">
                    <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">
                      Target Deliverables:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {m.requiredDeliverables.map((d, i) => (
                        <span key={i} className="text-xs font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                          {d}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Acceptance Criteria */}
                {m.acceptanceCriteria && m.acceptanceCriteria.length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-1">
                      Acceptance Criteria:
                    </p>
                    <ul className="list-disc list-inside text-xs text-zinc-300 space-y-0.5">
                      {m.acceptanceCriteria.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Dependencies & Failure Reason */}
                {m.dependencies && m.dependencies.length > 0 && (
                  <div className="mt-2 text-xs text-zinc-400">
                    <span className="text-zinc-500">Dependencies:</span> {m.dependencies.join(', ')}
                  </div>
                )}

                {m.failureReason && (
                  <div className="mt-3 p-2.5 rounded bg-red-950/40 border border-red-900/50 text-xs text-red-300">
                    <span className="font-semibold">Failure Rationale:</span> {m.failureReason}
                  </div>
                )}

                {/* Checkpoint Reference */}
                {m.checkpointId && (
                  <div className="mt-2 text-[11px] text-emerald-400/80 font-mono">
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
        <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-800">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <svg className="w-5 h-5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                Autonomous Self-Recovery Governance & Policy
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Pre-authorized recovery boundaries, failure classification whitelist, and circuit breaker caps
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`text-xs px-2.5 py-1 rounded-md font-semibold ${
                policy.userAuthorized ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-600/50' : 'bg-amber-900/40 text-amber-300 border border-amber-600/50'
              }`}>
                {policy.userAuthorized ? 'User Authorized' : 'Authorization Pending'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
            <div className="bg-zinc-800/50 border border-zinc-700/60 rounded-lg p-3">
              <p className="text-xs text-zinc-400">Max Recovery Attempts</p>
              <p className="text-lg font-bold text-white font-mono">{policy.maxRecoveryAttempts}</p>
            </div>
            <div className="bg-zinc-800/50 border border-zinc-700/60 rounded-lg p-3">
              <p className="text-xs text-zinc-400">Max Task Wall-Clock</p>
              <p className="text-lg font-bold text-white font-mono">{Math.round(policy.maxTotalTaskDurationMs / 60000)} mins</p>
            </div>
            <div className="bg-zinc-800/50 border border-zinc-700/60 rounded-lg p-3">
              <p className="text-xs text-zinc-400">Max Code Revisions</p>
              <p className="text-lg font-bold text-white font-mono">{policy.maxAllowedRevisions}</p>
            </div>
          </div>

          <div className="mt-4 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">Permitted Classifications:</span>{' '}
            {policy.permittedClassifications.join(', ')}
          </div>

          {/* Action Buttons */}
          <div className="mt-5 flex flex-wrap gap-2.5">
            {!policy.userAuthorized && (
              <button
                onClick={handleAuthorizePolicy}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white shadow transition-all disabled:opacity-50"
              >
                Authorize Autonomous Recovery
              </button>
            )}
            {autoStatus === 'RECOVERING' && (
              <button
                onClick={handlePause}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-700 hover:bg-amber-600 text-white shadow transition-all disabled:opacity-50"
              >
                Pause Auto-Recovery
              </button>
            )}
            {autoStatus === 'PAUSED' && (
              <button
                onClick={handleResume}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white shadow transition-all disabled:opacity-50"
              >
                Resume Auto-Recovery
              </button>
            )}
            {autoStatus !== 'CANCELED' && (
              <button
                onClick={handleCancel}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-800 hover:bg-zinc-700 text-red-300 border border-zinc-700 shadow transition-all disabled:opacity-50"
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
