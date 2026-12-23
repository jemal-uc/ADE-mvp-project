/**
 * Phase 4: Collaboration Manager
 *
 * Implements persistent Central Agent Message Bus, Task Handoff System,
 * Shared Memory Knowledge Base with Governance, and Peer Review Engine.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  type AgentMessage,
  type AgentMessageType,
  type AgentReview,
  CURRENT_COLLABORATION_SCHEMA_VERSION,
  type MemoryApprovalStatus,
  type MemoryScope,
  type ReviewVerdict,
  sanitizeAgentMessage,
  sanitizeAgentReview,
  sanitizeSharedMemory,
  sanitizeTaskHandoff,
  type SharedMemory,
  type TaskHandoff,
  type TaskHandoffStatus,
} from '../../shared/collaboration.js';
import type { IdentityRegistry } from './identityRegistry.js';
import type { TaskManager } from './taskManager.js';

export interface CollaborationManagerOptions {
  storageDir?: string;
  identityRegistry?: IdentityRegistry;
  taskManager?: TaskManager;
}

export type CollaborationEventType =
  | 'messageCreated'
  | 'messageUpdated'
  | 'handoffCreated'
  | 'handoffUpdated'
  | 'memoryCreated'
  | 'memoryUpdated'
  | 'reviewCreated';

export interface CollaborationEvent {
  eventId: string;
  type: CollaborationEventType;
  timestamp: string;
  data: Record<string, unknown>;
}

export class CollaborationManager {
  private readonly storageDir: string;
  private readonly messagesFilePath: string;
  private readonly handoffsFilePath: string;
  private readonly memoryFilePath: string;
  private readonly reviewsFilePath: string;

  private identityRegistry?: IdentityRegistry;
  private taskManager?: TaskManager;

  private messages = new Map<string, AgentMessage>();
  private handoffs = new Map<string, TaskHandoff>();
  private memories = new Map<string, SharedMemory>();
  private reviews = new Map<string, AgentReview>();

  private eventListeners: ((event: CollaborationEvent) => void)[] = [];

  constructor(options: CollaborationManagerOptions = {}) {
    this.storageDir = path.resolve(options.storageDir || path.join(os.homedir(), '.agent-office'));
    this.messagesFilePath = path.join(this.storageDir, 'messages.json');
    this.handoffsFilePath = path.join(this.storageDir, 'handoffs.json');
    this.memoryFilePath = path.join(this.storageDir, 'memory.json');
    this.reviewsFilePath = path.join(this.storageDir, 'reviews.json');

    this.identityRegistry = options.identityRegistry;
    this.taskManager = options.taskManager;

    this.load();
  }

  public onCollaborationEvent(listener: (event: CollaborationEvent) => void): () => void {
    this.eventListeners.push(listener);
    return () => {
      this.eventListeners = this.eventListeners.filter((l) => l !== listener);
    };
  }

  private emitEvent(type: CollaborationEventType, data: Record<string, unknown>): void {
    const event: CollaborationEvent = {
      eventId: `collab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      timestamp: new Date().toISOString(),
      data,
    };

    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[CollaborationManager] Event listener error:', err);
      }
    }
  }

  // --- Persistence Methods ---

  public load(): void {
    this.messages.clear();
    this.handoffs.clear();
    this.memories.clear();
    this.reviews.clear();

    // 1. Messages
    if (fs.existsSync(this.messagesFilePath)) {
      try {
        const raw = fs.readFileSync(this.messagesFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as { messages?: Record<string, AgentMessage> };
        if (parsed?.messages && typeof parsed.messages === 'object') {
          for (const [id, msg] of Object.entries(parsed.messages)) {
            if (msg && typeof msg === 'object') {
              this.messages.set(id, sanitizeAgentMessage(msg));
            }
          }
        }
      } catch (err) {
        console.warn(`[CollaborationManager] Warning: could not load ${this.messagesFilePath}:`, err);
      }
    }

    // 2. Handoffs
    if (fs.existsSync(this.handoffsFilePath)) {
      try {
        const raw = fs.readFileSync(this.handoffsFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as { handoffs?: Record<string, TaskHandoff> };
        if (parsed?.handoffs && typeof parsed.handoffs === 'object') {
          for (const [id, h] of Object.entries(parsed.handoffs)) {
            if (h && typeof h === 'object') {
              this.handoffs.set(id, sanitizeTaskHandoff(h));
            }
          }
        }
      } catch (err) {
        console.warn(`[CollaborationManager] Warning: could not load ${this.handoffsFilePath}:`, err);
      }
    }

    // 3. Memory
    if (fs.existsSync(this.memoryFilePath)) {
      try {
        const raw = fs.readFileSync(this.memoryFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as { memories?: Record<string, SharedMemory> };
        if (parsed?.memories && typeof parsed.memories === 'object') {
          for (const [id, m] of Object.entries(parsed.memories)) {
            if (m && typeof m === 'object') {
              this.memories.set(id, sanitizeSharedMemory(m));
            }
          }
        }
      } catch (err) {
        console.warn(`[CollaborationManager] Warning: could not load ${this.memoryFilePath}:`, err);
      }
    }

    // 4. Reviews
    if (fs.existsSync(this.reviewsFilePath)) {
      try {
        const raw = fs.readFileSync(this.reviewsFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as { reviews?: Record<string, AgentReview> };
        if (parsed?.reviews && typeof parsed.reviews === 'object') {
          for (const [id, r] of Object.entries(parsed.reviews)) {
            if (r && typeof r === 'object') {
              this.reviews.set(id, sanitizeAgentReview(r));
            }
          }
        }
      } catch (err) {
        console.warn(`[CollaborationManager] Warning: could not load ${this.reviewsFilePath}:`, err);
      }
    }
  }

  public save(): void {
    try {
      fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });

      // Save helper
      const writeAtomic = (filePath: string, prefix: string, payload: unknown) => {
        const tmp = path.join(this.storageDir, `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
        fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 });
        try {
          fs.renameSync(tmp, filePath);
        } catch {
          fs.copyFileSync(tmp, filePath);
          try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        }
      };

      writeAtomic(this.messagesFilePath, 'messages', {
        schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        messages: Object.fromEntries(this.messages.entries()),
      });

      writeAtomic(this.handoffsFilePath, 'handoffs', {
        schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        handoffs: Object.fromEntries(this.handoffs.entries()),
      });

      writeAtomic(this.memoryFilePath, 'memory', {
        schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        memories: Object.fromEntries(this.memories.entries()),
      });

      writeAtomic(this.reviewsFilePath, 'reviews', {
        schemaVersion: CURRENT_COLLABORATION_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        reviews: Object.fromEntries(this.reviews.entries()),
      });
    } catch (err) {
      console.error('[CollaborationManager] Failed to persist collaboration data:', err);
    }
  }

  // --- Central Agent Message Bus Methods ---

  public postMessage(rawMsg: Partial<AgentMessage>): AgentMessage {
    const clean = sanitizeAgentMessage(rawMsg);

    if (!clean.senderAgentId) {
      throw new Error('Message must specify senderAgentId');
    }
    if (!clean.recipientAgentId && !clean.recipientTeam) {
      throw new Error('Message must specify either recipientAgentId or recipientTeam');
    }

    // Deduplication by messageId if already posted
    if (this.messages.has(clean.messageId)) {
      return this.messages.get(clean.messageId)!;
    }

    clean.deliveredAt = new Date().toISOString();
    clean.status = 'delivered';

    this.messages.set(clean.messageId, clean);
    this.save();

    this.emitEvent('messageCreated', { message: clean });
    return clean;
  }

  public getMessages(filter: {
    conversationId?: string;
    taskId?: string;
    agentId?: string;
    team?: string;
    messageType?: AgentMessageType;
  } = {}): AgentMessage[] {
    let list = Array.from(this.messages.values());

    if (filter.conversationId) {
      list = list.filter((m) => m.conversationId === filter.conversationId);
    }
    if (filter.taskId) {
      list = list.filter((m) => m.taskId === filter.taskId || m.parentTaskId === filter.taskId);
    }
    if (filter.agentId) {
      list = list.filter((m) => m.senderAgentId === filter.agentId || m.recipientAgentId === filter.agentId);
    }
    if (filter.team) {
      list = list.filter((m) => m.recipientTeam === filter.team);
    }
    if (filter.messageType) {
      list = list.filter((m) => m.messageType === filter.messageType);
    }

    return list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  public acknowledgeMessage(messageId: string, acknowledgingAgentId: string): AgentMessage | null {
    const msg = this.messages.get(messageId);
    if (!msg) return null;

    msg.status = 'acknowledged';
    msg.acknowledgedAt = new Date().toISOString();

    this.messages.set(messageId, msg);
    this.save();

    this.emitEvent('messageUpdated', { message: msg, acknowledgedBy: acknowledgingAgentId });
    return msg;
  }

  // --- Task Handoff Methods ---

  public createHandoff(rawHandoff: Partial<TaskHandoff>): TaskHandoff {
    const clean = sanitizeTaskHandoff(rawHandoff);

    if (!clean.currentTaskId) {
      throw new Error('Task handoff must reference a valid currentTaskId');
    }
    if (!clean.sourceAgentId) {
      throw new Error('Task handoff must specify sourceAgentId');
    }
    if (!clean.destinationAgentId) {
      throw new Error('Task handoff must specify destinationAgentId');
    }
    if (clean.sourceAgentId === clean.destinationAgentId) {
      throw new Error('Source and destination agent cannot be the same for a handoff');
    }

    // Circular handoff prevention: check historical handoffs for this task
    const taskHandoffs = Array.from(this.handoffs.values()).filter(
      (h) => h.currentTaskId === clean.currentTaskId,
    );

    if (taskHandoffs.length >= 6) {
      throw new Error(`Handoff limit reached (max 6 handoffs per task chain) to prevent infinite loops`);
    }

    const previousAgents = new Set<string>();
    for (const h of taskHandoffs) {
      previousAgents.add(h.sourceAgentId);
    }
    if (previousAgents.has(clean.destinationAgentId)) {
      throw new Error(`Circular handoff detected: Agent '${clean.destinationAgentId}' has already processed this task`);
    }

    this.handoffs.set(clean.handoffId, clean);

    // Automatically post a task_handoff message on the message bus
    this.postMessage({
      conversationId: `conv-${clean.currentTaskId}`,
      senderAgentId: clean.sourceAgentId,
      senderAgentName: clean.sourceAgentName,
      recipientAgentId: clean.destinationAgentId,
      recipientAgentName: clean.destinationAgentName,
      taskId: clean.currentTaskId,
      parentTaskId: clean.parentTaskId,
      messageType: 'task_handoff',
      content: `[TASK HANDOFF] Objective: ${clean.objective}\nCompleted Work: ${clean.completedWork}\nRemaining Work: ${clean.remainingWork}`,
      artifactReferences: clean.relevantArtifactPaths,
    });

    this.save();
    this.emitEvent('handoffCreated', { handoff: clean });
    return clean;
  }

  public acceptHandoff(handoffId: string, destinationAgentId: string): TaskHandoff {
    const handoff = this.handoffs.get(handoffId);
    if (!handoff) {
      throw new Error(`Handoff '${handoffId}' not found`);
    }
    if (handoff.destinationAgentId !== destinationAgentId) {
      throw new Error(`Agent '${destinationAgentId}' is not the designated recipient of handoff '${handoffId}'`);
    }
    if (handoff.status !== 'pending') {
      throw new Error(`Cannot accept handoff in status '${handoff.status}'`);
    }

    handoff.status = 'accepted';
    handoff.acceptedAt = new Date().toISOString();

    // If TaskManager is available, reassign task or create subtask for recipient
    if (this.taskManager) {
      const existingTask = this.taskManager.getTask(handoff.currentTaskId);
      if (existingTask) {
        this.taskManager.updateTask(handoff.currentTaskId, {
          assignedAgentName: handoff.destinationAgentName || handoff.destinationAgentId,
          assignedInstanceId: handoff.destinationAgentId,
          assignmentReason: `Handed off from ${handoff.sourceAgentName || handoff.sourceAgentId}`,
          status: 'assigned',
        });
      }
    }

    // Post acceptance message
    this.postMessage({
      conversationId: `conv-${handoff.currentTaskId}`,
      senderAgentId: handoff.destinationAgentId,
      senderAgentName: handoff.destinationAgentName,
      recipientAgentId: handoff.sourceAgentId,
      recipientAgentName: handoff.sourceAgentName,
      taskId: handoff.currentTaskId,
      parentTaskId: handoff.parentTaskId,
      messageType: 'handoff_acceptance',
      content: `Handoff accepted. Taking ownership of remaining work: ${handoff.remainingWork}`,
    });

    this.handoffs.set(handoffId, handoff);
    this.save();
    this.emitEvent('handoffUpdated', { handoff });
    return handoff;
  }

  public rejectHandoff(handoffId: string, destinationAgentId: string, reason: string): TaskHandoff {
    const handoff = this.handoffs.get(handoffId);
    if (!handoff) {
      throw new Error(`Handoff '${handoffId}' not found`);
    }
    if (handoff.destinationAgentId !== destinationAgentId) {
      throw new Error(`Agent '${destinationAgentId}' is not the designated recipient of handoff '${handoffId}'`);
    }
    if (handoff.status !== 'pending') {
      throw new Error(`Cannot reject handoff in status '${handoff.status}'`);
    }

    handoff.status = 'rejected';
    handoff.rejectionReason = reason;

    // Post rejection message
    this.postMessage({
      conversationId: `conv-${handoff.currentTaskId}`,
      senderAgentId: handoff.destinationAgentId,
      senderAgentName: handoff.destinationAgentName,
      recipientAgentId: handoff.sourceAgentId,
      recipientAgentName: handoff.sourceAgentName,
      taskId: handoff.currentTaskId,
      parentTaskId: handoff.parentTaskId,
      messageType: 'task_rejection',
      content: `Handoff rejected: ${reason}`,
    });

    this.handoffs.set(handoffId, handoff);
    this.save();
    this.emitEvent('handoffUpdated', { handoff });
    return handoff;
  }

  public getHandoffs(filter: {
    currentTaskId?: string;
    parentTaskId?: string;
    agentId?: string;
    status?: TaskHandoffStatus;
  } = {}): TaskHandoff[] {
    let list = Array.from(this.handoffs.values());

    if (filter.currentTaskId) {
      list = list.filter((h) => h.currentTaskId === filter.currentTaskId);
    }
    if (filter.parentTaskId) {
      list = list.filter((h) => h.parentTaskId === filter.parentTaskId);
    }
    if (filter.agentId) {
      list = list.filter((h) => h.sourceAgentId === filter.agentId || h.destinationAgentId === filter.agentId);
    }
    if (filter.status) {
      list = list.filter((h) => h.status === filter.status);
    }

    return list.sort((a, b) => new Date(b.handoffTimestamp).getTime() - new Date(a.handoffTimestamp).getTime());
  }

  // --- Shared Memory & Knowledge Base Methods ---

  public createMemory(rawMem: Partial<SharedMemory>): SharedMemory {
    const clean = sanitizeSharedMemory(rawMem);

    if (!clean.title || !clean.summary) {
      throw new Error('Shared memory entry must specify title and summary');
    }

    // Governance: Global scope cannot be created approved unless explicitly designated
    if (clean.scope === 'global' && clean.approvalStatus !== 'approved') {
      clean.approvalStatus = 'pending';
    }

    this.memories.set(clean.memoryId, clean);
    this.save();

    this.emitEvent('memoryCreated', { memory: clean });
    return clean;
  }

  public decideMemory(memoryId: string, status: MemoryApprovalStatus, approvedBy: string): SharedMemory {
    const mem = this.memories.get(memoryId);
    if (!mem) {
      throw new Error(`Memory entry '${memoryId}' not found`);
    }

    mem.approvalStatus = status;
    mem.approvedBy = approvedBy;
    mem.approvedAt = new Date().toISOString();
    mem.updatedAt = new Date().toISOString();

    this.memories.set(memoryId, mem);
    this.save();

    this.emitEvent('memoryUpdated', { memory: mem });
    return mem;
  }

  public searchMemory(filter: {
    q?: string;
    scope?: MemoryScope;
    department?: string;
    projectName?: string;
    agentId?: string;
    tags?: string[];
    approvalStatus?: MemoryApprovalStatus;
  } = {}): SharedMemory[] {
    let list = Array.from(this.memories.values());

    if (filter.scope) {
      list = list.filter((m) => m.scope === filter.scope);
    }
    if (filter.department) {
      list = list.filter((m) => m.department === filter.department);
    }
    if (filter.projectName) {
      list = list.filter((m) => m.projectName === filter.projectName);
    }
    if (filter.agentId) {
      list = list.filter((m) => m.ownerAgentId === filter.agentId || m.createdBy === filter.agentId);
    }
    if (filter.approvalStatus) {
      list = list.filter((m) => m.approvalStatus === filter.approvalStatus);
    }
    if (Array.isArray(filter.tags) && filter.tags.length > 0) {
      const lowerTags = filter.tags.map((t) => t.toLowerCase());
      list = list.filter((m) => m.tags.some((t) => lowerTags.includes(t)));
    }
    if (filter.q) {
      const q = filter.q.toLowerCase();
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.summary.toLowerCase().includes(q) ||
          m.tags.some((t) => t.includes(q)) ||
          (m.projectName && m.projectName.toLowerCase().includes(q)),
      );
    }

    return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  // --- Peer Review & Quality Assurance Methods ---

  public createReview(rawReview: Partial<AgentReview>): AgentReview {
    const clean = sanitizeAgentReview(rawReview);

    if (!clean.taskId) {
      throw new Error('Peer review must specify a valid taskId');
    }
    if (!clean.reviewerAgentId) {
      throw new Error('Peer review must specify reviewerAgentId');
    }
    if (!clean.authorAgentId) {
      throw new Error('Peer review must specify authorAgentId');
    }

    // Strict Governance: Prevent self-approval!
    if (clean.reviewerAgentId === clean.authorAgentId) {
      throw new Error('Governance Violation: Reviewer cannot be the same as the author (self-approval prohibited)');
    }

    // Critical finding check: if critical findings exist, verdict cannot be approved
    const hasCritical = clean.findings.some((f) => f.severity === 'critical');
    if (hasCritical && clean.verdict === 'approved') {
      throw new Error('Governance Violation: Review with critical findings cannot be approved');
    }

    this.reviews.set(clean.reviewId, clean);

    // Automatically post review_result message to author
    this.postMessage({
      conversationId: `conv-${clean.taskId}`,
      senderAgentId: clean.reviewerAgentId,
      senderAgentName: clean.reviewerAgentName,
      recipientAgentId: clean.authorAgentId,
      recipientAgentName: clean.authorAgentName,
      taskId: clean.taskId,
      messageType: 'review_result',
      content: `[PEER REVIEW VERDICT: ${clean.verdict.toUpperCase()}]\n${clean.summary}\nFindings: ${clean.findings.length} issues identified.`,
    });

    // If verdict is needs_revision, and TaskManager exists, we can create a revision task
    if (clean.verdict === 'needs_revision' && this.taskManager) {
      const original = this.taskManager.getTask(clean.taskId);
      if (original) {
        const revisionTask = this.taskManager.createSubtask(clean.taskId, {
          title: `Address Peer Review Findings for: ${original.title}`,
          description: `Review Findings by ${clean.reviewerAgentName || clean.reviewerAgentId}:\n\n${clean.summary}\n\nPlease revise code artifacts and submit for re-review.`,
          requiredDepartment: original.requiredDepartment,
          requiredRole: original.requiredRole,
          assignedAgentName: original.assignedAgentName,
          assignedInstanceId: original.assignedInstanceId,
          workspacePath: original.workspacePath,
          priority: 'high',
        });
        clean.followUpTaskId = revisionTask.taskId;
      }
    }

    this.save();
    this.emitEvent('reviewCreated', { review: clean });
    return clean;
  }

  public getReviews(filter: {
    taskId?: string;
    reviewerAgentId?: string;
    authorAgentId?: string;
    verdict?: ReviewVerdict;
  } = {}): AgentReview[] {
    let list = Array.from(this.reviews.values());

    if (filter.taskId) {
      list = list.filter((r) => r.taskId === filter.taskId);
    }
    if (filter.reviewerAgentId) {
      list = list.filter((r) => r.reviewerAgentId === filter.reviewerAgentId);
    }
    if (filter.authorAgentId) {
      list = list.filter((r) => r.authorAgentId === filter.authorAgentId);
    }
    if (filter.verdict) {
      list = list.filter((r) => r.verdict === filter.verdict);
    }

    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  // --- Collaboration Graph Generator ---

  public getCollaborationGraph(): {
    nodes: Array<{ id: string; name: string; department?: string; messageCount: number }>;
    edges: Array<{ source: string; target: string; type: string; count: number; lastActivity: string }>;
  } {
    const nodeMap = new Map<string, { id: string; name: string; department?: string; messageCount: number }>();
    const edgeMap = new Map<string, { source: string; target: string; type: string; count: number; lastActivity: string }>();

    const getOrCreateNode = (id: string, name?: string) => {
      if (!nodeMap.has(id)) {
        let department: string | undefined = undefined;
        if (this.identityRegistry) {
          const idRecord = this.identityRegistry.get(id) || this.identityRegistry.list().find((a) => a.agentName === id);
          if (idRecord) department = idRecord.department;
        }
        nodeMap.set(id, { id, name: name || id, department, messageCount: 0 });
      }
      return nodeMap.get(id)!;
    };

    // 1. Process messages
    for (const msg of this.messages.values()) {
      const senderNode = getOrCreateNode(msg.senderAgentId, msg.senderAgentName);
      senderNode.messageCount++;

      if (msg.recipientAgentId) {
        const recipientNode = getOrCreateNode(msg.recipientAgentId, msg.recipientAgentName);
        recipientNode.messageCount++;

        const edgeKey = `msg:${msg.senderAgentId}->${msg.recipientAgentId}`;
        const existing = edgeMap.get(edgeKey) || {
          source: msg.senderAgentId,
          target: msg.recipientAgentId,
          type: 'message',
          count: 0,
          lastActivity: msg.createdAt,
        };
        existing.count++;
        if (new Date(msg.createdAt).getTime() > new Date(existing.lastActivity).getTime()) {
          existing.lastActivity = msg.createdAt;
        }
        edgeMap.set(edgeKey, existing);
      }
    }

    // 2. Process handoffs
    for (const h of this.handoffs.values()) {
      getOrCreateNode(h.sourceAgentId, h.sourceAgentName);
      getOrCreateNode(h.destinationAgentId, h.destinationAgentName);

      const edgeKey = `handoff:${h.sourceAgentId}->${h.destinationAgentId}`;
      const existing = edgeMap.get(edgeKey) || {
        source: h.sourceAgentId,
        target: h.destinationAgentId,
        type: 'handoff',
        count: 0,
        lastActivity: h.handoffTimestamp,
      };
      existing.count++;
      edgeMap.set(edgeKey, existing);
    }

    // 3. Process reviews
    for (const r of this.reviews.values()) {
      getOrCreateNode(r.reviewerAgentId, r.reviewerAgentName);
      getOrCreateNode(r.authorAgentId, r.authorAgentName);

      const edgeKey = `review:${r.reviewerAgentId}->${r.authorAgentId}`;
      const existing = edgeMap.get(edgeKey) || {
        source: r.reviewerAgentId,
        target: r.authorAgentId,
        type: 'review',
        count: 0,
        lastActivity: r.createdAt,
      };
      existing.count++;
      edgeMap.set(edgeKey, existing);
    }

    return {
      nodes: Array.from(nodeMap.values()),
      edges: Array.from(edgeMap.values()),
    };
  }
}
