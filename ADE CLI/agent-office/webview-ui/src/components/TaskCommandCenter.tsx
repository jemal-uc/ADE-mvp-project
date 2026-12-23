import { useEffect, useMemo, useState } from 'react';

import {
  type PlannedRoutingPreview,
  resolvePlannedRouting,
  type RuntimeProfile,
} from '../../../shared/runtime.js';
import { STANDARD_DEPARTMENTS, STANDARD_ROLES } from '../identity.js';
import type { OfficeState } from '../office/engine/officeState.js';
import {
  type ADETask,
  type ADETaskApproval,
  PRIORITY_COLORS,
  STATUS_COLORS,
  type TaskPriority,
  type TaskStatus,
} from '../task.js';
import { vscode } from '../vscodeApi.js';
import { Button } from './ui/Button.js';
import { Modal } from './ui/Modal.js';

interface TaskCommandCenterProps {
  isOpen: boolean;
  onClose: () => void;
  tasks: ADETask[];
  approvals: ADETaskApproval[];
  officeState: OfficeState;
}

export function TaskCommandCenter({
  isOpen,
  onClose,
  tasks,
  approvals,
  officeState,
}: TaskCommandCenterProps) {
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState<string>('all');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [selectedTask, setSelectedTask] = useState<ADETask | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isAddingSubtask, setIsAddingSubtask] = useState(false);

  // Form states for new task
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDept, setNewDept] = useState('Software Engineering');
  const [newRole, setNewRole] = useState('Implementation Worker');
  const [newPriority, setNewPriority] = useState<TaskPriority>('normal');
  const [newAssignInstanceId, setNewAssignInstanceId] = useState('');
  const [newRequiresApproval, setNewRequiresApproval] = useState(false);
  const [newWorkspace, setNewWorkspace] = useState('');
  const [runtimeProfiles, setRuntimeProfiles] = useState<RuntimeProfile[]>([]);
  const [newRuntimeProfileId, setNewRuntimeProfileId] = useState<string>('');

  useEffect(() => {
    if (isOpen || isCreating) {
      void fetch('/api/runtimes')
        .then((res) => res.json())
        .then((data) => {
          if (data && data.ok && Array.isArray(data.profiles)) {
            setRuntimeProfiles(data.profiles);
          }
        })
        .catch(() => {
          /* ignore fetch error in non-standalone or disconnected mode */
        });
    }
  }, [isOpen, isCreating]);

  // Extract available running agents from officeState and registered runtime profiles
  const availableAgents = useMemo(() => {
    const list: Array<{ instanceId: string; name: string; department?: string; role?: string }> = [];
    const seen = new Set<string>();

    for (const char of officeState.characters.values()) {
      if (char.instanceId) {
        seen.add(char.instanceId.toLowerCase());
        seen.add((char.agentName || '').toLowerCase());
        list.push({
          instanceId: char.instanceId,
          name: char.agentName || `Agent ${char.id}`,
          department: char.department,
          role: char.role,
        });
      }
    }

    // Include registered agents from runtime profiles if not yet in canvas characters
    for (const p of runtimeProfiles) {
      if (Array.isArray(p.associatedAgentIds)) {
        for (const agentName of p.associatedAgentIds) {
          if (!seen.has(agentName.toLowerCase())) {
            seen.add(agentName.toLowerCase());
            list.push({
              instanceId: agentName,
              name: agentName,
              department: p.runtimeProfileId.includes('research') ? 'Research & Analysis' : 'Software Engineering',
              role: 'Implementation Worker',
            });
          }
        }
      }
    }

    return list;
  }, [officeState, runtimeProfiles]);

  const [serverRoutingPreview, setServerRoutingPreview] = useState<PlannedRoutingPreview | null>(null);

  useEffect(() => {
    if (selectedTask) {
      setServerRoutingPreview(null);
      void fetch(`/api/tasks/${encodeURIComponent(selectedTask.taskId)}/routing-preview`)
        .then((res) => res.json())
        .then((data) => {
          if (data && data.ok && data.preview) {
            setServerRoutingPreview(data.preview);
          }
        })
        .catch(() => {
          /* ignore fetch error in non-standalone or disconnected mode */
        });
    }
  }, [selectedTask]);

  const plannedRouting = useMemo(() => {
    if (!selectedTask) return null;
    if (serverRoutingPreview) return serverRoutingPreview;

    const assignedAgent = availableAgents.find(
      (a) =>
        (selectedTask.assignedInstanceId &&
          a.instanceId.toLowerCase() === selectedTask.assignedInstanceId.toLowerCase()) ||
        (selectedTask.assignedAgentName &&
          a.name.toLowerCase() === selectedTask.assignedAgentName.toLowerCase()) ||
        (selectedTask.agentId && a.name.toLowerCase() === selectedTask.agentId.toLowerCase()),
    );

    return resolvePlannedRouting(
      selectedTask,
      assignedAgent
        ? {
            agentName: assignedAgent.name,
            instanceId: assignedAgent.instanceId,
            department: assignedAgent.department,
          }
        : undefined,
      runtimeProfiles,
    );
  }, [selectedTask, serverRoutingPreview, availableAgents, runtimeProfiles]);

  const latestExecution = useMemo(() => {
    if (!selectedTask) return null;
    if (selectedTask.executionHistory && selectedTask.executionHistory.length > 0) {
      return selectedTask.executionHistory[selectedTask.executionHistory.length - 1];
    }
    return null;
  }, [selectedTask]);

  const hasExecutionRecord = Boolean(
    latestExecution ||
      selectedTask?.currentExecutionId ||
      selectedTask?.workerPid ||
      (selectedTask?.status === 'running' && selectedTask?.boundRuntimeProfileId) ||
      ((selectedTask?.status === 'completed' || selectedTask?.status === 'failed') &&
        selectedTask?.boundRuntimeProfileId),
  );

  // Filter tasks
  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filterDept !== 'all' && t.requiredDepartment !== filterDept) return false;
      if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.taskId.toLowerCase().includes(q) ||
          (t.assignedAgentName && t.assignedAgentName.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [tasks, filterDept, filterPriority, search]);

  // Group into Kanban columns
  const columns: { id: string; label: string; statuses: TaskStatus[]; color: string }[] = [
    { id: 'queued', label: 'Queued / Draft', statuses: ['draft', 'queued'], color: STATUS_COLORS.queued },
    { id: 'assigned', label: 'Assigned', statuses: ['assigned'], color: STATUS_COLORS.assigned },
    { id: 'running', label: 'Running', statuses: ['running'], color: STATUS_COLORS.running },
    { id: 'approval', label: 'Awaiting Approval', statuses: ['waiting_approval'], color: STATUS_COLORS.waiting_approval },
    { id: 'blocked', label: 'Blocked', statuses: ['blocked'], color: STATUS_COLORS.blocked },
    { id: 'completed', label: 'Completed', statuses: ['completed', 'failed', 'cancelled'], color: STATUS_COLORS.completed },
  ];

  const handleCreateTask = () => {
    if (!newTitle.trim()) return;

    const assignedAgent = availableAgents.find((a) => a.instanceId === newAssignInstanceId);

    vscode.postMessage({
      type: 'createTask',
      task: {
        title: newTitle.trim(),
        description: newDesc.trim(),
        requiredDepartment: newDept,
        requiredRole: newRole,
        priority: newPriority,
        assignedInstanceId: newAssignInstanceId || undefined,
        assignedAgentName: assignedAgent?.name,
        requiresApproval: newRequiresApproval,
        workspacePath: newWorkspace.trim() || undefined,
        requiredRuntimeProfileId: newRuntimeProfileId || undefined,
      },
      autoDispatch: !newRequiresApproval,
    });

    setNewTitle('');
    setNewDesc('');
    setNewAssignInstanceId('');
    setNewRuntimeProfileId('');
    setIsCreating(false);
  };

  const handleCreateSubtask = () => {
    if (!selectedTask || !newTitle.trim()) return;

    vscode.postMessage({
      type: 'createSubtask',
      parentTaskId: selectedTask.taskId,
      subtask: {
        title: newTitle.trim(),
        description: newDesc.trim(),
        requiredDepartment: newDept,
        requiredRole: newRole,
        priority: newPriority,
      },
    });

    setNewTitle('');
    setNewDesc('');
    setIsAddingSubtask(false);
  };

  const handleDispatch = (taskId: string) => {
    vscode.postMessage({ type: 'dispatchTask', taskId });
  };

  const handleCancel = (taskId: string) => {
    vscode.postMessage({ type: 'cancelTask', taskId, reason: 'Cancelled by user from Command Center' });
  };

  const handleDelete = (taskId: string) => {
    vscode.postMessage({ type: 'deleteTask', taskId });
    setSelectedTask(null);
  };

  const handleApprovalDecision = (
    approvalId: string,
    decision: 'approved' | 'rejected' | 'deferred',
  ) => {
    vscode.postMessage({
      type: 'decideApproval',
      approvalId,
      decision,
      decidedBy: 'user',
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 bg-black/60 flex items-center justify-center p-6">
      <div className="bg-bg border-4 border-border shadow-pixel w-full max-w-7xl h-[88vh] flex flex-col overflow-hidden">
        {/* Header Bar */}
        <div className="flex items-center justify-between p-6 border-b-2 border-border bg-bg-dark">
          <div className="flex items-center gap-6">
            <span className="text-accent-bright text-xl font-bold uppercase tracking-wider">
              ADE Command Center — Mission & Task Board
            </span>
            <div className="flex items-center gap-3 text-xs">
              <span className="bg-bg px-3 py-1 border border-border text-text-muted">
                Total: <strong className="text-text">{tasks.length}</strong>
              </span>
              <span className="bg-bg px-3 py-1 border border-border text-text-muted">
                Running:{' '}
                <strong className="text-emerald-400">
                  {tasks.filter((t) => t.status === 'running').length}
                </strong>
              </span>
              <span className="bg-bg px-3 py-1 border border-border text-text-muted">
                Approvals:{' '}
                <strong className="text-amber-400">
                  {approvals.filter((a) => a.status === 'pending').length}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <Button
              variant="accent"
              size="sm"
              onClick={() => {
                setNewTitle('');
                setNewDesc('');
                setIsCreating(true);
              }}
            >
              + New Mission
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} title="Close Command Center">
              x
            </Button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 p-4 border-b border-border bg-bg text-xs">
          <div className="flex items-center gap-4 flex-1 min-w-[280px]">
            <input
              type="text"
              placeholder="Search tasks by title, description, agent..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-bg-dark border border-border text-text px-4 py-2 w-full max-w-md focus:border-accent outline-none"
            />
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-text-muted">Dept:</span>
              <select
                value={filterDept}
                onChange={(e) => setFilterDept(e.target.value)}
                className="bg-bg-dark border border-border text-text px-3 py-1 outline-none text-xs"
              >
                <option value="all">All Departments</option>
                {STANDARD_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-text-muted">Priority:</span>
              <select
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                className="bg-bg-dark border border-border text-text px-3 py-1 outline-none text-xs"
              >
                <option value="all">All Priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>
        </div>

        {/* Pending Approvals Notification Bar */}
        {approvals.filter((a) => a.status === 'pending').length > 0 && (
          <div className="bg-amber-950/40 border-b border-amber-500/40 px-6 py-2.5 flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <span className="text-amber-400 font-bold uppercase text-2xs animate-pulse">
                Action Required:
              </span>
              <span className="text-amber-200">
                {approvals.filter((a) => a.status === 'pending').length} mission(s) awaiting approval.
              </span>
            </div>
            <div className="flex items-center gap-2">
              {approvals
                .filter((a) => a.status === 'pending')
                .slice(0, 2)
                .map((a) => (
                  <div key={a.approvalId} className="flex items-center gap-2 bg-bg px-2 py-1 border border-border">
                    <span className="truncate max-w-[140px] text-2xs font-mono">{a.actionDetails}</span>
                    <Button variant="accent" size="sm" onClick={() => handleApprovalDecision(a.approvalId, 'approved')}>
                      Approve
                    </Button>
                    <Button
                      variant="default"
                      size="sm"
                      className="text-red-400 hover:text-red-300"
                      onClick={() => handleApprovalDecision(a.approvalId, 'rejected')}
                    >
                      Reject
                    </Button>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Kanban Columns */}
        <div className="flex-1 overflow-x-auto p-4 flex gap-4 bg-bg-dark/40">
          {columns.map((col) => {
            const colTasks = filteredTasks.filter((t) => col.statuses.includes(t.status));
            return (
              <div
                key={col.id}
                className="w-80 min-w-[280px] flex flex-col bg-bg border-2 border-border shadow-sm overflow-hidden"
              >
                {/* Column Header */}
                <div
                  className="p-3 border-b-2 border-border flex items-center justify-between bg-bg-dark font-semibold text-xs"
                  style={{ borderTop: `3px solid ${col.color}` }}
                >
                  <span className="text-text uppercase tracking-wide">{col.label}</span>
                  <span className="bg-bg px-2 py-0.5 border border-border text-text-muted text-2xs">
                    {colTasks.length}
                  </span>
                </div>

                {/* Column Cards Container */}
                <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-3">
                  {colTasks.length === 0 ? (
                    <div className="text-center text-text-muted text-xs py-8 italic">No tasks</div>
                  ) : (
                    colTasks.map((task) => (
                      <div
                        key={task.taskId}
                        onClick={() => setSelectedTask(task)}
                        className="bg-bg-dark border border-border hover:border-accent p-3 cursor-pointer transition-colors shadow-pixel text-left flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-2xs px-1.5 py-0.5 font-bold uppercase"
                            style={{
                              backgroundColor: `${PRIORITY_COLORS[task.priority]}22`,
                              color: PRIORITY_COLORS[task.priority],
                              border: `1px solid ${PRIORITY_COLORS[task.priority]}`,
                            }}
                          >
                            {task.priority}
                          </span>
                          <span className="text-2xs text-text-muted font-mono">
                            {task.taskId.slice(-8)}
                          </span>
                        </div>

                        <div className="text-sm font-semibold text-text leading-tight line-clamp-2">
                          {task.title}
                        </div>

                        {task.requiredDepartment && (
                          <div className="text-2xs text-accent truncate">
                            {task.requiredDepartment}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-2 border-t border-border/50 text-2xs text-text-muted">
                          <div className="truncate">
                            {task.assignedAgentName ? (
                              <span className="text-text font-medium">
                                🤖 {task.assignedAgentName}
                              </span>
                            ) : (
                              <span className="italic text-text-muted">Unassigned</span>
                            )}
                          </div>
                          {task.subtaskIds && task.subtaskIds.length > 0 && (
                            <span className="text-text-muted font-mono">
                              ↳ {task.subtaskIds.length} sub
                            </span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Task Detail Modal */}
        {selectedTask && (
          <Modal
            isOpen={Boolean(selectedTask)}
            onClose={() => setSelectedTask(null)}
            title={`Mission: ${selectedTask.title}`}
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="flex flex-col gap-5 text-xs text-text">
              {/* Status & Priority Strip */}
              <div className="flex flex-wrap items-center gap-3 pb-3 border-b border-border">
                <span
                  className="px-3 py-1 font-bold uppercase text-white"
                  style={{ backgroundColor: STATUS_COLORS[selectedTask.status] }}
                >
                  {selectedTask.status.replace('_', ' ')}
                </span>
                <span
                  className="px-3 py-1 font-bold uppercase"
                  style={{
                    backgroundColor: `${PRIORITY_COLORS[selectedTask.priority]}22`,
                    color: PRIORITY_COLORS[selectedTask.priority],
                    border: `1px solid ${PRIORITY_COLORS[selectedTask.priority]}`,
                  }}
                >
                  Priority: {selectedTask.priority}
                </span>
                <span className="text-text-muted font-mono">ID: {selectedTask.taskId}</span>
              </div>

              {/* Description */}
              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Objective & Instructions
                </label>
                <div className="p-3 bg-bg-dark border border-border whitespace-pre-wrap font-sans text-sm leading-relaxed">
                  {selectedTask.description || '(No detailed description provided)'}
                </div>
              </div>

              {/* Section A: Planned Routing Preview (Pre-Dispatch Policy) */}
              <div className="p-3 bg-bg-dark border border-border flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-accent-bright font-bold uppercase text-2xs tracking-wider">
                      Planned Routing Preview (Pre-Dispatch)
                    </span>
                    <span className="text-2xs px-2 py-0.5 bg-bg border border-border text-text font-medium">
                      {selectedTask.requiredRuntimeProfileId ? 'Explicit Selection' : 'Auto-Schedule'}
                    </span>
                  </div>
                  {plannedRouting && (
                    <span
                      className={`text-2xs font-semibold px-2 py-0.5 border ${
                        plannedRouting.allowed && plannedRouting.isVerified && plannedRouting.isOnline
                          ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-400'
                          : !plannedRouting.allowed
                            ? 'bg-red-950/40 border-red-500/50 text-red-400'
                            : 'bg-amber-950/40 border-amber-500/50 text-amber-400'
                      }`}
                    >
                      {plannedRouting.allowed && plannedRouting.isVerified && plannedRouting.isOnline
                        ? '✓ Ready to Route'
                        : !plannedRouting.allowed
                          ? '✗ Routing Rejected'
                          : '⚠ Warning'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-text-muted block text-2xs">Selected Runtime (Operator Input)</span>
                    <span className="font-semibold text-text">
                      {selectedTask.requiredRuntimeProfileId ? (
                        <span className="text-accent font-mono">{selectedTask.requiredRuntimeProfileId}</span>
                      ) : (
                        <span className="text-text-muted italic">(Auto-Schedule by Eligible Runtime)</span>
                      )}
                    </span>
                  </div>

                  <div>
                    <span className="text-text-muted block text-2xs">Predicted Target Runtime</span>
                    <span className="font-semibold">
                      {plannedRouting ? (
                        <span
                          className={
                            plannedRouting.predictedProfileId === 'profile-research-isolated'
                              ? 'text-purple-400'
                              : 'text-text'
                          }
                        >
                          {plannedRouting.predictedProfileDisplayLabel} ({plannedRouting.predictedProfileId})
                        </span>
                      ) : (
                        <span className="text-text-muted">Resolving policy...</span>
                      )}
                    </span>
                  </div>

                  <div>
                    <span className="text-text-muted block text-2xs">Routing Mode</span>
                    <span className="font-medium text-text">
                      {plannedRouting?.routingMode === 'explicit'
                        ? 'Explicit Policy Pinning'
                        : 'Dynamic Affinity Resolution'}
                    </span>
                  </div>

                  <div>
                    <span className="text-text-muted block text-2xs">Runtime Verification & State</span>
                    <span>
                      {plannedRouting ? (
                        <span
                          className={
                            plannedRouting.isVerified && plannedRouting.isOnline
                              ? 'text-emerald-400 font-medium'
                              : 'text-amber-400 font-medium'
                          }
                        >
                          {plannedRouting.isVerified ? 'Verified' : 'Unverified'} [
                          {plannedRouting.isOnline ? 'Online' : 'Offline'}]
                        </span>
                      ) : (
                        '-'
                      )}
                    </span>
                  </div>

                  <div className="col-span-2">
                    <span className="text-text-muted block text-2xs">Routing Decision Rationale</span>
                    <span className="font-mono text-accent text-2xs bg-bg p-1.5 border border-border block">
                      {plannedRouting?.decisionRationale || '(Evaluating policy...)'}
                    </span>
                  </div>

                  {plannedRouting?.runnerEndpoint && (
                    <div>
                      <span className="text-text-muted block text-2xs">Target Runner Endpoint</span>
                      <span className="font-mono text-text text-2xs">{plannedRouting.runnerEndpoint}</span>
                    </div>
                  )}

                  {plannedRouting?.osUserContextId && (
                    <div>
                      <span className="text-text-muted block text-2xs">Target OS User Context (Predicted)</span>
                      <span className="font-mono text-text text-2xs">{plannedRouting.osUserContextId}</span>
                    </div>
                  )}

                  {plannedRouting?.error && (
                    <div className="col-span-2 p-2 bg-red-950/40 border border-red-500/50 text-red-300 text-2xs font-mono">
                      ⚠ {plannedRouting.error}
                    </div>
                  )}
                </div>
              </div>

              {/* Section B: Actual Execution Provenance (Physical Process Identity) */}
              <div className="p-3 bg-bg-dark border border-border flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-accent-bright font-bold uppercase text-2xs tracking-wider">
                      Actual Execution Provenance
                    </span>
                    <span
                      className={`text-2xs px-2 py-0.5 border font-medium ${
                        hasExecutionRecord
                          ? selectedTask.status === 'running'
                            ? 'bg-blue-950/40 border-blue-500/50 text-blue-400 animate-pulse'
                            : selectedTask.status === 'completed'
                              ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-400'
                              : 'bg-red-950/40 border-red-500/50 text-red-400'
                          : 'bg-amber-950/40 border-amber-500/50 text-amber-400'
                      }`}
                    >
                      {hasExecutionRecord
                        ? selectedTask.status === 'running'
                          ? 'Active Execution'
                          : `Executed (${selectedTask.status})`
                        : 'Not executed yet'}
                    </span>
                  </div>
                  {hasExecutionRecord && (
                    <span className="text-2xs font-mono text-text-muted">
                      ID: {latestExecution?.executionId || selectedTask.currentExecutionId || '-'}
                    </span>
                  )}
                </div>

                {!hasExecutionRecord ? (
                  <div className="p-3 bg-bg border border-border flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-amber-400 font-bold uppercase text-2xs">Not Executed Yet</span>
                      <span className="text-2xs text-text-muted">
                        This mission is awaiting administrative approval and dispatch. No worker process has been
                        spawned, and no OS account context or credentials have been claimed.
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-2xs font-mono text-text-muted pt-2 border-t border-border">
                      <div>
                        <span className="text-text-muted block text-3xs uppercase">Logical Agent</span>
                        <span className="text-text">
                          🤖 {selectedTask.agentId || selectedTask.assignedAgentName || 'Auto-Scheduled / None'}
                        </span>
                      </div>
                      <div>
                        <span className="text-text-muted block text-3xs uppercase">Resident Process</span>
                        <span className="text-text">
                          {selectedTask.residentPid
                            ? `PID ${selectedTask.residentPid}`
                            : selectedTask.assignedPid
                              ? `PID ${selectedTask.assignedPid}`
                              : 'None / Idle'}
                        </span>
                      </div>
                      <div>
                        <span className="text-text-muted block text-3xs uppercase">Worker Process</span>
                        <span className="text-text-muted">Not spawned yet</span>
                      </div>
                      <div>
                        <span className="text-text-muted block text-3xs uppercase">OS Execution Context</span>
                        <span className="text-text-muted">Not claimed yet</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-text-muted block text-2xs">Actual Runtime Profile</span>
                      <span className="font-semibold text-text">
                        {latestExecution?.boundRuntimeProfileId ||
                          selectedTask.boundRuntimeProfileId ||
                          selectedTask.executionProfileId ||
                          'Unknown Profile'}
                      </span>
                    </div>

                    <div>
                      <span className="text-text-muted block text-2xs">Profile Verification State</span>
                      <span>
                        {selectedTask.profileVerified || latestExecution?.profileVerified ? (
                          <span className="text-emerald-400 font-medium">Verified Identity Context</span>
                        ) : (
                          <span className="text-amber-400 font-medium">Unverified Runtime</span>
                        )}
                      </span>
                    </div>

                    <div>
                      <span className="text-text-muted block text-2xs">Actual OS User Context</span>
                      <span className="font-mono text-text text-2xs">
                        {latestExecution?.osUserContextId || selectedTask.osUserContextId || 'Host Default'}
                      </span>
                    </div>

                    <div>
                      <span className="text-text-muted block text-2xs">Execution Worker</span>
                      <span className="font-mono text-text text-2xs">
                        {latestExecution?.workerPid
                          ? `PID ${latestExecution.workerPid}`
                          : selectedTask.workerPid
                            ? `PID ${selectedTask.workerPid}`
                            : selectedTask.status === 'running'
                              ? 'Active Worker'
                              : 'Idle / Exited'}
                      </span>
                    </div>

                    <div>
                      <span className="text-text-muted block text-2xs">Resident Process</span>
                      <span className="font-mono text-text text-2xs">
                        {selectedTask.residentPid
                          ? `PID ${selectedTask.residentPid}`
                          : selectedTask.assignedPid
                            ? `PID ${selectedTask.assignedPid}`
                            : 'None / Idle'}
                      </span>
                    </div>

                    <div>
                      <span className="text-text-muted block text-2xs">Runner Endpoint</span>
                      <span className="font-mono text-accent text-2xs">
                        {latestExecution?.runnerEndpoint ||
                          selectedTask.runnerEndpoint ||
                          'Local Process (Direct Spawner)'}
                      </span>
                    </div>

                    <div className="col-span-2">
                      <span className="text-text-muted block text-2xs">Execution ID</span>
                      <span className="font-mono text-text-muted text-2xs">
                        {latestExecution?.executionId || selectedTask.currentExecutionId || '-'}
                      </span>
                    </div>

                    {selectedTask.routingDecisionRationale && (
                      <div className="col-span-2">
                        <span className="text-text-muted block text-2xs">Routing Decision Rationale (Dispatched)</span>
                        <span className="font-mono text-text-muted text-2xs">
                          {selectedTask.routingDecisionRationale}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="border-t border-border pt-2 text-2xs">
                  <span className="text-text-muted block text-3xs uppercase">Target Workspace Directory</span>
                  <span className="text-text font-mono break-all block">
                    {selectedTask.workspacePath || 'Default Workspace'}
                  </span>
                </div>
              </div>

              {/* Execution History & Observability Audit Trail */}
              {selectedTask.executionHistory && selectedTask.executionHistory.length > 0 && (
                <div>
                  <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                    Execution Accounting & Audit History ({selectedTask.executionHistory.length} attempts)
                  </label>
                  <div className="border border-border bg-bg-dark overflow-x-auto">
                    <table className="w-full text-left text-2xs">
                      <thead className="bg-bg border-b border-border text-text-muted uppercase">
                        <tr>
                          <th className="p-2">Execution ID</th>
                          <th className="p-2">Worker PID</th>
                          <th className="p-2">Status</th>
                          <th className="p-2">Duration</th>
                          <th className="p-2">Artifacts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40 font-mono">
                        {selectedTask.executionHistory.map((exec) => (
                          <tr key={exec.executionId} className="hover:bg-bg/40">
                            <td className="p-2 truncate max-w-[120px]">{exec.executionId}</td>
                            <td className="p-2">{exec.workerPid ? `PID ${exec.workerPid}` : '-'}</td>
                            <td className="p-2 uppercase" style={{ color: STATUS_COLORS[exec.status as TaskStatus] || STATUS_COLORS.draft }}>
                              {exec.status}
                            </td>
                            <td className="p-2">{typeof exec.durationMs === 'number' ? `${exec.durationMs}ms` : '-'}</td>
                            <td className="p-2 truncate max-w-[140px] text-accent">
                              {exec.artifacts && exec.artifacts.length > 0 ? exec.artifacts.join(', ') : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Results & Execution Feedback */}
              {selectedTask.resultSummary && (
                <div>
                  <label className="text-2xs font-semibold uppercase text-emerald-400 block mb-1">
                    Execution Result
                  </label>
                  <div className="p-3 bg-emerald-950/20 border border-emerald-600/40 text-emerald-300 font-mono text-2xs whitespace-pre-wrap">
                    {selectedTask.resultSummary}
                  </div>
                </div>
              )}

              {selectedTask.errorSummary && (
                <div>
                  <label className="text-2xs font-semibold uppercase text-red-400 block mb-1">
                    Execution Error / Security Failure Note
                  </label>
                  <div className="p-3 bg-red-950/20 border border-red-600/40 text-red-300 font-mono text-2xs whitespace-pre-wrap">
                    {selectedTask.errorSummary}
                  </div>
                </div>
              )}

              {/* Subtasks Section */}
              <div className="border-t border-border pt-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-2xs font-semibold uppercase text-text-muted">
                    Subtasks & Delegations ({selectedTask.subtaskIds?.length || 0})
                  </span>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => {
                      setNewTitle('');
                      setNewDesc('');
                      setIsAddingSubtask(true);
                    }}
                  >
                    + Add Subtask
                  </Button>
                </div>

                {selectedTask.subtaskIds && selectedTask.subtaskIds.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {selectedTask.subtaskIds.map((subId) => {
                      const sub = tasks.find((t) => t.taskId === subId);
                      return (
                        <div
                          key={subId}
                          onClick={() => sub && setSelectedTask(sub)}
                          className="flex items-center justify-between p-2 bg-bg-dark border border-border hover:border-accent cursor-pointer"
                        >
                          <span className="font-medium truncate">{sub?.title || subId}</span>
                          <span
                            className="text-2xs px-2 py-0.5 uppercase"
                            style={{ color: sub ? STATUS_COLORS[sub.status] : STATUS_COLORS.draft }}
                          >
                            {sub?.status || 'unknown'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-text-muted italic text-2xs">No child subtasks defined</div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-4 border-t border-border">
                <Button
                  variant="default"
                  size="sm"
                  className="text-red-400 hover:text-red-300"
                  onClick={() => handleDelete(selectedTask.taskId)}
                >
                  Delete Task
                </Button>

                <div className="flex items-center gap-3">
                  {selectedTask.status === 'running' && (
                    <Button
                      variant="default"
                      size="sm"
                      className="text-red-400 hover:text-red-300"
                      onClick={() => handleCancel(selectedTask.taskId)}
                    >
                      Cancel Execution
                    </Button>
                  )}

                  {(selectedTask.status === 'draft' ||
                    selectedTask.status === 'queued' ||
                    selectedTask.status === 'assigned') && (
                    <Button
                      variant="accent"
                      size="sm"
                      onClick={() => {
                        handleDispatch(selectedTask.taskId);
                        setSelectedTask(null);
                      }}
                    >
                      Dispatch Now
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Modal>
        )}

        {/* Task Creation Modal */}
        {isCreating && (
          <Modal
            isOpen={isCreating}
            onClose={() => setIsCreating(false)}
            title="Create New Mission"
            className="w-full max-w-xl"
          >
            <div className="flex flex-col gap-4 text-xs text-text">
              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Mission Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Implement Multi-Account Authentication Tests"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Prompt / Detailed Instructions
                </label>
                <textarea
                  rows={4}
                  placeholder="Provide precise objectives, files to modify, or requirements..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent font-sans"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                    Department
                  </label>
                  <select
                    value={newDept}
                    onChange={(e) => setNewDept(e.target.value)}
                    className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none"
                  >
                    {STANDARD_DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                    Required Role
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none"
                  >
                    {STANDARD_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                    Priority
                  </label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                    className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>

                <div>
                  <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                    Assign Specific Agent
                  </label>
                  <select
                    value={newAssignInstanceId}
                    onChange={(e) => setNewAssignInstanceId(e.target.value)}
                    className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none"
                  >
                    <option value="">(Auto-Schedule by Scheduler)</option>
                    {availableAgents.map((ag) => (
                      <option key={ag.instanceId} value={ag.instanceId}>
                        {ag.name} ({ag.department || 'General'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Execution Runtime Profile
                </label>
                <select
                  value={newRuntimeProfileId}
                  onChange={(e) => setNewRuntimeProfileId(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent"
                >
                  <option value="">(Auto-Schedule by Eligible Runtime)</option>
                  {runtimeProfiles.map((p) => {
                    const isOnline = p.status === 'online';
                    const isVerified = p.verificationStatus === 'verified';
                    const badge = isOnline && isVerified ? '✓ Online' : !isVerified ? '⚠ Unverified' : '✗ Offline';
                    const disabled = !isOnline || !isVerified;
                    return (
                      <option
                        key={p.runtimeProfileId}
                        value={p.runtimeProfileId}
                        disabled={disabled}
                      >
                        {p.displayLabel} [{badge}]
                      </option>
                    );
                  })}
                </select>
                {newRuntimeProfileId ? (
                  <span className="text-2xs text-emerald-400 block mt-1 font-mono">
                    ✓ Explicit Policy Pinning: Mission will be strictly bound to "{newRuntimeProfileId}".
                  </span>
                ) : (
                  <span className="text-2xs text-text-muted mt-1 block">
                    Auto-Schedule: Scheduler will dynamically resolve to the optimal verified runtime at dispatch based on agent and department affinities.
                  </span>
                )}
              </div>

              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Target Workspace Path (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. C:\Users\berto\Downloads\Portofolio\ADE CLI"
                  value={newWorkspace}
                  onChange={(e) => setNewWorkspace(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent"
                />
              </div>

              <div className="flex items-center gap-3 pt-2">
                <input
                  type="checkbox"
                  id="requiresApprovalCheck"
                  checked={newRequiresApproval}
                  onChange={(e) => setNewRequiresApproval(e.target.checked)}
                  className="cursor-pointer"
                />
                <label htmlFor="requiresApprovalCheck" className="text-xs cursor-pointer">
                  Require Administrative Approval before execution starts
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
                <Button variant="ghost" size="sm" onClick={() => setIsCreating(false)}>
                  Cancel
                </Button>
                <Button
                  variant="accent"
                  size="sm"
                  onClick={handleCreateTask}
                  disabled={!newTitle.trim()}
                >
                  Create & Launch Mission
                </Button>
              </div>
            </div>
          </Modal>
        )}

        {/* Add Subtask Modal */}
        {isAddingSubtask && (
          <Modal
            isOpen={isAddingSubtask}
            onClose={() => setIsAddingSubtask(false)}
            title="Add Child Subtask"
            className="w-full max-w-lg"
          >
            <div className="flex flex-col gap-4 text-xs text-text">
              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Subtask Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Run Jest unit test suite"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="text-2xs font-semibold uppercase text-text-muted block mb-1">
                  Instructions
                </label>
                <textarea
                  rows={3}
                  placeholder="Specific subtask requirements..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full bg-bg-dark border border-border text-text px-3 py-2 outline-none focus:border-accent font-sans"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-border">
                <Button variant="ghost" size="sm" onClick={() => setIsAddingSubtask(false)}>
                  Cancel
                </Button>
                <Button
                  variant="accent"
                  size="sm"
                  onClick={handleCreateSubtask}
                  disabled={!newTitle.trim()}
                >
                  Add Subtask
                </Button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </div>
  );
}
