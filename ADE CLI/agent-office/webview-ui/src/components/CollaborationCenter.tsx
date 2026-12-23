import React, { useMemo, useState } from 'react';

import type {
  AgentMessage,
  AgentMessageType,
  AgentReview,
  FindingSeverity,
  MemoryScope,
  ReviewVerdict,
  SharedMemory,
  TaskHandoff,
} from '../collaboration.js';
import type { OfficeState } from '../office/engine/officeState.js';
import type { ADETask } from '../task.js';
import { vscode } from '../vscodeApi.js';

interface CollaborationCenterProps {
  isOpen: boolean;
  onClose: () => void;
  messages: AgentMessage[];
  handoffs: TaskHandoff[];
  memories: SharedMemory[];
  reviews: AgentReview[];
  collaborationGraph: {
    nodes: Array<{ id: string; name: string; department?: string; messageCount: number }>;
    edges: Array<{ source: string; target: string; type: string; count: number; lastActivity: string }>;
  };
  tasks: ADETask[];
  officeState: OfficeState;
}

type TabType = 'messages' | 'handoffs' | 'memory' | 'reviews' | 'graph';

export const CollaborationCenter: React.FC<CollaborationCenterProps> = ({
  isOpen,
  onClose,
  messages,
  handoffs,
  memories,
  reviews,
  collaborationGraph,
  tasks,
  officeState,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('messages');

  // Modal composers
  const [isNewMessageOpen, setIsNewMessageOpen] = useState(false);
  const [isNewHandoffOpen, setIsNewHandoffOpen] = useState(false);
  const [isNewMemoryOpen, setIsNewMemoryOpen] = useState(false);
  const [isNewReviewOpen, setIsNewReviewOpen] = useState(false);

  // New message state
  const [msgSender, setMsgSender] = useState('');
  const [msgRecipient, setMsgRecipient] = useState('');
  const [msgTeam, setMsgTeam] = useState('');
  const [msgType, setMsgType] = useState<AgentMessageType>('general_message');
  const [msgContent, setMsgContent] = useState('');
  const [msgTaskId, setMsgTaskId] = useState('');

  // New handoff state
  const [hoTaskId, setHoTaskId] = useState('');
  const [hoSource, setHoSource] = useState('');
  const [hoDest, setHoDest] = useState('');
  const [hoObjective, setHoObjective] = useState('');
  const [hoCompleted, setHoCompleted] = useState('');
  const [hoRemaining, setHoRemaining] = useState('');
  const [hoDeliverable, setHoDeliverable] = useState('');
  const [hoWorkspace, setHoWorkspace] = useState('');

  // New memory state
  const [memScope, setMemScope] = useState<MemoryScope>('team');
  const [memTitle, setMemTitle] = useState('');
  const [memSummary, setMemSummary] = useState('');
  const [memTags, setMemTags] = useState('');
  const [memDept, setMemDept] = useState('Software Engineering');
  const [memProject, setMemProject] = useState('ADE Headquarters');
  const [memIsHypothesis, setMemIsHypothesis] = useState(false);

  // New review state
  const [revTaskId, setRevTaskId] = useState('');
  const [revReviewer, setRevReviewer] = useState('');
  const [revAuthor, setRevAuthor] = useState('');
  const [revVerdict, setRevVerdict] = useState<ReviewVerdict>('needs_revision');
  const [revSummary, setRevSummary] = useState('');
  const [revFindingDesc, setRevFindingDesc] = useState('');
  const [revFindingSev, setRevFindingSev] = useState<FindingSeverity>('medium');

  // Search/Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterScope, setFilterScope] = useState<string>('all');
  const [filterVerdict, setFilterVerdict] = useState<string>('all');

  // Available agents list
  const availableAgents = useMemo(() => {
    const list: Array<{ id: string; name: string; department?: string }> = [];
    for (const char of officeState.characters.values()) {
      if (char.instanceId) {
        list.push({
          id: char.instanceId,
          name: char.agentName || `Agent ${char.id}`,
          department: char.department,
        });
      }
    }
    return list;
  }, [officeState]);

  if (!isOpen) return null;

  // Handlers
  const handleSendMessage = () => {
    if (!msgSender || (!msgRecipient && !msgTeam) || !msgContent.trim()) return;
    const senderObj = availableAgents.find((a) => a.id === msgSender);
    const recipientObj = availableAgents.find((a) => a.id === msgRecipient);

    vscode.postMessage({
      type: 'postAgentMessage',
      message: {
        senderAgentId: msgSender,
        senderAgentName: senderObj?.name,
        recipientAgentId: msgRecipient || undefined,
        recipientAgentName: recipientObj?.name,
        recipientTeam: msgTeam || undefined,
        taskId: msgTaskId || undefined,
        messageType: msgType,
        content: msgContent.trim(),
      },
    });

    setMsgContent('');
    setIsNewMessageOpen(false);
  };

  const handleAcknowledgeMessage = (messageId: string) => {
    vscode.postMessage({
      type: 'acknowledgeMessage',
      messageId,
      agentId: 'user',
    });
  };

  const handleCreateHandoff = () => {
    if (!hoTaskId || !hoSource || !hoDest || !hoObjective.trim()) return;
    const srcObj = availableAgents.find((a) => a.id === hoSource);
    const destObj = availableAgents.find((a) => a.id === hoDest);

    vscode.postMessage({
      type: 'createTaskHandoff',
      handoff: {
        currentTaskId: hoTaskId,
        sourceAgentId: hoSource,
        sourceAgentName: srcObj?.name,
        destinationAgentId: hoDest,
        destinationAgentName: destObj?.name,
        objective: hoObjective.trim(),
        completedWork: hoCompleted.trim(),
        remainingWork: hoRemaining.trim(),
        expectedDeliverable: hoDeliverable.trim(),
        workspacePath: hoWorkspace || 'C:\\',
      },
    });

    setIsNewHandoffOpen(false);
  };

  const handleAcceptHandoff = (handoff: TaskHandoff) => {
    vscode.postMessage({
      type: 'acceptTaskHandoff',
      handoffId: handoff.handoffId,
      destinationAgentId: handoff.destinationAgentId,
    });
  };

  const handleRejectHandoff = (handoff: TaskHandoff) => {
    const reason = prompt('Enter rejection reason:') || 'Declined by recipient';
    vscode.postMessage({
      type: 'rejectTaskHandoff',
      handoffId: handoff.handoffId,
      destinationAgentId: handoff.destinationAgentId,
      reason,
    });
  };

  const handleCreateMemory = () => {
    if (!memTitle.trim() || !memSummary.trim()) return;
    vscode.postMessage({
      type: 'createSharedMemory',
      memory: {
        scope: memScope,
        title: memTitle.trim(),
        summary: memSummary.trim(),
        department: memDept,
        projectName: memProject,
        tags: memTags.split(',').map((t) => t.trim()).filter(Boolean),
        isHypothesis: memIsHypothesis,
      },
    });

    setMemTitle('');
    setMemSummary('');
    setIsNewMemoryOpen(false);
  };

  const handleDecideMemory = (memoryId: string, status: 'approved' | 'rejected') => {
    vscode.postMessage({
      type: 'decideSharedMemory',
      memoryId,
      status,
      approvedBy: 'Atlas Supreme (Lead Architect)',
    });
  };

  const handleCreateReview = () => {
    if (!revTaskId || !revReviewer || !revAuthor || !revSummary.trim()) return;
    const revObj = availableAgents.find((a) => a.id === revReviewer);
    const authObj = availableAgents.find((a) => a.id === revAuthor);

    const findings = revFindingDesc.trim()
      ? [{ severity: revFindingSev, description: revFindingDesc.trim() }]
      : [];

    vscode.postMessage({
      type: 'createAgentReview',
      review: {
        taskId: revTaskId,
        reviewerAgentId: revReviewer,
        reviewerAgentName: revObj?.name,
        authorAgentId: revAuthor,
        authorAgentName: authObj?.name,
        verdict: revVerdict,
        findings,
        summary: revSummary.trim(),
      },
    });

    setRevSummary('');
    setRevFindingDesc('');
    setIsNewReviewOpen(false);
  };

  return (
    <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
      <div className="w-[95vw] max-w-6xl h-[90vh] bg-bg border-2 border-border shadow-2xl flex flex-col overflow-hidden text-text">
        {/* Header */}
        <div className="px-5 py-3 bg-bg-dark border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold text-accent">🤝 Collaboration Center</span>
            <span className="text-2xs px-2 py-0.5 rounded-full bg-accent/20 text-accent font-semibold">
              Phase 4 Swarm Intelligence
            </span>
          </div>
          <button
            onClick={onClose}
            className="text-text-muted hover:text-text font-bold text-lg p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Tab Navigation & Action Bar */}
        <div className="flex items-center justify-between px-5 py-2.5 bg-bg-dark/60 border-b border-border">
          <div className="flex gap-2">
            {[
              { id: 'messages', label: `💬 Messages (${messages.length})` },
              { id: 'handoffs', label: `🔄 Handoffs (${handoffs.length})` },
              { id: 'memory', label: `🧠 Shared Memory (${memories.length})` },
              { id: 'reviews', label: `🔎 Peer Reviews (${reviews.length})` },
              { id: 'graph', label: `🕸️ Collaboration Graph` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as TabType)}
                className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer border ${
                  activeTab === tab.id
                    ? 'bg-accent text-text border-accent'
                    : 'bg-btn-bg text-text-muted border-border hover:bg-btn-hover hover:text-text'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div>
            {activeTab === 'messages' && (
              <button
                onClick={() => setIsNewMessageOpen(true)}
                className="px-3 py-1.5 bg-status-success text-bg-dark font-bold rounded text-xs cursor-pointer hover:opacity-90"
              >
                + New Message
              </button>
            )}
            {activeTab === 'handoffs' && (
              <button
                onClick={() => setIsNewHandoffOpen(true)}
                className="px-3 py-1.5 bg-warning text-bg-dark font-bold rounded text-xs cursor-pointer hover:opacity-90"
              >
                + Initiate Handoff
              </button>
            )}
            {activeTab === 'memory' && (
              <button
                onClick={() => setIsNewMemoryOpen(true)}
                className="px-3 py-1.5 bg-accent text-text font-bold rounded text-xs cursor-pointer hover:opacity-90"
              >
                + Add Memory
              </button>
            )}
            {activeTab === 'reviews' && (
              <button
                onClick={() => setIsNewReviewOpen(true)}
                className="px-3 py-1.5 bg-danger text-text font-bold rounded text-xs cursor-pointer hover:opacity-90"
              >
                + Submit Review
              </button>
            )}
          </div>
        </div>

        {/* Tab Content Panels */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
          {/* 1. MESSAGES TAB */}
          {activeTab === 'messages' && (
            <div className="flex flex-col gap-3">
              {messages.length === 0 ? (
                <div className="text-center py-12 text-text-muted italic text-sm">
                  No messages on the central bus yet. Agents communicate here during collaborative workflows.
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.messageId}
                    className="bg-bg-dark border border-border rounded p-3 flex flex-col gap-2 shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-accent">{m.senderAgentName || m.senderAgentId}</span>
                        <span className="text-text-muted">➔</span>
                        <span className="font-bold text-status-success">
                          {m.recipientAgentName || m.recipientAgentId || `Team: ${m.recipientTeam}`}
                        </span>
                        <span className="text-2xs px-1.5 py-0.5 rounded bg-border text-text-muted uppercase font-semibold">
                          {m.messageType.replace('_', ' ')}
                        </span>
                        {m.taskId && (
                          <span className="text-2xs px-1.5 py-0.5 rounded bg-accent/20 text-accent font-mono">
                            Task: {m.taskId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-text-muted">{new Date(m.createdAt).toLocaleTimeString()}</span>
                        {m.status === 'delivered' && (
                          <button
                            onClick={() => handleAcknowledgeMessage(m.messageId)}
                            className="text-2xs px-2 py-0.5 bg-accent text-text rounded font-semibold cursor-pointer"
                          >
                            Acknowledge
                          </button>
                        )}
                        {m.status === 'acknowledged' && (
                          <span className="text-2xs text-status-success font-semibold">✓ Acknowledged</span>
                        )}
                      </div>
                    </div>
                    <div className="bg-bg p-2.5 rounded text-xs font-mono whitespace-pre-wrap leading-relaxed text-text">
                      {m.content}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 2. HANDOFFS TAB */}
          {activeTab === 'handoffs' && (
            <div className="flex flex-col gap-3">
              {handoffs.length === 0 ? (
                <div className="text-center py-12 text-text-muted italic text-sm">
                  No task handoffs recorded. When an agent transfers a task, it appears here.
                </div>
              ) : (
                handoffs.map((h) => (
                  <div
                    key={h.handoffId}
                    className="bg-bg-dark border border-border rounded p-3.5 flex flex-col gap-2.5 shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-warning">{h.sourceAgentName || h.sourceAgentId}</span>
                        <span className="text-text-muted">➔</span>
                        <span className="font-bold text-status-success">
                          {h.destinationAgentName || h.destinationAgentId}
                        </span>
                        <span
                          className={`text-2xs px-2 py-0.5 rounded uppercase font-bold text-bg-dark ${
                            h.status === 'accepted'
                              ? 'bg-status-success'
                              : h.status === 'rejected'
                                ? 'bg-danger text-text'
                                : 'bg-warning'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        {h.status === 'pending' && (
                          <>
                            <button
                              onClick={() => handleAcceptHandoff(h)}
                              className="px-2.5 py-1 bg-status-success text-bg-dark text-2xs font-bold rounded cursor-pointer"
                            >
                              Accept Handoff
                            </button>
                            <button
                              onClick={() => handleRejectHandoff(h)}
                              className="px-2.5 py-1 bg-danger text-text text-2xs font-bold rounded cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-text">{h.objective}</div>
                    <div className="grid grid-cols-2 gap-2 text-2xs">
                      <div className="bg-bg p-2 rounded border border-border">
                        <div className="text-text-muted font-bold mb-1">Completed Work:</div>
                        <div className="text-text">{h.completedWork}</div>
                      </div>
                      <div className="bg-bg p-2 rounded border border-border">
                        <div className="text-text-muted font-bold mb-1">Remaining Work:</div>
                        <div className="text-text">{h.remainingWork}</div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 3. SHARED MEMORY TAB */}
          {activeTab === 'memory' && (
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Search shared knowledge base..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="flex-1 px-3 py-1.5 bg-bg-dark border border-border rounded text-xs text-text focus:outline-none focus:border-accent"
                />
                <select
                  value={filterScope}
                  onChange={(e) => setFilterScope(e.target.value)}
                  className="px-3 py-1.5 bg-bg-dark border border-border rounded text-xs text-text"
                >
                  <option value="all">All Scopes</option>
                  <option value="global">Global (Org)</option>
                  <option value="project">Project</option>
                  <option value="team">Team</option>
                  <option value="agent">Agent</option>
                </select>
              </div>

              {memories.length === 0 ? (
                <div className="text-center py-12 text-text-muted italic text-sm">
                  No memories stored yet. Add knowledge or complete missions to populate shared intelligence.
                </div>
              ) : (
                memories
                  .filter((m) => {
                    if (filterScope !== 'all' && m.scope !== filterScope) return false;
                    if (searchQuery.trim()) {
                      const q = searchQuery.toLowerCase();
                      return (
                        m.title.toLowerCase().includes(q) ||
                        m.summary.toLowerCase().includes(q) ||
                        m.tags.some((t) => t.includes(q))
                      );
                    }
                    return true;
                  })
                  .map((mem) => (
                    <div
                      key={mem.memoryId}
                      className="bg-bg-dark border border-border rounded p-3 flex flex-col gap-2 shadow-sm"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-2xs px-2 py-0.5 rounded font-bold uppercase bg-accent text-text">
                            {mem.scope}
                          </span>
                          <span className="text-sm font-bold text-text">{mem.title}</span>
                          <span
                            className={`text-2xs px-1.5 py-0.5 rounded ${
                              mem.isHypothesis ? 'bg-warning/20 text-warning' : 'bg-status-success/20 text-status-success'
                            }`}
                          >
                            {mem.isHypothesis ? 'Hypothesis' : 'Verified Fact'}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          {mem.approvalStatus === 'pending' && (
                            <>
                              <button
                                onClick={() => handleDecideMemory(mem.memoryId, 'approved')}
                                className="px-2 py-0.5 bg-status-success text-bg-dark text-2xs font-bold rounded cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => handleDecideMemory(mem.memoryId, 'rejected')}
                                className="px-2 py-0.5 bg-danger text-text text-2xs font-bold rounded cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="text-xs text-text leading-relaxed">{mem.summary}</div>
                      <div className="flex gap-1.5 flex-wrap">
                        {mem.tags.map((t) => (
                          <span key={t} className="text-2xs bg-bg border border-border px-1.5 py-0.5 rounded text-accent">
                            #{t}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))
              )}
            </div>
          )}

          {/* 4. PEER REVIEWS TAB */}
          {activeTab === 'reviews' && (
            <div className="flex flex-col gap-3">
              <div className="flex justify-end gap-2">
                <select
                  value={filterVerdict}
                  onChange={(e) => setFilterVerdict(e.target.value)}
                  className="px-3 py-1 bg-bg-dark border border-border rounded text-xs text-text"
                >
                  <option value="all">All Verdicts</option>
                  <option value="approved">Approved</option>
                  <option value="needs_revision">Needs Revision</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              {reviews.length === 0 ? (
                <div className="text-center py-12 text-text-muted italic text-sm">
                  No peer reviews submitted yet. Review outputs before finalizing missions.
                </div>
              ) : (
                reviews
                  .filter((r) => (filterVerdict === 'all' ? true : r.verdict === filterVerdict))
                  .map((r) => (
                    <div
                      key={r.reviewId}
                      className="bg-bg-dark border border-border rounded p-3 flex flex-col gap-2 shadow-sm"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-accent">Reviewer: {r.reviewerAgentName || r.reviewerAgentId}</span>
                          <span className="text-text-muted">➔</span>
                          <span className="font-bold text-text">Author: {r.authorAgentName || r.authorAgentId}</span>
                          <span
                            className={`text-2xs px-2 py-0.5 rounded uppercase font-bold text-bg-dark ${
                              r.verdict === 'approved'
                                ? 'bg-status-success'
                                : r.verdict === 'needs_revision'
                                  ? 'bg-warning'
                                  : 'bg-danger text-text'
                            }`}
                          >
                            {r.verdict.replace('_', ' ')}
                          </span>
                        </div>
                        <span className="text-2xs text-text-muted font-mono">Task: {r.taskId}</span>
                      </div>
                      <div className="text-xs text-text">{r.summary}</div>
                      {r.findings.length > 0 && (
                        <div className="bg-bg border border-border p-2 rounded flex flex-col gap-1">
                          <div className="text-2xs font-bold text-text-muted">Findings ({r.findings.length}):</div>
                          {r.findings.map((f, idx) => (
                            <div key={idx} className="text-2xs flex items-center gap-1.5">
                              <span
                                className={`px-1 py-0.2 rounded uppercase font-bold text-bg-dark ${
                                  f.severity === 'critical'
                                    ? 'bg-danger text-text'
                                    : f.severity === 'high'
                                      ? 'bg-warning'
                                      : 'bg-border text-text'
                                }`}
                              >
                                {f.severity}
                              </span>
                              <span className="text-text">{f.description}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {r.followUpTaskId && (
                        <div className="text-2xs text-warning font-semibold">
                          ⚡ Created follow-up revision subtask: {r.followUpTaskId}
                        </div>
                      )}
                    </div>
                  ))
              )}
            </div>
          )}

          {/* 5. COLLABORATION GRAPH TAB */}
          {activeTab === 'graph' && (
            <div className="bg-bg-dark border border-border rounded p-4 min-h-[350px] flex flex-col gap-3">
              <div className="flex justify-between items-center border-b border-border pb-2">
                <span className="text-sm font-bold text-accent">Swarm Interaction Topology</span>
                <span className="text-xs text-text-muted">
                  Active Nodes: {collaborationGraph.nodes.length} | Real Connections: {collaborationGraph.edges.length}
                </span>
              </div>

              {collaborationGraph.nodes.length === 0 ? (
                <div className="text-center py-12 text-text-muted italic text-sm">
                  No interaction edges generated yet. When agents message, hand off, or review, the real topology is charted here.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {collaborationGraph.nodes.map((node) => (
                    <div
                      key={node.id}
                      className="bg-bg border border-border rounded p-3 flex flex-col gap-1.5 shadow-sm"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-sm text-text">{node.name}</span>
                        <span className="text-2xs bg-accent/20 text-accent font-semibold px-2 py-0.5 rounded">
                          {node.messageCount} actions
                        </span>
                      </div>
                      <div className="text-xs text-text-muted">{node.department || 'Independent'}</div>
                      <div className="text-2xs text-text-muted font-mono">ID: {node.id}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* MODAL: NEW MESSAGE COMPOSER */}
        {isNewMessageOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
            <div className="bg-bg border border-border rounded w-full max-w-lg p-5 flex flex-col gap-3 shadow-xl">
              <div className="flex justify-between items-center border-b border-border pb-2">
                <span className="font-bold text-base text-text">New Agent Message / Broadcast</span>
                <button onClick={() => setIsNewMessageOpen(false)} className="text-text-muted hover:text-text">
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <div>
                  <label className="text-text-muted font-semibold block mb-1">Sender Agent:</label>
                  <select
                    value={msgSender}
                    onChange={(e) => setMsgSender(e.target.value)}
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  >
                    <option value="">Select Sender...</option>
                    {availableAgents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.department || 'Independent'})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Direct Recipient:</label>
                    <select
                      value={msgRecipient}
                      onChange={(e) => {
                        setMsgRecipient(e.target.value);
                        if (e.target.value) setMsgTeam('');
                      }}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">None (Broadcast)</option>
                      {availableAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Or Team Broadcast:</label>
                    <select
                      value={msgTeam}
                      onChange={(e) => {
                        setMsgTeam(e.target.value);
                        if (e.target.value) setMsgRecipient('');
                      }}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">None (Direct)</option>
                      <option value="Executive / Orchestration">Executive</option>
                      <option value="Software Engineering">Software Engineering</option>
                      <option value="Research & Analysis">Research</option>
                      <option value="Security">Security</option>
                      <option value="DevOps / Infrastructure">DevOps</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Message Type:</label>
                    <select
                      value={msgType}
                      onChange={(e) => setMsgType(e.target.value as AgentMessageType)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="general_message">General Message</option>
                      <option value="task_offer">Task Offer</option>
                      <option value="progress_update">Progress Update</option>
                      <option value="clarification_request">Clarification Request</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Related Task (optional):</label>
                    <select
                      value={msgTaskId}
                      onChange={(e) => setMsgTaskId(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">None</option>
                      {tasks.map((t) => (
                        <option key={t.taskId} value={t.taskId}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Message Content:</label>
                  <textarea
                    rows={4}
                    value={msgContent}
                    onChange={(e) => setMsgContent(e.target.value)}
                    placeholder="Enter instructions, findings, or questions..."
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  onClick={() => setIsNewMessageOpen(false)}
                  className="px-3 py-1.5 bg-btn-bg text-text-muted rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSendMessage}
                  disabled={!msgSender || (!msgRecipient && !msgTeam) || !msgContent.trim()}
                  className="px-4 py-1.5 bg-accent text-text font-bold rounded text-xs disabled:opacity-50"
                >
                  Send Message
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: INITIATE HANDOFF COMPOSER */}
        {isNewHandoffOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
            <div className="bg-bg border border-border rounded w-full max-w-lg p-5 flex flex-col gap-3 shadow-xl">
              <div className="flex justify-between items-center border-b border-border pb-2">
                <span className="font-bold text-base text-text">Initiate Task Handoff</span>
                <button onClick={() => setIsNewHandoffOpen(false)} className="text-text-muted hover:text-text">
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <div>
                  <label className="text-text-muted font-semibold block mb-1">Task to Handoff:</label>
                  <select
                    value={hoTaskId}
                    onChange={(e) => {
                      setHoTaskId(e.target.value);
                      const t = tasks.find((x) => x.taskId === e.target.value);
                      if (t) {
                        setHoObjective(t.title);
                        if (t.workspacePath) setHoWorkspace(t.workspacePath);
                      }
                    }}
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  >
                    <option value="">Select Task...</option>
                    {tasks.map((t) => (
                      <option key={t.taskId} value={t.taskId}>
                        {t.title} ({t.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Source Agent:</label>
                    <select
                      value={hoSource}
                      onChange={(e) => setHoSource(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">Select Source...</option>
                      {availableAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Destination Agent:</label>
                    <select
                      value={hoDest}
                      onChange={(e) => setHoDest(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">Select Destination...</option>
                      {availableAgents
                        .filter((a) => a.id !== hoSource)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Handoff Objective:</label>
                  <input
                    type="text"
                    value={hoObjective}
                    onChange={(e) => setHoObjective(e.target.value)}
                    placeholder="Objective for the recipient agent"
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Completed Work:</label>
                    <textarea
                      rows={2}
                      value={hoCompleted}
                      onChange={(e) => setHoCompleted(e.target.value)}
                      placeholder="Summary of what was achieved..."
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Remaining Work:</label>
                    <textarea
                      rows={2}
                      value={hoRemaining}
                      onChange={(e) => setHoRemaining(e.target.value)}
                      placeholder="What the recipient needs to do..."
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Expected Deliverables:</label>
                  <input
                    type="text"
                    value={hoDeliverable}
                    onChange={(e) => setHoDeliverable(e.target.value)}
                    placeholder="e.g. artifacts, code files, test verification"
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  onClick={() => setIsNewHandoffOpen(false)}
                  className="px-3 py-1.5 bg-btn-bg text-text-muted rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateHandoff}
                  disabled={!hoTaskId || !hoSource || !hoDest || !hoObjective.trim()}
                  className="px-4 py-1.5 bg-warning text-bg-dark font-bold rounded text-xs disabled:opacity-50"
                >
                  Initiate Handoff
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: ADD SHARED MEMORY COMPOSER */}
        {isNewMemoryOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
            <div className="bg-bg border border-border rounded w-full max-w-lg p-5 flex flex-col gap-3 shadow-xl">
              <div className="flex justify-between items-center border-b border-border pb-2">
                <span className="font-bold text-base text-text">Add to Shared Intelligence</span>
                <button onClick={() => setIsNewMemoryOpen(false)} className="text-text-muted hover:text-text">
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Scope:</label>
                    <select
                      value={memScope}
                      onChange={(e) => setMemScope(e.target.value as MemoryScope)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="team">Team / Department</option>
                      <option value="project">Project Wide</option>
                      <option value="global">Global (Requires Approval)</option>
                      <option value="agent">Agent Personal</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Department:</label>
                    <input
                      type="text"
                      value={memDept}
                      onChange={(e) => setMemDept(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Project Name:</label>
                    <input
                      type="text"
                      value={memProject}
                      onChange={(e) => setMemProject(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Knowledge Title:</label>
                  <input
                    type="text"
                    value={memTitle}
                    onChange={(e) => setMemTitle(e.target.value)}
                    placeholder="Concise architectural or research finding"
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Knowledge Summary:</label>
                  <textarea
                    rows={3}
                    value={memSummary}
                    onChange={(e) => setMemSummary(e.target.value)}
                    placeholder="Detailed explanation, citations, or specifications..."
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Tags (comma separated):</label>
                    <input
                      type="text"
                      value={memTags}
                      onChange={(e) => setMemTags(e.target.value)}
                      placeholder="architecture, security, api"
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                  <div className="flex items-center gap-2 pt-5">
                    <input
                      type="checkbox"
                      id="hypo-check"
                      checked={memIsHypothesis}
                      onChange={(e) => setMemIsHypothesis(e.target.checked)}
                      className="cursor-pointer"
                    />
                    <label htmlFor="hypo-check" className="text-text font-semibold cursor-pointer">
                      Mark as Hypothesis (not verified fact)
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  onClick={() => setIsNewMemoryOpen(false)}
                  className="px-3 py-1.5 bg-btn-bg text-text-muted rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateMemory}
                  disabled={!memTitle.trim() || !memSummary.trim()}
                  className="px-4 py-1.5 bg-accent text-text font-bold rounded text-xs disabled:opacity-50"
                >
                  Save Knowledge
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: SUBMIT PEER REVIEW COMPOSER */}
        {isNewReviewOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
            <div className="bg-bg border border-border rounded w-full max-w-lg p-5 flex flex-col gap-3 shadow-xl">
              <div className="flex justify-between items-center border-b border-border pb-2">
                <span className="font-bold text-base text-text">Submit Independent Peer Review</span>
                <button onClick={() => setIsNewReviewOpen(false)} className="text-text-muted hover:text-text">
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <div>
                  <label className="text-text-muted font-semibold block mb-1">Task Under Review:</label>
                  <select
                    value={revTaskId}
                    onChange={(e) => setRevTaskId(e.target.value)}
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  >
                    <option value="">Select Task...</option>
                    {tasks.map((t) => (
                      <option key={t.taskId} value={t.taskId}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Reviewer Agent:</label>
                    <select
                      value={revReviewer}
                      onChange={(e) => setRevReviewer(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">Select Reviewer...</option>
                      {availableAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Author Agent:</label>
                    <select
                      value={revAuthor}
                      onChange={(e) => setRevAuthor(e.target.value)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="">Select Author...</option>
                      {availableAgents
                        .filter((a) => a.id !== revReviewer)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Verdict:</label>
                  <select
                    value={revVerdict}
                    onChange={(e) => setRevVerdict(e.target.value as ReviewVerdict)}
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  >
                    <option value="approved">Approved (High Quality)</option>
                    <option value="needs_revision">Needs Revision (Spawns follow-up task)</option>
                    <option value="rejected">Rejected (Fundamental issues)</option>
                  </select>
                </div>

                <div>
                  <label className="text-text-muted font-semibold block mb-1">Review Summary:</label>
                  <textarea
                    rows={2}
                    value={revSummary}
                    onChange={(e) => setRevSummary(e.target.value)}
                    placeholder="Detailed audit summary and recommendations..."
                    className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-text-muted font-semibold block mb-1">Key Finding (optional):</label>
                    <input
                      type="text"
                      value={revFindingDesc}
                      onChange={(e) => setRevFindingDesc(e.target.value)}
                      placeholder="e.g. Unhandled error in file parsing"
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    />
                  </div>
                  <div>
                    <label className="text-text-muted font-semibold block mb-1">Severity:</label>
                    <select
                      value={revFindingSev}
                      onChange={(e) => setRevFindingSev(e.target.value as FindingSeverity)}
                      className="w-full bg-bg-dark border border-border p-2 rounded text-text"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  onClick={() => setIsNewReviewOpen(false)}
                  className="px-3 py-1.5 bg-btn-bg text-text-muted rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateReview}
                  disabled={!revTaskId || !revReviewer || !revAuthor || !revSummary.trim()}
                  className="px-4 py-1.5 bg-danger text-text font-bold rounded text-xs disabled:opacity-50"
                >
                  Submit Review
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
