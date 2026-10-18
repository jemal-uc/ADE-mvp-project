import React, { useState, useEffect } from 'react';
import type { Settings, AuthorizedRoot, ProviderRuntime, ProviderCandidate, ProviderAuditEvent } from '../api';
import {
  fetchSettings,
  updateSettings,
  fetchAuthorizedRoots,
  addAuthorizedRoot,
  removeAuthorizedRoot,
  setDefaultAuthorizedRoot,
  fetchProviderRuntimes,
  detectProviderCandidates,
  testProviderCandidatePath,
  configureProviderRuntime,
  resetProviderRuntime,
  fetchProviderAuditLog
} from '../api';

export const SettingsView: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [formData, setFormData] = useState<{
    planningTimeoutMs: number;
    workerTimeoutMs: number;
    reviewTimeoutMs: number;
    testTimeoutMs: number;
    autoRunTests: boolean;
  }>({
    planningTimeoutMs: 60000,
    workerTimeoutMs: 180000,
    reviewTimeoutMs: 60000,
    testTimeoutMs: 120000,
    autoRunTests: true
  });

  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Workspace Roots Management (Phase 10.9.1)
  const [roots, setRoots] = useState<AuthorizedRoot[]>([]);
  const [rootsLoading, setRootsLoading] = useState(true);
  const [newRootPath, setNewRootPath] = useState('');
  const [newRootName, setNewRootName] = useState('');
  const [newRootDefault, setNewRootDefault] = useState(false);
  const [rootSubmitting, setRootSubmitting] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);
  const [rootSuccess, setRootSuccess] = useState<string | null>(null);
  const [confirmingAdd, setConfirmingAdd] = useState(false);
  const [deletingRootId, setDeletingRootId] = useState<string | null>(null);

  const loadRoots = async () => {
    try {
      setRootsLoading(true);
      const res = await fetchAuthorizedRoots();
      if (res.success && res.roots) {
        setRoots(res.roots);
      }
    } catch (err: any) {
      setRootError(err.message || 'Failed to load authorized workspace roots.');
    } finally {
      setRootsLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setSettings(s);
        setFormData({
          planningTimeoutMs: s.planningTimeoutMs,
          workerTimeoutMs: s.workerTimeoutMs,
          reviewTimeoutMs: s.reviewTimeoutMs,
          testTimeoutMs: s.testTimeoutMs,
          autoRunTests: s.autoRunTests
        });
      })
      .catch((err) => setError(err.message));

    loadRoots();
    loadRuntimes();
  }, []);

  // Provider Runtime Settings (Phase 10.11.1)
  const [runtimes, setRuntimes] = useState<ProviderRuntime[]>([]);
  const [runtimesLoading, setRuntimesLoading] = useState(true);
  const [runtimeAudit, setRuntimeAudit] = useState<ProviderAuditEvent[]>([]);
  const [candidatesMap, setCandidatesMap] = useState<Record<string, ProviderCandidate[]>>({});
  const [candidatesLoading, setCandidatesLoading] = useState<Record<string, boolean>>({});
  const [editingPaths, setEditingPaths] = useState<Record<string, string>>({});
  const [testingStatus, setTestingStatus] = useState<Record<string, { testing: boolean; message?: string; ok?: boolean }>>({});
  const [runtimeMsg, setRuntimeMsg] = useState<Record<string, { type: 'success' | 'error'; text: string }>>({});

  const loadRuntimes = async () => {
    try {
      setRuntimesLoading(true);
      const res = await fetchProviderRuntimes();
      if (res.success && res.runtimes) {
        setRuntimes(res.runtimes);
        const paths: Record<string, string> = {};
        for (const r of res.runtimes) {
          paths[r.providerId] = r.executablePath || '';
        }
        setEditingPaths(paths);
      }
      try {
        const auditRes = await fetchProviderAuditLog();
        if (auditRes.success && auditRes.history) {
          setRuntimeAudit(auditRes.history);
        } else if (res.auditLog) {
          setRuntimeAudit(res.auditLog);
        }
      } catch {
        if (res.auditLog) setRuntimeAudit(res.auditLog);
      }
    } catch (err: any) {
      console.error('Failed to load provider runtimes:', err);
    } finally {
      setRuntimesLoading(false);
    }
  };

  const handleDetectCandidates = async (providerId: string) => {
    try {
      setCandidatesLoading((prev) => ({ ...prev, [providerId]: true }));
      const res = await detectProviderCandidates(providerId);
      if (res.success) {
        setCandidatesMap((prev) => ({ ...prev, [providerId]: res.candidates }));
      }
    } catch (err: any) {
      setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'error', text: err.message || 'Detection failed.' } }));
    } finally {
      setCandidatesLoading((prev) => ({ ...prev, [providerId]: false }));
    }
  };

  const handleTestCandidate = async (providerId: string, candidatePath?: string) => {
    const targetPath = candidatePath || editingPaths[providerId];
    if (!targetPath) return;

    try {
      setTestingStatus((prev) => ({ ...prev, [providerId]: { testing: true } }));
      const res = await testProviderCandidatePath(providerId, targetPath);
      if (res.success && res.result.ok) {
        setTestingStatus((prev) => ({
          ...prev,
          [providerId]: {
            testing: false,
            ok: true,
            message: `✓ Valid executable: ${res.result.version} (exit code 0)`
          }
        }));
      } else {
        setTestingStatus((prev) => ({
          ...prev,
          [providerId]: {
            testing: false,
            ok: false,
            message: `✗ Invalid executable: ${res.result.error || 'Failed probe'}`
          }
        }));
      }
    } catch (err: any) {
      setTestingStatus((prev) => ({
        ...prev,
        [providerId]: {
          testing: false,
          ok: false,
          message: `✗ Test failed: ${err.message}`
        }
      }));
    }
  };

  const handleSaveRuntimeConfig = async (providerId: string) => {
    const newPath = editingPaths[providerId]?.trim();
    const current = runtimes.find((r) => r.providerId === providerId);

    try {
      setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'success', text: 'Saving configuration...' } }));
      const res = await configureProviderRuntime(providerId, {
        path: newPath || null,
        autoDiscover: current?.autoDiscover !== false
      });
      if (res.success) {
        setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'success', text: `✓ Configuration saved: ${res.health.executablePath}` } }));
        await loadRuntimes();
      }
    } catch (err: any) {
      setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'error', text: err.message || 'Failed to save configuration.' } }));
    }
  };

  const handleToggleAutoDiscover = async (providerId: string, enabled: boolean) => {
    try {
      const res = await configureProviderRuntime(providerId, { autoDiscover: enabled });
      if (res.success) {
        await loadRuntimes();
      }
    } catch (err: any) {
      setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'error', text: err.message || 'Failed to update auto-discover.' } }));
    }
  };

  const handleResetRuntime = async (providerId: string) => {
    try {
      const res = await resetProviderRuntime(providerId);
      if (res.success) {
        setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'success', text: '✓ Reset to automatic discovery mode.' } }));
        await loadRuntimes();
      }
    } catch (err: any) {
      setRuntimeMsg((prev) => ({ ...prev, [providerId]: { type: 'error', text: err.message || 'Failed to reset provider.' } }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await updateSettings(formData);
      setSettings(res.settings);
      setSuccess('Configuration settings persisted into SQLite database.');
    } catch (err: any) {
      setError(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddRootSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRootPath.trim()) {
      setRootError('Please specify a directory path to authorize.');
      return;
    }
    setRootError(null);
    setConfirmingAdd(true);
  };

  const handleConfirmAddRoot = async () => {
    setRootSubmitting(true);
    setRootError(null);
    setRootSuccess(null);

    try {
      const res = await addAuthorizedRoot({
        path: newRootPath.trim(),
        name: newRootName.trim() || undefined,
        isDefault: newRootDefault
      });

      setRootSuccess(`✓ Workspace root "${res.root.name}" authorized at "${res.root.canonicalPath}".`);
      setNewRootPath('');
      setNewRootName('');
      setNewRootDefault(false);
      setConfirmingAdd(false);
      await loadRoots();
    } catch (err: any) {
      setRootError(err.message || 'Failed to authorize workspace root.');
    } finally {
      setRootSubmitting(false);
    }
  };

  const handleSetDefaultRoot = async (id: string) => {
    setRootError(null);
    setRootSuccess(null);
    try {
      const res = await setDefaultAuthorizedRoot(id);
      setRootSuccess(`✓ Root "${res.root.name}" is now designated as the default workspace.`);
      await loadRoots();
    } catch (err: any) {
      setRootError(err.message || 'Failed to set default workspace root.');
    }
  };

  const handleRemoveRoot = async (id: string) => {
    setRootError(null);
    setRootSuccess(null);
    try {
      const res = await removeAuthorizedRoot(id);
      setRootSuccess(`✓ ${res.message}`);
      setDeletingRootId(null);
      await loadRoots();
    } catch (err: any) {
      setRootError(err.message || 'Failed to revoke workspace root.');
      setDeletingRootId(null);
    }
  };

  return (
    <div style={{ maxWidth: '900px', margin: '0 auto', paddingBottom: '3rem' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Control Center Settings</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          Configure orchestration timeouts, manage authorized multi-root workspaces, and review governance policies.
        </p>
        {settings && (
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            ADE v{settings.version} • Sandbox Root: <code>{settings.sandboxRoot}</code>
          </div>
        )}
      </div>

      {success && (
        <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#34d399', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✓ {success}
        </div>
      )}

      {error && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✗ {error}
        </div>
      )}

      {/* Safety Policy */}
      <div className="safety-banner" style={{ marginBottom: '1.5rem' }}>
        <span>🛡️</span>
        <div>
          <strong>AI Safety & Governance Policy:</strong>
          <div style={{ marginTop: '0.25rem', fontSize: '0.82rem' }}>
            AI review approvals are strictly non-human advisory. Automated Git push, branch merge, and remote code deployment are permanently blocked in the engine. Multi-root workspace authorization requires explicit human confirmation.
          </div>
        </div>
      </div>

      {/* ----------------------------------------------------------------- */}
      {/* Workspace Roots Management (Phase 10.9.1)                          */}
      {/* ----------------------------------------------------------------- */}
      <div className="card" style={{ padding: '2rem', marginBottom: '2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
          <div>
            <h2 style={{ fontSize: '1.2rem', color: '#fff', margin: 0, fontWeight: 700 }}>
              Authorized Workspace Roots
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
              Centralized SQLite registry of allowed directories for task execution. Subsystems strictly enforce containment.
            </p>
          </div>
          <span style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem', backgroundColor: 'rgba(59, 130, 246, 0.15)', border: '1px solid #3b82f6', borderRadius: '4px', color: '#60a5fa' }}>
            {roots.length} Active {roots.length === 1 ? 'Root' : 'Roots'}
          </span>
        </div>

        {rootSuccess && (
          <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#34d399', padding: '0.75rem 1rem', borderRadius: '6px', marginBottom: '1.25rem', fontSize: '0.85rem' }}>
            {rootSuccess}
          </div>
        )}

        {rootError && (
          <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.75rem 1rem', borderRadius: '6px', marginBottom: '1.25rem', fontSize: '0.85rem' }}>
            ✗ {rootError}
          </div>
        )}

        {/* Existing Roots List */}
        {rootsLoading ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            Loading authorized roots...
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '2rem' }}>
            {roots.map((r) => (
              <div
                key={r.id}
                style={{
                  border: r.isDefault ? '1px solid rgba(59, 130, 246, 0.5)' : '1px solid var(--border-color)',
                  backgroundColor: r.isDefault ? 'rgba(59, 130, 246, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                  borderRadius: '8px',
                  padding: '1rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.75rem'
                }}
              >
                <div style={{ flex: 1, minWidth: '280px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                    <strong style={{ color: '#fff', fontSize: '0.95rem' }}>{r.name}</strong>
                    {r.isDefault && (
                      <span style={{ fontSize: '0.7rem', padding: '0.15rem 0.45rem', backgroundColor: '#3b82f6', color: '#fff', borderRadius: '4px', fontWeight: 600 }}>
                        DEFAULT ROOT
                      </span>
                    )}
                    <span style={{
                      fontSize: '0.7rem',
                      padding: '0.15rem 0.45rem',
                      backgroundColor: r.status === 'ACTIVE' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                      color: r.status === 'ACTIVE' ? '#34d399' : '#f87171',
                      borderRadius: '4px'
                    }}>
                      {r.status}
                    </span>
                    {r.workspaceCount !== undefined && (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        ({r.workspaceCount} sub-workspaces)
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                    <code>{r.canonicalPath}</code>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  {!r.isDefault && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.75rem', padding: '0.3rem 0.65rem' }}
                      onClick={() => handleSetDefaultRoot(r.id)}
                    >
                      ⭐ Make Default
                    </button>
                  )}

                  {r.id === 'ROOT-DEFAULT-SANDBOX' ? (
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic', padding: '0.3rem 0.5rem' }}>
                      🔒 Protected Root
                    </span>
                  ) : deletingRootId === r.id ? (
                    <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.75rem', color: '#f87171' }}>Revoke?</span>
                      <button
                        type="button"
                        className="btn"
                        style={{ backgroundColor: '#ef4444', color: '#fff', fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
                        onClick={() => handleRemoveRoot(r.id)}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
                        onClick={() => setDeletingRootId(null)}
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.75rem', padding: '0.3rem 0.65rem', color: '#f87171' }}
                      onClick={() => setDeletingRootId(r.id)}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Add New Root Form */}
        <div style={{
          backgroundColor: 'rgba(0, 0, 0, 0.2)',
          border: '1px dashed var(--border-color)',
          borderRadius: '8px',
          padding: '1.25rem'
        }}>
          <h3 style={{ fontSize: '0.95rem', color: '#fff', marginBottom: '0.75rem', fontWeight: 600 }}>
            Authorize Additional Workspace Root
          </h3>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
            Authorizing a new directory allows ADE agents to formulate and execute tasks inside it. System roots, drive roots, and user roots directly are strictly blocked.
          </p>

          <form onSubmit={handleAddRootSubmit}>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label style={{ fontSize: '0.8rem' }}>Directory Path (Windows Path with spaces / Unicode supported)</label>
                <input
                  type="text"
                  placeholder="e.g. C:\Users\berto\Downloads\Portofolio\TES SEMUA AGEN\ADE"
                  value={newRootPath}
                  onChange={(e) => setNewRootPath(e.target.value)}
                  style={{ fontSize: '0.85rem' }}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label style={{ fontSize: '0.8rem' }}>Display Name (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Cross-Agent Workspace"
                  value={newRootName}
                  onChange={(e) => setNewRootName(e.target.value)}
                  style={{ fontSize: '0.85rem' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={newRootDefault}
                  onChange={(e) => setNewRootDefault(e.target.checked)}
                />
                Designate as default workspace root for new tasks
              </label>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ fontSize: '0.85rem', padding: '0.45rem 1rem' }}
                disabled={rootSubmitting || !newRootPath.trim()}
              >
                Authorize Workspace Root
              </button>
            </div>
          </form>

          {/* Explicit User Confirmation Dialog (Requirement 2 & 4) */}
          {confirmingAdd && (
            <div style={{
              marginTop: '1.25rem',
              padding: '1rem',
              backgroundColor: 'rgba(245, 158, 11, 0.1)',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              borderRadius: '6px'
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                <span style={{ fontSize: '1.25rem' }}>⚠️</span>
                <div style={{ flex: 1 }}>
                  <strong style={{ color: '#fbbf24', fontSize: '0.9rem' }}>Confirm Workspace Authorization</strong>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                    You are explicitly authorizing ADE Orchestrator to execute autonomous coding tasks, run compilers, and modify files within:
                    <div style={{ marginTop: '0.35rem', color: '#fff' }}><code>{newRootPath}</code></div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.85rem' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ fontSize: '0.8rem', padding: '0.35rem 0.85rem' }}
                      disabled={rootSubmitting}
                      onClick={handleConfirmAddRoot}
                    >
                      {rootSubmitting ? 'Verifying & Authorizing...' : 'I Confirm — Authorize Root'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.8rem', padding: '0.35rem 0.85rem' }}
                      disabled={rootSubmitting}
                      onClick={() => setConfirmingAdd(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Execution Timeouts Form */}
      <form onSubmit={handleSave} className="card" style={{ padding: '2rem' }}>
        <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1.25rem', fontWeight: 700 }}>
          Execution Timeouts & Automated Testing
        </h2>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
          <div className="form-group">
            <label>Planning Timeout (ms)</label>
            <input
              type="number"
              value={formData.planningTimeoutMs}
              onChange={(e) => setFormData({ ...formData, planningTimeoutMs: parseInt(e.target.value, 10) || 60000 })}
            />
          </div>

          <div className="form-group">
            <label>Worker Implementation Timeout (ms)</label>
            <input
              type="number"
              value={formData.workerTimeoutMs}
              onChange={(e) => setFormData({ ...formData, workerTimeoutMs: parseInt(e.target.value, 10) || 180000 })}
            />
          </div>

          <div className="form-group">
            <label>QA Review Timeout (ms)</label>
            <input
              type="number"
              value={formData.reviewTimeoutMs}
              onChange={(e) => setFormData({ ...formData, reviewTimeoutMs: parseInt(e.target.value, 10) || 60000 })}
            />
          </div>

          <div className="form-group">
            <label>Automated Test Execution Timeout (ms)</label>
            <input
              type="number"
              value={formData.testTimeoutMs}
              onChange={(e) => setFormData({ ...formData, testTimeoutMs: parseInt(e.target.value, 10) || 120000 })}
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* Provider Runtime Settings Dashboard (Phase 10.11.1) */}
      <div className="card" style={{ padding: '2rem', marginTop: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
          <div>
            <h2 style={{ fontSize: '1.15rem', color: '#fff', fontWeight: 700, margin: 0 }}>
              Provider Runtime Settings & Discovery (Phase 10.11.1)
            </h2>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
              Durable CLI discovery, configurable executable paths, and provider health checks for OpenAI Codex and Google Antigravity.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
            onClick={loadRuntimes}
            disabled={runtimesLoading}
          >
            {runtimesLoading ? 'Refreshing...' : '↻ Refresh Status'}
          </button>
        </div>

        {runtimesLoading && runtimes.length === 0 ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            Discovering CLI provider installations on disk and PATH...
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {runtimes.map((r) => {
              const pId = r.providerId;
              const providerName = pId === 'codex' ? 'OpenAI Codex CLI' : 'Google Antigravity CLI';
              const isHealthy = r.status === 'HEALTHY';
              const statusBg = isHealthy ? 'rgba(16, 185, 129, 0.15)' : r.status === 'DEGRADED' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)';
              const statusColor = isHealthy ? '#34d399' : r.status === 'DEGRADED' ? '#fbbf24' : '#f87171';
              const candidates = candidatesMap[pId] || [];
              const testState = testingStatus[pId];
              const msg = runtimeMsg[pId];

              return (
                <div
                  key={pId}
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '1.25rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <strong style={{ fontSize: '0.95rem', color: '#fff' }}>{providerName}</strong>
                        <span style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '0.15rem 0.5rem',
                          borderRadius: '4px',
                          backgroundColor: statusBg,
                          color: statusColor,
                          border: `1px solid ${statusColor}40`
                        }}>
                          {r.status}
                        </span>
                        <span style={{
                          fontSize: '0.72rem',
                          fontWeight: 500,
                          padding: '0.15rem 0.45rem',
                          borderRadius: '4px',
                          backgroundColor: 'rgba(255, 255, 255, 0.05)',
                          color: 'var(--text-secondary)'
                        }}>
                          Source: {r.source}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                        Reported Version: <span style={{ color: '#fff', fontFamily: 'monospace' }}>{r.version || 'unknown'}</span>
                        {r.lastCheck && ` • Checked: ${new Date(r.lastCheck).toLocaleTimeString()}`}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={r.autoDiscover}
                          onChange={(e) => handleToggleAutoDiscover(pId, e.target.checked)}
                        />
                        Auto-Discovery Mode
                      </label>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: '0.75rem', padding: '0.25rem 0.6rem' }}
                        onClick={() => handleResetRuntime(pId)}
                        title="Reset to automatic discovery mode"
                      >
                        ↺ Reset
                      </button>
                    </div>
                  </div>

                  {/* Executable Path Display & Edit */}
                  <div style={{ marginBottom: '0.75rem' }}>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                      Active Executable Path:
                    </label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="text"
                        value={editingPaths[pId] || ''}
                        onChange={(e) => setEditingPaths({ ...editingPaths, [pId]: e.target.value })}
                        placeholder="C:\Path\To\executable.exe"
                        style={{
                          flex: 1,
                          fontSize: '0.82rem',
                          fontFamily: 'monospace',
                          backgroundColor: 'rgba(0, 0, 0, 0.25)',
                          border: '1px solid var(--border-color)',
                          borderRadius: '4px',
                          padding: '0.4rem 0.65rem',
                          color: '#fff'
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ fontSize: '0.8rem', padding: '0.35rem 0.85rem' }}
                        onClick={() => handleSaveRuntimeConfig(pId)}
                      >
                        Save Path
                      </button>
                    </div>
                  </div>

                  {/* Action Toolbar */}
                  <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.75rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.75rem' }}
                      onClick={() => handleTestCandidate(pId)}
                      disabled={testState?.testing}
                    >
                      {testState?.testing ? 'Probing...' : '🧪 Test Connection'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.75rem' }}
                      onClick={() => handleDetectCandidates(pId)}
                      disabled={candidatesLoading[pId]}
                    >
                      {candidatesLoading[pId] ? 'Scanning...' : '🔍 Detect Installed Candidates'}
                    </button>
                  </div>

                  {/* Probe / Test Status Banner */}
                  {testState?.message && (
                    <div style={{
                      marginTop: '0.65rem',
                      padding: '0.5rem 0.75rem',
                      borderRadius: '4px',
                      fontSize: '0.8rem',
                      backgroundColor: testState.ok ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                      border: `1px solid ${testState.ok ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                      color: testState.ok ? '#34d399' : '#f87171'
                    }}>
                      {testState.message}
                    </div>
                  )}

                  {/* Operation Message */}
                  {msg?.text && (
                    <div style={{
                      marginTop: '0.65rem',
                      padding: '0.5rem 0.75rem',
                      borderRadius: '4px',
                      fontSize: '0.8rem',
                      backgroundColor: msg.type === 'success' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                      color: msg.type === 'success' ? '#34d399' : '#f87171'
                    }}>
                      {msg.text}
                    </div>
                  )}

                  {/* Candidate List (when detected) */}
                  {candidates.length > 0 && (
                    <div style={{
                      marginTop: '0.75rem',
                      padding: '0.75rem',
                      backgroundColor: 'rgba(0, 0, 0, 0.3)',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)'
                    }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
                        Discovered Candidates ({candidates.length}):
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                        {candidates.map((c, idx) => (
                          <div
                            key={idx}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              fontSize: '0.78rem',
                              padding: '0.35rem 0.5rem',
                              backgroundColor: c.isCurrent ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                              borderRadius: '4px'
                            }}
                          >
                            <span style={{ fontFamily: 'monospace', color: c.isCurrent ? '#34d399' : 'var(--text-muted)' }}>
                              {c.path} {c.version ? `(${c.version})` : ''} {c.isCurrent ? '★ (active)' : ''}
                            </span>
                            <div style={{ display: 'flex', gap: '0.4rem' }}>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ fontSize: '0.72rem', padding: '0.15rem 0.45rem' }}
                                onClick={() => handleTestCandidate(pId, c.path)}
                              >
                                Test
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ fontSize: '0.72rem', padding: '0.15rem 0.45rem' }}
                                onClick={() => {
                                  setEditingPaths({ ...editingPaths, [pId]: c.path });
                                  handleSaveRuntimeConfig(pId);
                                }}
                              >
                                Select & Save
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Provider Change Diagnostics / Audit Log (Requirement 12) */}
        {runtimeAudit.length > 0 && (
          <div style={{ marginTop: '1.75rem' }}>
            <h3 style={{ fontSize: '0.9rem', color: '#fff', fontWeight: 600, marginBottom: '0.65rem' }}>
              Recent Provider Configuration & Discovery Audit Events
            </h3>
            <div style={{
              overflowX: 'auto',
              border: '1px solid var(--border-color)',
              borderRadius: '6px'
            }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                <thead>
                  <tr style={{ backgroundColor: 'rgba(255, 255, 255, 0.03)', textAlign: 'left', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '0.5rem 0.75rem' }}>Timestamp</th>
                    <th style={{ padding: '0.5rem 0.75rem' }}>Provider</th>
                    <th style={{ padding: '0.5rem 0.75rem' }}>Previous Executable</th>
                    <th style={{ padding: '0.5rem 0.75rem' }}>New Executable</th>
                    <th style={{ padding: '0.5rem 0.75rem' }}>Health Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {runtimeAudit.slice(0, 5).map((ev) => (
                    <tr key={ev.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.05)' }}>
                      <td style={{ padding: '0.45rem 0.75rem', color: 'var(--text-muted)' }}>
                        {new Date(ev.timestamp).toLocaleString()}
                      </td>
                      <td style={{ padding: '0.45rem 0.75rem', fontWeight: 600, color: '#fff' }}>
                        {ev.providerId}
                      </td>
                      <td style={{ padding: '0.45rem 0.75rem', fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                        {ev.previousPath || 'none'}
                      </td>
                      <td style={{ padding: '0.45rem 0.75rem', fontFamily: 'monospace', color: '#fff' }}>
                        {ev.newPath || 'none'}
                      </td>
                      <td style={{ padding: '0.45rem 0.75rem' }}>
                        <span style={{
                          color: ev.healthOutcome === 'HEALTHY' ? '#34d399' : '#f87171',
                          fontWeight: 500
                        }}>
                          {ev.healthOutcome}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
