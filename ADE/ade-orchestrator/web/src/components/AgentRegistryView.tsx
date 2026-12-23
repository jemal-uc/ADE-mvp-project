import React, { useState, useEffect } from 'react';
import type { AgentInfo, ProviderInfo, ModelInfo } from '../api';
import {
  updateAgentRoles,
  fetchAgents,
  fetchProviders,
  createProvider,
  testProviderConnection,
  updateProviderCredentials,
  deleteProvider,
  fetchProviderModels,
  refreshProviderModels,
  createAgent,
  deleteAgent
} from '../api';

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
  const [activeSubTab, setActiveSubTab] = useState<'agents' | 'providers' | 'new-agent'>('agents');
  const [agents, setAgents] = useState<AgentInfo[]>(initialAgents || []);
  const [loading, setLoading] = useState<boolean>(initialLoading);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialFetchError);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Providers & Models state
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [providersLoading, setProvidersLoading] = useState<boolean>(false);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { success: boolean; message: string; latencyMs?: number }>>({});
  const [refreshingModelsId, setRefreshingModelsId] = useState<string | null>(null);
  const [expandedModelsProviderId, setExpandedModelsProviderId] = useState<string | null>(null);
  const [providerModels, setProviderModels] = useState<Record<string, ModelInfo[]>>({});

  // Add Provider Form
  const [newProvName, setNewProvName] = useState('');
  const [newProvType, setNewProvType] = useState('openai');
  const [newProvUrl, setNewProvUrl] = useState('');
  const [newProvKey, setNewProvKey] = useState('');
  const [addingProvider, setAddingProvider] = useState(false);

  // Update Key Modal
  const [keyModalProvider, setKeyModalProvider] = useState<ProviderInfo | null>(null);
  const [keyModalSecret, setKeyModalSecret] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  // Add Agent Form
  const [newAgentId, setNewAgentId] = useState('');
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentProviderId, setNewAgentProviderId] = useState('');
  const [newAgentModelId, setNewAgentModelId] = useState('');
  const [newAgentRoles, setNewAgentRoles] = useState<string[]>(['analyst', 'reviewer']);
  const [addingAgent, setAddingAgent] = useState(false);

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

  useEffect(() => {
    loadProviders();
  }, []);

  const loadProviders = async () => {
    setProvidersLoading(true);
    try {
      const res = await fetchProviders();
      setProviders(res.providers || []);
      if (res.providers && res.providers.length > 0 && !newAgentProviderId) {
        setNewAgentProviderId(res.providers[0].id);
      }
    } catch (err: any) {
      console.error('Failed to load providers:', err);
    } finally {
      setProvidersLoading(false);
    }
  };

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
      await loadProviders();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to communicate with agent registry API.');
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  };

  const handleTestConnection = async (provider: ProviderInfo) => {
    setTestingProviderId(provider.id);
    try {
      const res = await testProviderConnection(provider.id);
      setTestResults(prev => ({
        ...prev,
        [provider.id]: {
          success: res.success,
          message: res.message,
          latencyMs: res.latencyMs
        }
      }));
    } catch (err: any) {
      setTestResults(prev => ({
        ...prev,
        [provider.id]: {
          success: false,
          message: err.message || 'Connection test failed'
        }
      }));
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleRefreshModels = async (providerId: string) => {
    setRefreshingModelsId(providerId);
    try {
      const res = await refreshProviderModels(providerId);
      setProviderModels(prev => ({
        ...prev,
        [providerId]: res.models
      }));
      setExpandedModelsProviderId(providerId);
      await loadProviders();
    } catch (err: any) {
      alert(`Model refresh failed: ${err.message}`);
    } finally {
      setRefreshingModelsId(null);
    }
  };

  const handleToggleViewModelCatalog = async (providerId: string) => {
    if (expandedModelsProviderId === providerId) {
      setExpandedModelsProviderId(null);
      return;
    }
    if (!providerModels[providerId]) {
      try {
        const res = await fetchProviderModels(providerId);
        setProviderModels(prev => ({ ...prev, [providerId]: res.models }));
      } catch (err) {
        console.error(err);
      }
    }
    setExpandedModelsProviderId(providerId);
  };

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProvName.trim()) return;
    setAddingProvider(true);
    setErrorMsg(null);
    try {
      await createProvider({
        name: newProvName.trim(),
        provider_type: newProvType,
        base_url: newProvUrl.trim() || undefined,
        api_key: newProvKey.trim() || undefined
      });
      setNewProvName('');
      setNewProvUrl('');
      setNewProvKey('');
      await loadProviders();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create provider.');
    } finally {
      setAddingProvider(false);
    }
  };

  const handleSaveCredentials = async () => {
    if (!keyModalProvider || !keyModalSecret.trim()) return;
    setSavingKey(true);
    try {
      await updateProviderCredentials(keyModalProvider.id, keyModalSecret.trim());
      setKeyModalProvider(null);
      setKeyModalSecret('');
      await loadProviders();
    } catch (err: any) {
      alert(`Failed to update key: ${err.message}`);
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteProvider = async (providerId: string) => {
    if (!confirm(`Are you sure you want to delete provider "${providerId}"?`)) return;
    try {
      await deleteProvider(providerId);
      await loadProviders();
    } catch (err: any) {
      alert(`Deletion rejected: ${err.message}`);
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentId.trim() || !newAgentName.trim() || !newAgentProviderId || !newAgentModelId.trim()) return;
    setAddingAgent(true);
    setErrorMsg(null);
    try {
      await createAgent({
        id: newAgentId.trim(),
        name: newAgentName.trim(),
        provider_id: newAgentProviderId,
        model_id: newAgentModelId.trim(),
        role_capabilities: newAgentRoles
      });
      setNewAgentId('');
      setNewAgentName('');
      setNewAgentModelId('');
      setActiveSubTab('agents');
      await handleManualRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create agent.');
    } finally {
      setAddingAgent(false);
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    if (!confirm(`Delete agent "${agentId}"?`)) return;
    try {
      await deleteAgent(agentId);
      await handleManualRefresh();
    } catch (err: any) {
      alert(`Agent deletion failed: ${err.message}`);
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

  const handleSaveRoles = async () => {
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div>
          <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Dynamic Agent & Model Registry</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Multi-agent topology, dynamic model discovery, secure vault credentials, and agent roles.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          onClick={handleManualRefresh}
          disabled={refreshing || loading}
        >
          {refreshing ? 'Refreshing...' : '↻ Refresh Registry'}
        </button>
      </div>

      {/* Sub-Tabs Navigation */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
        <button
          className={`btn ${activeSubTab === 'agents' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '0.85rem', padding: '0.4rem 1rem' }}
          onClick={() => setActiveSubTab('agents')}
        >
          🤖 Registered Agents ({agents.length})
        </button>
        <button
          className={`btn ${activeSubTab === 'providers' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '0.85rem', padding: '0.4rem 1rem' }}
          onClick={() => setActiveSubTab('providers')}
        >
          🔌 API Providers & Models ({providers.length})
        </button>
        <button
          className={`btn ${activeSubTab === 'new-agent' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '0.85rem', padding: '0.4rem 1rem' }}
          onClick={() => setActiveSubTab('new-agent')}
        >
          ➕ Register Agent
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

      {/* SUB-TAB 1: REGISTERED AGENTS & ROLES */}
      {activeSubTab === 'agents' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
            {agents.map((agent) => {
              const isReady = agent.ready ?? agent.readiness?.ready ?? false;
              const version = agent.version || agent.readiness?.version || 'N/A';
              const model = agent.model || 'Standard';
              const provider = agent.provider || (agent.id === 'codex' ? 'OpenAI' : 'Google');
              const cliPath = agent.cliPath || agent.executable || null;
              const capabilities = agent.capabilities || [];
              const supportedRoles = agent.supportedRoles || [];
              const assignedRolesList = agent.assignedRoles || [];
              const lastExec = agent.lastExecution;
              const isBuiltIn = agent.id === 'codex' || agent.id === 'antigravity';

              return (
                <div key={agent.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '1.2rem' }}>{agent.id === 'codex' ? '🤖' : agent.id === 'antigravity' ? '⚡' : '🌐'}</span>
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
                    {cliPath ? (
                      <div style={{ marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        CLI: <code>{cliPath}</code>
                      </div>
                    ) : (
                      <div style={{ marginTop: '0.25rem', color: 'var(--accent-cyan)' }}>
                        Protocol: <code>REST API / HTTP Client</code>
                      </div>
                    )}
                  </div>

                  {/* Assigned Roles Banner */}
                  <div style={{ marginBottom: '0.75rem', padding: '0.45rem 0.65rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px', border: '1px solid var(--border-subtle)', fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Assignments:</span>{' '}
                    {assignedRolesList.length > 0 ? (
                      <strong style={{ color: 'var(--accent-cyan)' }}>
                        {assignedRolesList.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(', ')}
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

                  {/* Bottom Controls / Last Exec */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.5rem', marginTop: '0.5rem', fontSize: '0.75rem' }}>
                    <div style={{ color: 'var(--text-muted)' }}>
                      {lastExec ? (
                        <span>Last: <code>{lastExec.taskId}</code></span>
                      ) : (
                        <span>No runs recorded</span>
                      )}
                    </div>
                    {!isBuiltIn && (
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', color: '#f87171' }}
                        onClick={() => handleDeleteAgent(agent.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Role Topology Configuration Form */}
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
                      {a.name || a.id} {!compatible ? '(Unsupported)' : ''}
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
                      {a.name || a.id} {!compatible ? '(Unsupported)' : ''}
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
                      {a.name || a.id} {!compatible ? '(Unsupported: requires coding tool support)' : ''}
                    </option>
                  );
                })}
              </select>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                Executes autonomous code modifications inside the isolated sandbox. Requires tool execution capability.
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
                      {a.name || a.id} {!compatible ? '(Unsupported)' : ''}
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
                onClick={handleSaveRoles}
                disabled={saving || validationErrors.length > 0}
                style={{ minWidth: '180px' }}
              >
                {saving ? 'Saving...' : 'Save Role Topology'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* SUB-TAB 2: API PROVIDERS & DYNAMIC MODELS */}
      {activeSubTab === 'providers' && (
        <div>
          {providersLoading && providers.length === 0 && (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading API providers and model catalogs...
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
            {providers.map((p) => {
              const testRes = testResults[p.id];
              const isCLI = p.provider_type === 'cli';
              const models = providerModels[p.id] || [];
              const isExpanded = expandedModelsProviderId === p.id;

              return (
                <div key={p.id} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <div>
                      <strong style={{ fontSize: '1.05rem', color: '#fff' }}>{p.name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>Type: {p.provider_type.toUpperCase()}</div>
                    </div>
                    <span className="badge" style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', fontSize: '0.75rem' }}>
                      {p.modelsCount || 0} Models
                    </span>
                  </div>

                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Endpoint: <code>{p.base_url || '(CLI Subprocess)'}</code>
                    </div>
                    <div style={{ marginTop: '0.35rem' }}>
                      Secret: {p.has_secret ? (
                        <span style={{ color: 'var(--status-success)' }}>🔒 Vault Protected (<code>{p.cred_ref}</code>)</span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>{isCLI ? 'CLI Auth' : 'No Key Configured'}</span>
                      )}
                    </div>
                  </div>

                  {/* Test Result Indicator */}
                  {testRes && (
                    <div style={{
                      padding: '0.5rem',
                      borderRadius: '6px',
                      fontSize: '0.78rem',
                      marginBottom: '0.75rem',
                      backgroundColor: testRes.success ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                      color: testRes.success ? '#34d399' : '#f87171',
                      border: `1px solid ${testRes.success ? '#10b981' : '#ef4444'}`
                    }}>
                      {testRes.success ? '✓' : '✗'} {testRes.message} {testRes.latencyMs !== undefined ? `(${testRes.latencyMs}ms)` : ''}
                    </div>
                  )}

                  {/* Actions */}
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.75rem' }}>
                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
                      onClick={() => handleTestConnection(p)}
                      disabled={testingProviderId === p.id}
                    >
                      {testingProviderId === p.id ? 'Testing...' : 'Test Connection'}
                    </button>

                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
                      onClick={() => handleRefreshModels(p.id)}
                      disabled={refreshingModelsId === p.id}
                    >
                      {refreshingModelsId === p.id ? 'Discovering...' : '↻ Refresh Models'}
                    </button>

                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
                      onClick={() => handleToggleViewModelCatalog(p.id)}
                    >
                      {isExpanded ? 'Hide Models' : 'View Catalog'}
                    </button>

                    {!isCLI && (
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
                        onClick={() => {
                          setKeyModalProvider(p);
                          setKeyModalSecret('');
                        }}
                      >
                        Update Key
                      </button>
                    )}

                    {!isCLI && (
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem', color: '#f87171' }}
                        onClick={() => handleDeleteProvider(p.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>

                  {/* Expanded Model Catalog */}
                  {isExpanded && (
                    <div style={{ marginTop: '0.75rem', borderTop: '1px dashed var(--border-color)', paddingTop: '0.75rem' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--accent-cyan)', marginBottom: '0.35rem' }}>
                        Discovered Models Catalog:
                      </div>
                      {models.length === 0 ? (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>No cached models found. Click "Refresh Models" to discover.</div>
                      ) : (
                        <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                          {models.map(m => (
                            <div key={m.model_id} style={{ padding: '0.35rem 0.5rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '4px', fontSize: '0.75rem' }}>
                              <div style={{ color: '#fff', fontWeight: 600 }}>{m.display_name || m.model_id}</div>
                              <div style={{ color: 'var(--text-muted)', fontSize: '0.68rem' }}>
                                ID: <code>{m.model_id}</code> | Context: {(m.context_window / 1000).toFixed(0)}k
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add API Provider Card */}
          <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>Register API Provider</h2>
          <div className="card" style={{ maxWidth: '750px', padding: '1.5rem' }}>
            <form onSubmit={handleCreateProvider}>
              <div className="form-group">
                <label>Provider Name</label>
                <input
                  type="text"
                  placeholder="e.g. OpenAI Official, Local Ollama, Gemini Pro"
                  value={newProvName}
                  onChange={(e) => setNewProvName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label>Provider Type</label>
                <select
                  value={newProvType}
                  onChange={(e) => {
                    const t = e.target.value;
                    setNewProvType(t);
                    if (t === 'openai') setNewProvUrl('https://api.openai.com/v1');
                    else if (t === 'gemini') setNewProvUrl('https://generativelanguage.googleapis.com/v1beta');
                    else if (t === 'anthropic') setNewProvUrl('https://api.anthropic.com/v1');
                    else if (t === 'local') setNewProvUrl('http://127.0.0.1:11434/v1');
                    else setNewProvUrl('');
                  }}
                >
                  <option value="openai">OpenAI (api.openai.com)</option>
                  <option value="gemini">Google Gemini (generativelanguage.googleapis.com)</option>
                  <option value="anthropic">Anthropic Claude API (api.anthropic.com)</option>
                  <option value="local">Local (Ollama / LM Studio on 127.0.0.1)</option>
                  <option value="openai-compatible">OpenAI-Compatible Custom Server</option>
                </select>
              </div>

              <div className="form-group">
                <label>Base URL</label>
                <input
                  type="text"
                  placeholder="https://api.openai.com/v1 or http://127.0.0.1:11434/v1"
                  value={newProvUrl}
                  onChange={(e) => setNewProvUrl(e.target.value)}
                />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                  SSRF Protection: Cloud metadata IP (169.254.169.254) and unroutable protocols are strictly blocked.
                </div>
              </div>

              <div className="form-group">
                <label>API Key / Bearer Secret</label>
                <input
                  type="password"
                  placeholder="Encrypted into local AES-256-GCM vault (never shown in plaintext)"
                  value={newProvKey}
                  onChange={(e) => setNewProvKey(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={addingProvider}
                >
                  {addingProvider ? 'Registering...' : 'Register API Provider'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: REGISTER NEW AGENT */}
      {activeSubTab === 'new-agent' && (
        <div>
          <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>Register Dynamic Agent</h2>
          <div className="card" style={{ maxWidth: '750px', padding: '1.5rem' }}>
            <form onSubmit={handleCreateAgent}>
              <div className="form-group">
                <label>Agent Identifier (Unique ID)</label>
                <input
                  type="text"
                  placeholder="e.g. gpt4o-analyst, local-reviewer, gemini-flash"
                  value={newAgentId}
                  onChange={(e) => setNewAgentId(e.target.value)}
                  pattern="[a-zA-Z0-9_\-]+"
                  required
                />
              </div>

              <div className="form-group">
                <label>Display Name</label>
                <input
                  type="text"
                  placeholder="e.g. OpenAI GPT-4o Analyst"
                  value={newAgentName}
                  onChange={(e) => setNewAgentName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label>Assigned Provider</label>
                <select
                  value={newAgentProviderId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setNewAgentProviderId(pid);
                    handleToggleViewModelCatalog(pid);
                  }}
                  required
                >
                  <option value="">Select a provider...</option>
                  {providers.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.provider_type.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>Model Identifier</label>
                <input
                  type="text"
                  placeholder="e.g. o3-mini, gpt-4o, gemini-2.5-pro, qwen2.5-coder"
                  value={newAgentModelId}
                  onChange={(e) => setNewAgentModelId(e.target.value)}
                  required
                />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                  Choose from discovered models or specify the target model name supported by the provider.
                </div>
              </div>

              <div className="form-group">
                <label>Role Capabilities</label>
                <div style={{ display: 'flex', gap: '1rem', marginTop: '0.4rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={newAgentRoles.includes('analyst')}
                      onChange={(e) => {
                        if (e.target.checked) setNewAgentRoles(r => [...r, 'analyst']);
                        else setNewAgentRoles(r => r.filter(x => x !== 'analyst'));
                      }}
                    />
                    System Analyst (Planning)
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={newAgentRoles.includes('reviewer')}
                      onChange={(e) => {
                        if (e.target.checked) setNewAgentRoles(r => [...r, 'reviewer']);
                        else setNewAgentRoles(r => r.filter(x => x !== 'reviewer'));
                      }}
                    />
                    Reviewer / QA
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={newAgentRoles.includes('orchestrator')}
                      onChange={(e) => {
                        if (e.target.checked) setNewAgentRoles(r => [...r, 'orchestrator']);
                        else setNewAgentRoles(r => r.filter(x => x !== 'orchestrator'));
                      }}
                    />
                    Orchestrator
                  </label>
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                  Notice: Implementation worker role is strictly restricted to tool-capable workers (Antigravity CLI). Pure API models cannot modify local code.
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={addingAgent}
                >
                  {addingAgent ? 'Registering...' : 'Register Agent'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rotate / Update Key Modal */}
      {keyModalProvider && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000
        }}>
          <div className="card" style={{ width: '450px', padding: '1.5rem', border: '1px solid var(--accent-cyan)' }}>
            <h3 style={{ color: '#fff', marginBottom: '0.5rem' }}>Update API Key</h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Replace credentials for <strong>{keyModalProvider.name}</strong>. The key will be encrypted into the local AES-256-GCM vault.
            </p>
            <div className="form-group">
              <label>New Secret Key</label>
              <input
                type="password"
                placeholder="Enter new API key"
                value={keyModalSecret}
                onChange={(e) => setKeyModalSecret(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1.25rem' }}>
              <button
                className="btn btn-secondary"
                onClick={() => setKeyModalProvider(null)}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleSaveCredentials}
                disabled={savingKey || !keyModalSecret.trim()}
              >
                {savingKey ? 'Encrypting...' : 'Save & Encrypt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
