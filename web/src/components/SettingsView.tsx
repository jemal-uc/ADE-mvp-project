import React, { useState, useEffect } from 'react';
import type { Settings } from '../api';
import { fetchSettings, updateSettings } from '../api';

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
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      const res = await updateSettings(formData);
      setSettings(res.settings);
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Control Center Settings</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          Configure orchestration timeouts, inspect security boundaries, and review governance policies.
        </p>
      </div>

      {success && (
        <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#34d399', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✓ Configuration settings persisted into SQLite database.
        </div>
      )}

      {error && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✗ {error}
        </div>
      )}

      {/* Safety Policy */}
      <div className="safety-banner">
        <span>🛡️</span>
        <div>
          <strong>AI Safety & Governance Policy:</strong>
          <div style={{ marginTop: '0.25rem', fontSize: '0.82rem' }}>
            AI review approvals are strictly non-human advisory. Automated Git push, branch merge, and remote code deployment are permanently blocked in the engine. Human developers must explicitly inspect and commit changes to production branches.
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="card" style={{ padding: '2rem' }}>
        <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1.25rem' }}>Execution Timeouts</h2>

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

        <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>Security Boundaries (Immutable)</h2>

        <div className="form-group">
          <label>Authorized Sandbox Root</label>
          <input type="text" value={settings?.sandboxRoot || ''} readOnly style={{ color: 'var(--text-muted)' }} />
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            Enforced by Node.js <code>realpathSync.native</code>. NTFS junctions, directory symlinks, and parent path traversals (<code>..</code>) are strictly denied.
          </div>
        </div>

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
