import React, { useState } from 'react';
import type { AgentInfo } from '../api';
import { updateAgentRoles } from '../api';

interface AgentRegistryViewProps {
  agents: AgentInfo[];
  currentRoles: Record<string, string>;
  onRolesUpdated: (roles: Record<string, string>) => void;
}

export const AgentRegistryView: React.FC<AgentRegistryViewProps> = ({
  agents,
  currentRoles,
  onRolesUpdated
}) => {
  const [assignedRoles, setAssignedRoles] = useState<Record<string, string>>({
    orchestrator: currentRoles.orchestrator || 'codex',
    analyst: currentRoles.analyst || 'codex',
    implementer: currentRoles.implementer || 'antigravity',
    reviewer: currentRoles.reviewer || 'codex'
  });

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Validate assignments against declared agent capabilities
  const validationErrors: string[] = [];
  for (const [role, agentId] of Object.entries(assignedRoles)) {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent) {
      validationErrors.push(`Unknown agent "${agentId}" for role "${role}".`);
    } else if (!agent.supportedRoles.includes(role)) {
      validationErrors.push(
        `Agent "${agent.name}" (${agent.id}) does not support role "${role}". Supported roles: ${agent.supportedRoles.join(', ')}.`
      );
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
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ fontSize: '1.4rem', color: '#fff', fontWeight: 700 }}>Dynamic Agent Registry</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          Inspect registered agent adapters, verify capabilities, and configure multi-agent role topology.
        </p>
      </div>

      {saveSuccess && (
        <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', color: '#34d399', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✓ Agent role topology updated and persisted in local SQLite successfully.
        </div>
      )}

      {errorMsg && (
        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', padding: '0.85rem 1rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
          ✗ Error: {errorMsg}
        </div>
      )}

      {/* Agents Overview */}
      <h2 style={{ fontSize: '1.1rem', color: '#fff', marginBottom: '1rem' }}>Registered Agent Adapters</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
        {agents.map((agent) => (
          <div key={agent.id} className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.2rem' }}>{agent.id === 'codex' ? '🤖' : '⚡'}</span>
                <strong style={{ fontSize: '1.05rem', color: '#fff' }}>{agent.name}</strong>
              </div>
              <span className={`badge ${agent.ready ? 'badge-completed' : 'badge-failed'}`}>
                {agent.ready ? 'ONLINE / READY' : 'OFFLINE'}
              </span>
            </div>

            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
              <div>Model: <strong style={{ color: '#fff' }}>{agent.model}</strong></div>
              <div>Version: {agent.version}</div>
              <div style={{ marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Binary: <code>{agent.cliPath}</code>
              </div>
            </div>

            <div style={{ marginBottom: '0.75rem' }}>
              <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '0.35rem' }}>
                Capabilities
              </div>
              <div className="caps-list">
                {agent.capabilities.map((c) => (
                  <span key={c} className="cap-tag">{c}</span>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '0.35rem' }}>
                Supported Roles
              </div>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                {agent.supportedRoles.map((r) => (
                  <span key={r} className="badge" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-color)' }}>
                    {r}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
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
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.id})
              </option>
            ))}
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
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.id}) {a.supportedRoles.includes('analyst') ? '' : '(UNSUPPORTED)'}
              </option>
            ))}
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
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.id}) {a.supportedRoles.includes('implementer') ? '' : '(UNSUPPORTED)'}
              </option>
            ))}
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
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.id}) {a.supportedRoles.includes('reviewer') ? '' : '(UNSUPPORTED)'}
              </option>
            ))}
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
    </div>
  );
};
