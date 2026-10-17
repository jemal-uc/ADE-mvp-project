import React, { useState, useEffect } from 'react';
import type { Settings, AuthorizedRoot } from '../api';
import {
  fetchSettings,
  updateSettings,
  fetchAuthorizedRoots,
  addAuthorizedRoot,
  removeAuthorizedRoot,
  setDefaultAuthorizedRoot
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
  }, []);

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

        <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem', fontWeight: 700 }}>
          CLI Agent Executables
        </h2>

        <div className="form-group">
          <label>Codex CLI Executable Path</label>
          <input type="text" value={settings?.codexPath || ''} readOnly style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }} />
        </div>

        <div className="form-group">
          <label>Antigravity CLI Executable Path</label>
          <input type="text" value={settings?.antigravityPath || ''} readOnly style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};
