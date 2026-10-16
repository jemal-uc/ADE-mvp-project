import React, { useState, useEffect } from 'react';
import type { AgentInfo } from '../api';
import { updateAgentRoles, fetchAgents } from '../api';

interface AgentRegistryViewProps {
  agents: AgentInfo[];
  currentRoles: Record<string, string>;
  onRolesUpdated: (roles: Record<string, string>) => void;
  onRefresh?: () => Promise<void>;
  loading?: boolean;
  fetchError?: string | null;
}

export const AgentRegistryView: React.FC<AgentRegistryViewProps> = ({
  agents: initialAgents,
  currentRoles,
  onRolesUpdated,
  onRefresh,
  loading: initialLoading = false,
  fetchError: initialFetchError = null
}) => {
  const [agents, setAgents] = useState<AgentInfo[]>(initialAgents || []);
  const [loading, setLoading] = useState<boolean>(initialLoading);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialFetchError);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const [assignedRoles, setAssignedRoles] = useState<Record<string, string>>({
    orchestrator: currentRoles.orchestrator || 'codex',
    analyst: currentRoles.analyst || 'codex',
    implementer: currentRoles.implementer || 'antigravity',
    reviewer: currentRoles.reviewer || 'codex'
  });

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Sync props when parent updates
  useEffect(() => {
    if (initialAgents && initialAgents.length > 0) {
      setAgents(initialAgents);
      setErrorMsg(null);
    }
  }, [initialAgents]);

  useEffect(() => {
    setAssignedRoles({
      orchestrator: currentRoles.orchestrator || 'codex',
      analyst: currentRoles.analyst || 'codex',
      implementer: currentRoles.implementer || 'antigravity',
      reviewer: currentRoles.reviewer || 'codex'
    });
  }, [currentRoles]);

  // If agents prop is empty on mount, attempt self-fetch to avoid blank page
  useEffect(() => {
    if (agents.length === 0 && !loading) {
      handleManualRefresh();
    }
  }, []);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      if (onRefresh) {
        await onRefresh();
      } else {
        const res = await fetchAgents();
        setAgents(res.agents || []);
        onRolesUpdated(res.currentRoles || assignedRoles);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to communicate with agent registry API.');
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  };

  // Validate assignments only when agents list is populated
  const validationErrors: string[] = [];
  if (agents.length > 0) {
    for (const [role, agentId] of Object.entries(assignedRoles)) {
      const agent = agents.find((a) => a.id === agentId);
      if (!agent) {
        validationErrors.push(`Unknown agent "${agentId}" for role "${role}".`);
      } else if (!agent.supportedRoles || !agent.supportedRoles.includes(role)) {
        validationErrors.push(
          `Agent "${agent.name || agentId}" does not support role "${role}". Supported roles: ${(agent.supportedRoles || []).join(', ') || 'none'}.`
        );
      }
    }
  }

  const handleRoleChange = (role: string, agentId: string) => {
    setAssignedRoles((prev) => ({ ...prev, [role]: agentId }));
    setSaveSuccess(false);
    setErrorMsg(null);
  };

  const handleSave = async () => {
    if (validationErrors.length > 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await updateAgentRoles(assignedRoles);
      if (res.success) {
        setSaveSuccess(true);
        onRolesUpdated(res.currentRoles);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update roles.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Dynamic Agent Registry</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Inspect registered agent adapters, verify capabilities, and configure multi-agent role topology.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          onClick={handleManualRefresh}
          disabled={refreshing || loading}
        >
          {refreshing ? 'Refreshing...' : '↻ Refresh Agents'}
        </button>
      </div>

      {saveSuccess && (
        <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#34d399', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✓ Agent role topology updated and persisted in local SQLite successfully.
        </div>
      )}

      {errorMsg && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <strong>Registry Error:</strong> {errorMsg}
          </div>
          <button className="btn btn-secondary" style={{ fontSize: '0.8rem', padding: '0.3rem 0.8rem' }} onClick={handleManualRefresh}>
            Retry
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && agents.length === 0 && (
        <div className="card" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ fontSize: '1.2rem', marginBottom: '0.5rem', color: 'var(--accent-cyan)' }}>● Querying Agent Registry...</div>
          <p>Verifying CLI binary readiness and capabilities for OpenAI Codex and Google Antigravity.</p>
        </div>
      )}

      {/* Empty State */}
      {!loading && agents.length === 0 && !errorMsg && (
        <div className="card" style={{ padding: '3rem', textAlign: 'center' }}>
          <h3 style={{ color: '#fff', marginBottom: '0.5rem' }}>No Agents Registered</h3>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
            No agent adapters responded from the dynamic registry. Please ensure the local orchestrator daemon is running.
          </p>
          <button className="btn btn-primary" onClick={handleManualRefresh} disabled={refreshing}>
            {refreshing ? 'Checking...' : '↻ Retry Discovery'}
          </button>
        </div>
      )}

      {/* Loaded Agent Grid */}
      {agents.length > 0 && (
        <>
          <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>
            Registered Agent Adapters ({agents.length})
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
            {agents.map((agent) => {
              const isReady = agent.ready ?? agent.readiness?.ready ?? false;
              const version = agent.version || agent.readiness?.version || 'N/A';
              const model = agent.model || 'Standard';
              const provider = agent.provider || (agent.id === 'codex' ? 'OpenAI' : 'Google');
              const cliPath = agent.cliPath || agent.executable || 'N/A';
              const capabilities = agent.capabilities || [];
              const supportedRoles = agent.supportedRoles || [];
              const assignedRoles = agent.assignedRoles || [];
              const lastExec = agent.lastExecution;

              return (
                <div key={agent.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '1.2rem' }}>{agent.id === 'codex' ? '🤖' : '⚡'}</span>
                      <div>
                        <strong style={{ fontSize: '1.05rem', color: '#fff' }}>{agent.name || agent.id}</strong>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Provider: {provider}</div>
                      </div>
                    </div>
                    <span className={`badge ${isReady ? 'badge-completed' : 'badge-failed'}`}>
                      {isReady ? 'ONLINE / READY' : 'OFFLINE'}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                    <div>Model: <strong style={{ color: '#fff' }}>{model}</strong></div>
                    <div>Version: <span style={{ color: '#e2e8f0' }}>{version}</span></div>
                    <div style={{ marginTop: '0.25rem' }}>
                      Detection: <span style={{ color: agent.executableExists !== false ? 'var(--status-success)' : 'var(--status-error)' }}>
                        {agent.executableExists !== false ? '✓ Binary Verified' : '✗ Binary Missing'}
                      </span>
                    </div>
                    <div style={{ marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Binary: <code>{cliPath}</code>
                    </div>
                  </div>

                  {/* Assigned Roles Banner */}
                  <div style={{ marginBottom: '0.75rem', padding: '0.45rem 0.65rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)', fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Assignments:</span>{' '}
                    {assignedRoles.length > 0 ? (
                      <strong style={{ color: 'var(--accent-cyan)' }}>
                        {assignedRoles.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(', ')}
                      </strong>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>None</span>
                    )}
                  </div>

                  {/* Capabilities */}
                  <div style={{ marginBottom: '0.75rem' }}>
                    <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '0.3rem' }}>
                      Capabilities
                    </div>
                    <div className="caps-list">
                      {capabilities.length > 0 ? (
                        capabilities.map((c) => (
                          <span key={c} className="cap-tag">{c}</span>
                        ))
                      ) : (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Standard</span>
                      )}
                    </div>
                  </div>

                  {/* Supported Roles */}
                  <div style={{ marginBottom: '0.75rem' }}>
                    <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '0.3rem' }}>
                      Supported Roles
                    </div>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      {supportedRoles.map((r) => (
                        <span key={r} className="badge" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', fontSize: '0.68rem' }}>
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Last Execution Info */}
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.5rem', marginTop: '0.5rem' }}>
                    <span>Last Execution: </span>
                    {lastExec ? (
                      <span style={{ color: 'var(--text-secondary)' }}>
                        <code>{lastExec.taskId}</code> (<strong>{lastExec.status}</strong>)
                      </span>
                    ) : (
                      <span>No recorded task runs</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Role Assignment Configuration */}
          <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>Configure Agent Roles</h2>
          <div className="card" style={{ maxWidth: '750px', padding: '1.5rem' }}>
            {validationErrors.length > 0 && (
              <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.85rem 1rem', borderRadius: '6px', marginBottom: '1.25rem', fontSize: '0.88rem' }}>
                <strong>Incompatible Role Assignment:</strong>
                <ul style={{ marginLeft: '1.25rem', marginTop: '0.35rem' }}>
                  {validationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="form-group">
              <label>Primary Orchestrator Role</label>
              <select
                value={assignedRoles.orchestrator}
                onChange={(e) => handleRoleChange('orchestrator', e.target.value)}
              >
                {agents.map((a) => {
                  const compatible = a.supportedRoles?.includes('orchestrator');
                  return (
                    <option key={a.id} value={a.id} disabled={!compatible}>
                      {a.name || a.id} {!compatible ? '(Unsupported: cannot orchestrate)' : ''}
                    </option>
                  );
                })}
              </select>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                Coordinates the overall task execution lifecycle and error recovery.
              </div>
            </div>

            <div className="form-group">
              <label>System Analyst Role (Planning)</label>
              <select
                value={assignedRoles.analyst}
                onChange={(e) => handleRoleChange('analyst', e.target.value)}
              >
                {agents.map((a) => {
                  const compatible = a.supportedRoles?.includes('analyst');
                  return (
                    <option key={a.id} value={a.id} disabled={!compatible}>
                      {a.name || a.id} {!compatible ? '(Unsupported: cannot act as analyst)' : ''}
                    </option>
                  );
                })}
              </select>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                Analyzes requirements, inspects target repo, and defines discrete acceptance criteria.
              </div>
            </div>

            <div className="form-group">
              <label>Implementation Worker Role (Code Modification)</label>
              <select
                value={assignedRoles.implementer}
                onChange={(e) => handleRoleChange('implementer', e.target.value)}
              >
                {agents.map((a) => {
                  const compatible = a.supportedRoles?.includes('implementer');
                  return (
                    <option key={a.id} value={a.id} disabled={!compatible}>
                      {a.name || a.id} {!compatible ? '(Unsupported: cannot implement code)' : ''}
                    </option>
                  );
                })}
              </select>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                Executes autonomous code modifications inside the isolated sandbox.
              </div>
            </div>

            <div className="form-group">
              <label>Reviewer / QA Role (Independent Verification)</label>
              <select
                value={assignedRoles.reviewer}
                onChange={(e) => handleRoleChange('reviewer', e.target.value)}
              >
                {agents.map((a) => {
                  const compatible = a.supportedRoles?.includes('reviewer');
                  return (
                    <option key={a.id} value={a.id} disabled={!compatible}>
                      {a.name || a.id} {!compatible ? '(Unsupported: cannot act as reviewer)' : ''}
                    </option>
                  );
                })}
              </select>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                Evaluates Git diff against criteria and test evidence to issue final verdict.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
              <button
                className="btn btn-primary"
                onClick={handleSave}
                disabled={saving || validationErrors.length > 0}
                style={{ minWidth: '180px' }}
              >
                {saving ? 'Saving...' : 'Save Role Topology'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
