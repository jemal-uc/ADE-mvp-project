import { useCallback, useEffect, useState } from 'react';

import {
  type AgentAliases,
  cleanActivityText,
  getAgentActivity,
  getAgentAliasKey,
  getAgentDisplayName,
  getProviderName,
  getSubagentDisplayName,
} from '../agentDisplay.js';
import type { AgentCapability, ProficiencyLevel, SkillExecutionEvidence } from '../capability.js';
import type { AgentEvent } from '../hooks/useAgentTimeline.js';
import type { SubagentCharacter } from '../hooks/useExtensionMessages.js';
import { getDepartmentColor, STANDARD_DEPARTMENTS, STANDARD_ROLES } from '../identity.js';
import type { OfficeState } from '../office/engine/officeState.js';
import type { ToolActivity } from '../office/types.js';
import { Button } from './ui/Button.js';

interface AgentDetailDrawerProps {
  officeState: OfficeState;
  agentId: number | null;
  agentTools: Record<number, ToolActivity[]>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  agentStatuses: Record<number, string>;
  aliases: AgentAliases;
  events: AgentEvent[];
  onAliasChange: (agentId: number, alias: string) => void;
  onSaveIdentity?: (
    instanceId: string,
    updates: {
      agentName?: string;
      role?: string;
      department?: string;
      profileLabel?: string;
    },
  ) => void;
  onClose: () => void;
  onFocusAgent: (agentId: number) => void;
}

function formatTokens(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return value.toString();
}

function extractPid(folderName?: string): string {
  if (!folderName) return 'N/A';
  const match = folderName.match(/\b(\d+)\b/);
  return match ? match[1] : 'N/A';
}

export function AgentDetailDrawer({
  officeState,
  agentId,
  agentTools,
  subagentTools,
  subagentCharacters,
  agentStatuses,
  aliases,
  events,
  onAliasChange,
  onSaveIdentity,
  onClose,
  onFocusAgent,
}: AgentDetailDrawerProps) {
  const ch = agentId !== null ? officeState.characters.get(agentId) : undefined;
  const aliasKey = ch && agentId !== null ? getAgentAliasKey(ch, agentId) : '';
  const alias = (aliasKey && aliases[aliasKey]) || ch?.aliasName || ch?.agentName || '';

  // Edit form state (must be called unconditionally at top of component)
  const [editName, setEditName] = useState(alias);
  const [editRole, setEditRole] = useState(ch?.role || 'Implementation Worker');
  const [editDepartment, setEditDepartment] = useState(ch?.department || 'Software Engineering');
  const [editProfile, setEditProfile] = useState(ch?.profileLabel || '');
  const [savedNotice, setSavedNotice] = useState(false);

  // Phase 6B.1: Capabilities & Skills state
  const [capabilities, setCapabilities] = useState<AgentCapability[]>([]);
  const [loadingCaps, setLoadingCaps] = useState(false);
  const [showAddCap, setShowAddCap] = useState(false);
  const [newCapKey, setNewCapKey] = useState('');
  const [newCapName, setNewCapName] = useState('');
  const [newCapCategory, setNewCapCategory] = useState('Engineering');
  const [newCapDesc, setNewCapDesc] = useState('');
  const [newCapProficiency, setNewCapProficiency] = useState<ProficiencyLevel>('intermediate');
  const [capActionNotice, setCapActionNotice] = useState<string | null>(null);
  const [selectedCapHistory, setSelectedCapHistory] = useState<{ id: string; list: SkillExecutionEvidence[] } | null>(null);

  const canonicalAgentId = ch?.agentName || ch?.aliasName || '';

  const fetchCapabilities = useCallback(async () => {
    if (!canonicalAgentId) return;
    setLoadingCaps(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(canonicalAgentId)}/capabilities`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok && Array.isArray(data.capabilities)) {
          setCapabilities(data.capabilities);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingCaps(false);
    }
  }, [canonicalAgentId]);

  useEffect(() => {
    fetchCapabilities();
  }, [fetchCapabilities]);

  const handleAddCapability = async () => {
    if (!newCapKey || !newCapName || !canonicalAgentId) return;
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(canonicalAgentId)}/capabilities`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          capabilityKey: newCapKey,
          capabilityName: newCapName,
          category: newCapCategory,
          description: newCapDesc,
          declaredProficiency: newCapProficiency,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setCapActionNotice('Capability added');
        setShowAddCap(false);
        setNewCapKey('');
        setNewCapName('');
        setNewCapDesc('');
        fetchCapabilities();
        setTimeout(() => setCapActionNotice(null), 3000);
      } else {
        setCapActionNotice(`Error: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      setCapActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleViewHistory = async (capId: string) => {
    if (selectedCapHistory?.id === capId) {
      setSelectedCapHistory(null);
      return;
    }
    try {
      const res = await fetch(`/api/capabilities/${encodeURIComponent(capId)}/history`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok) {
          setSelectedCapHistory({ id: capId, list: data.history || [] });
        }
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteCapability = async (capId: string) => {
    if (!window.confirm('Delete this capability record?')) return;
    try {
      const res = await fetch(`/api/capabilities/${encodeURIComponent(capId)}`, { method: 'DELETE' });
      if (res.ok) {
        setCapActionNotice('Capability deleted');
        fetchCapabilities();
        setTimeout(() => setCapActionNotice(null), 3000);
      } else {
        const data = await res.json().catch(() => ({}));
        if (res.status === 409) {
          alert(`Cannot delete capability: ${data.error || 'Contains historical evidence. Archive it instead.'}`);
        } else {
          alert(data.error || 'Failed to delete capability');
        }
      }
    } catch {
      // ignore
    }
  };

  const handleArchiveCapability = async (capId: string) => {
    const reason = window.prompt('Reason for archiving this capability:', 'Retired by operator');
    if (reason === null) return;
    try {
      const res = await fetch(`/api/capabilities/${encodeURIComponent(capId)}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) {
        setCapActionNotice('Capability archived');
        fetchCapabilities();
        setTimeout(() => setCapActionNotice(null), 3000);
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || 'Failed to archive capability');
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!ch) return;
    setEditName(alias || ch.agentName || '');
    setEditRole(ch.role || (ch.isSubagent ? 'Subagent Worker' : 'Implementation Worker'));
    setEditDepartment(ch.department || 'Software Engineering');
    setEditProfile(ch.profileLabel || '');
    setSavedNotice(false);
  }, [agentId, alias, ch?.agentName, ch?.role, ch?.department, ch?.profileLabel, ch?.isSubagent, ch]);

  if (agentId === null || !ch) return null;

  const meta = officeState.subagentMeta.get(agentId);
  const isSubagent = ch.isSubagent && !!meta;
  const subInfo = subagentCharacters.find((item) => item.id === agentId);
  const tools = isSubagent
    ? (subagentTools[meta.parentAgentId]?.[meta.parentToolId] ?? [])
    : (agentTools[agentId] ?? []);
  const activity = getAgentActivity(tools, ch, agentStatuses[agentId]);
  const status = agentStatuses[agentId] ?? (ch.isActive ? 'active' : 'idle');
  const totalTokens = ch.inputTokens + ch.outputTokens;
  const activityProvider = meta
    ? getProviderName(officeState.characters.get(meta.parentAgentId))
    : getProviderName(ch);
  const title = isSubagent
    ? getSubagentDisplayName(officeState, agentId, aliases, subagentCharacters)
    : alias || ch.agentName || ch.folderName || 'Agent';
  const parentName = meta ? getAgentDisplayName(officeState, meta.parentAgentId, aliases) : null;

  const instanceId = ch.instanceId || `agent-${agentId}`;
  const department = ch.department || 'Software Engineering';
  const profileLabel = ch.profileLabel || '';
  const deptColor = getDepartmentColor(department);
  const pid = extractPid(ch.folderName);

  const handleSave = () => {
    const trimmedName = editName.trim();
    const trimmedRole = editRole.trim();
    const trimmedDept = editDepartment.trim();
    const trimmedProfile = editProfile.trim();

    onAliasChange(agentId, trimmedName);

    if (onSaveIdentity && ch.instanceId) {
      onSaveIdentity(ch.instanceId, {
        agentName: trimmedName || undefined,
        role: trimmedRole || undefined,
        department: trimmedDept || undefined,
        profileLabel: trimmedProfile || undefined,
      });
    }

    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <aside className="absolute top-70 right-10 bottom-80 z-30 w-340 max-w-[calc(100vw_-_20px)] pixel-panel p-10 overflow-y-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-8 mb-8 pb-6 border-b-2 border-border">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full shrink-0"
              style={{ backgroundColor: deptColor }}
              title={`Department: ${department}`}
            />
            <div className="text-lg leading-none truncate font-bold">{title}</div>
          </div>
          <div className="text-2xs text-text-muted leading-none mt-3 flex items-center gap-2">
            <span>{isSubagent ? 'Subagent' : 'Agent'} #{agentId}</span>
            <span>·</span>
            <span style={{ color: deptColor }} className="font-semibold">{department}</span>
            {profileLabel && (
              <>
                <span>·</span>
                <span className="text-accent font-semibold">[{profileLabel}]</span>
              </>
            )}
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} title="Close details">
          ×
        </Button>
      </div>

      {/* Identity Management Form (Non-subagents) */}
      {!isSubagent && (
        <div className="mb-10 bg-bg-dark border-2 border-border p-8 rounded-sm">
          <div className="text-xs font-bold mb-6 flex items-center justify-between">
            <span>Agent Identity & Department</span>
            {savedNotice && (
              <span className="text-status-active text-2xs animate-pulse">Saved!</span>
            )}
          </div>

          <div className="flex flex-col gap-5">
            <div>
              <label className="block text-[11px] text-text-muted mb-2" htmlFor="edit-name">
                Agent Display Name
              </label>
              <input
                id="edit-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="e.g. Atlas, Athena"
                className="w-full bg-bg border border-border text-text text-xs px-4 py-3 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-text-muted mb-2" htmlFor="edit-profile">
                Profile Label (Multi-Account Tag)
              </label>
              <input
                id="edit-profile"
                value={editProfile}
                onChange={(e) => setEditProfile(e.target.value)}
                placeholder="e.g. Account A, Personal, Work"
                className="w-full bg-bg border border-border text-text text-xs px-4 py-3 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-text-muted mb-2" htmlFor="edit-dept">
                Department
              </label>
              <select
                id="edit-dept"
                value={editDepartment}
                onChange={(e) => setEditDepartment(e.target.value)}
                className="w-full bg-bg border border-border text-text text-xs px-4 py-3 outline-none"
              >
                {STANDARD_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-text-muted mb-2" htmlFor="edit-role">
                Team Role
              </label>
              <input
                id="edit-role"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                list="roles-datalist"
                placeholder="e.g. Lead Architect, Implementer"
                className="w-full bg-bg border border-border text-text text-xs px-4 py-3 outline-none"
              />
              <datalist id="roles-datalist">
                {STANDARD_ROLES.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>

            <Button onClick={handleSave} className="w-full mt-2 text-xs py-2">
              Save Identity Changes
            </Button>
          </div>
        </div>
      )}

      {/* Agent Capabilities & Skills (Phase 6B.1) */}
      {!isSubagent && (
        <div className="mb-8 bg-bg-dark border-2 border-border p-6 rounded-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold">Capabilities & Skills</span>
              <span className="text-2xs bg-bg border border-border px-2 py-0.5 rounded-full text-accent font-mono">
                {capabilities.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {capActionNotice && (
                <span className="text-2xs text-status-active animate-pulse">{capActionNotice}</span>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowAddCap(!showAddCap)}
                className="text-2xs py-1 px-2"
              >
                {showAddCap ? 'Cancel' : '+ Add Skill'}
              </Button>
            </div>
          </div>

          {/* Inline Add Capability Form */}
          {showAddCap && (
            <div className="mb-4 p-4 bg-bg border border-border rounded-xs flex flex-col gap-3 text-xs">
              <div className="font-bold text-2xs text-accent uppercase tracking-wider">New Declared Capability</div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-2xs text-text-muted mb-1" htmlFor="new-cap-key">Capability Key</label>
                  <input
                    id="new-cap-key"
                    value={newCapKey}
                    onChange={(e) => setNewCapKey(e.target.value)}
                    placeholder="e.g. data_pipeline"
                    className="w-full bg-bg-dark border border-border px-2 py-1 text-2xs outline-none"
                  />
                </div>
                <div>
                  <label className="block text-2xs text-text-muted mb-1" htmlFor="new-cap-name">Display Name</label>
                  <input
                    id="new-cap-name"
                    value={newCapName}
                    onChange={(e) => setNewCapName(e.target.value)}
                    placeholder="e.g. Data Pipeline"
                    className="w-full bg-bg-dark border border-border px-2 py-1 text-2xs outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-2xs text-text-muted mb-1" htmlFor="new-cap-cat">Category</label>
                  <select
                    id="new-cap-cat"
                    value={newCapCategory}
                    onChange={(e) => setNewCapCategory(e.target.value)}
                    className="w-full bg-bg-dark border border-border px-2 py-1 text-2xs outline-none"
                  >
                    <option value="Orchestration">Orchestration</option>
                    <option value="Engineering">Engineering</option>
                    <option value="Research">Research</option>
                    <option value="Security">Security</option>
                    <option value="Quality">Quality</option>
                    <option value="Data Science">Data Science</option>
                    <option value="Operations">Operations</option>
                  </select>
                </div>
                <div>
                  <label className="block text-2xs text-text-muted mb-1" htmlFor="new-cap-prof">Declared Proficiency</label>
                  <select
                    id="new-cap-prof"
                    value={newCapProficiency}
                    onChange={(e) => setNewCapProficiency(e.target.value as ProficiencyLevel)}
                    className="w-full bg-bg-dark border border-border px-2 py-1 text-2xs outline-none"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                    <option value="expert">Expert</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-2xs text-text-muted mb-1" htmlFor="new-cap-desc">Description</label>
                <input
                  id="new-cap-desc"
                  value={newCapDesc}
                  onChange={(e) => setNewCapDesc(e.target.value)}
                  placeholder="Functional description of this capability"
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-2xs outline-none"
                />
              </div>
              <Button onClick={handleAddCapability} className="w-full py-1 text-2xs mt-1">
                Save Declared Capability
              </Button>
            </div>
          )}

          {/* Capability List */}
          {loadingCaps ? (
            <div className="text-2xs text-text-muted py-2 animate-pulse">Loading capabilities...</div>
          ) : capabilities.length === 0 ? (
            <div className="text-2xs text-text-muted py-2 italic">No capabilities registered yet.</div>
          ) : (
            <div className="flex flex-col gap-3">
              {capabilities.map((cap) => (
                <div
                  key={cap.capabilityId}
                  className="bg-bg border border-border p-3 rounded-xs flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="font-bold flex items-center gap-2">
                      <span>{cap.capabilityName}</span>
                      <span className="text-[10px] text-text-muted font-normal">({cap.category})</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {cap.lifecycleState === 'archived' && (
                        <span
                          className="text-[9px] px-1.5 py-0.5 rounded-xs uppercase font-mono font-semibold bg-zinc-800 text-zinc-400 border border-zinc-600"
                          title={`Archived: ${cap.archiveReason || 'N/A'}`}
                        >
                          archived
                        </span>
                      )}
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded-xs uppercase font-mono font-semibold ${
                          cap.verificationState === 'verified'
                            ? 'bg-emerald-950/40 text-emerald-400 border border-emerald-500/40'
                            : cap.verificationState === 'observed'
                              ? 'bg-blue-950/40 text-blue-400 border border-blue-500/40'
                              : cap.verificationState === 'disputed'
                                ? 'bg-red-950/40 text-red-400 border border-red-500/40'
                                : 'bg-amber-950/40 text-amber-400 border border-amber-500/40'
                        }`}
                      >
                        {cap.verificationState}
                      </span>
                      {cap.lifecycleState !== 'archived' && (
                        <button
                          onClick={() => handleArchiveCapability(cap.capabilityId)}
                          title="Archive capability"
                          className="text-text-muted hover:text-amber-400 text-xs px-1 cursor-pointer"
                        >
                          📦
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteCapability(cap.capabilityId)}
                        title="Delete capability"
                        className="text-text-muted hover:text-red-400 text-xs px-1 cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  {cap.description && (
                    <div className="text-[11px] text-text-muted leading-tight">{cap.description}</div>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-text-muted pt-1 border-t border-border/40">
                    <div className="flex items-center gap-2">
                      <span>
                        Proficiency:{' '}
                        <span className="text-text font-medium capitalize">{cap.declaredProficiency}</span>
                        {cap.evidenceBasedProficiency !== 'unrated' && (
                          <span className="text-accent ml-1 font-mono">
                            (Obs: {cap.evidenceBasedProficiency})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleViewHistory(cap.capabilityId)}
                        className="text-accent hover:underline cursor-pointer"
                      >
                        {cap.evidenceCount} {cap.evidenceCount === 1 ? 'evidence' : 'evidence'}
                      </button>
                    </div>
                  </div>

                  {/* History View Drawer */}
                  {selectedCapHistory?.id === cap.capabilityId && (
                    <div className="mt-2 pt-2 border-t border-border/40 bg-bg-dark p-2 rounded-xs text-[10px]">
                      <div className="font-bold text-accent mb-1">Execution Evidence History</div>
                      {selectedCapHistory.list.length === 0 ? (
                        <div className="text-text-muted italic">No execution evidence recorded yet.</div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {selectedCapHistory.list.map((h) => (
                            <div key={h.historyId} className="flex items-center justify-between border-b border-border/20 pb-1">
                              <div>
                                <span className="font-mono text-text">{h.taskId || 'Direct'}</span>
                                <span className="text-text-muted ml-1.5">({h.evidenceSource})</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className={h.outcome === 'success' ? 'text-emerald-400' : 'text-red-400'}>
                                  {h.outcome}
                                </span>
                                {h.reviewResult && (
                                  <span className="text-accent">[{h.reviewResult}]</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Metadata Specification Grid */}
      <div className="grid grid-cols-[96px_1fr] gap-x-6 gap-y-5 text-xs mb-8">
        <span className="text-text-muted">Instance ID</span>
        <span className="font-mono text-[10px] truncate select-all" title={instanceId}>
          {instanceId}
        </span>

        <span className="text-text-muted">Process ID</span>
        <span>{pid}</span>

        <span className="text-text-muted">Status</span>
        <span className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${status === 'active' ? 'bg-status-active' : 'bg-text-muted'}`}
          />
          <span className="capitalize">{status}</span>
        </span>

        <span className="text-text-muted">Activity</span>
        <span className="truncate" title={activity}>
          {activity}
        </span>

        <span className="text-text-muted">Seat</span>
        <span>{ch.seatId ?? 'none'}</span>

        {parentName && (
          <>
            <span className="text-text-muted">Parent</span>
            <span className="truncate" title={parentName}>
              {parentName}
            </span>
          </>
        )}

        {subInfo?.label && (
          <>
            <span className="text-text-muted">Task</span>
            <span className="truncate" title={subInfo.label}>
              {subInfo.label}
            </span>
          </>
        )}

        <span className="text-text-muted">Workspace</span>
        <span className="truncate" title={ch.folderName}>
          {ch.folderName ?? 'unknown'}
        </span>

        {ch.source && (
          <>
            <span className="text-text-muted">Source</span>
            <span className="capitalize font-mono text-[11px]">{ch.source}</span>
          </>
        )}

        {ch.registeredAt && (
          <>
            <span className="text-text-muted">Registered</span>
            <span className="text-[11px]">
              {new Date(ch.registeredAt).toLocaleTimeString()}
            </span>
          </>
        )}

        {totalTokens > 0 && (
          <>
            <span className="text-text-muted">Tokens</span>
            <span>
              {formatTokens(ch.inputTokens)} in / {formatTokens(ch.outputTokens)} out
            </span>
          </>
        )}
      </div>

      <div className="mt-8">
        <Button onClick={() => onFocusAgent(agentId)} className="w-full">
          Focus Agent
        </Button>
      </div>

      {/* Tools Activity */}
      {tools.length > 0 && (
        <div className="mt-12">
          <div className="text-2xs text-text-muted mb-4 font-bold">Recent activity</div>
          <div className="flex flex-col gap-4">
            {tools
              .slice(-5)
              .reverse()
              .map((tool) => (
                <div
                  key={tool.toolId}
                  className="bg-bg-dark border-2 border-border px-6 py-4 text-2xs"
                  title={cleanActivityText(tool.status, activityProvider)}
                >
                  <div className="truncate">{cleanActivityText(tool.status, activityProvider)}</div>
                  <div className="text-text-muted">
                    {tool.permissionWait ? 'needs approval' : tool.done ? 'done' : 'running'}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Events History */}
      {events.length > 0 && (
        <div className="mt-12">
          <div className="text-2xs text-text-muted mb-4 font-bold">History</div>
          <div className="flex flex-col gap-4">
            {events.slice(0, 6).map((event) => (
              <button
                key={event.id}
                className="bg-bg-dark border-2 border-border px-6 py-4 text-2xs text-left cursor-default"
                title={event.activity}
              >
                <div className="truncate">{event.activity}</div>
                <div className="text-text-muted">
                  {new Date(event.timestamp).toLocaleTimeString()}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
