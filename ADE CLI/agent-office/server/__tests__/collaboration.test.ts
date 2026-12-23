/**
 * Phase 4 Collaboration Test Suite
 *
 * Validates:
 * 1. Central Agent Message Bus (delivery, ack, filtering, secret redaction, broadcast)
 * 2. Task Handoff System (creation, acceptance, rejection, circular handoff detection)
 * 3. Shared Memory & Governance (scopes, secret redaction, search, approval gating)
 * 4. Peer Review & QA (independent reviewer, self-approval prevention, critical findings, revision tasks)
 * 5. Collaboration Orchestration & Graph Generation
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CollaborationManager } from '../src/collaborationManager.js';
import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('Phase 4: Collaboration & Multi-Agent Architecture', () => {
  let tempDir: string;
  let identityRegistry: IdentityRegistry;
  let taskManager: TaskManager;
  let collaborationManager: CollaborationManager;
  let taskDispatcher: TaskDispatcher;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-test-'));
    identityRegistry = new IdentityRegistry({ filePath: path.join(tempDir, 'identities.json') });
    taskManager = new TaskManager({ storageDir: tempDir });
    collaborationManager = new CollaborationManager({
      storageDir: tempDir,
      identityRegistry,
      taskManager,
    });
    taskDispatcher = new TaskDispatcher({
      taskManager,
      identityRegistry,
      collaborationManager,
      mockMode: true,
    });

    // Register test agents
    identityRegistry.register({
      instanceId: 'inst-atlas-1',
      agentName: 'Atlas Supreme',
      processId: 1001,
      role: 'Chief AI Architect',
      department: 'Executive / Orchestration',
      profileLabel: 'Account Production Alpha',
    });

    identityRegistry.register({
      instanceId: 'inst-athena-2',
      agentName: 'Athena',
      processId: 1002,
      role: 'Research Analyst',
      department: 'Research & Analysis',
      profileLabel: 'Account B',
    });

    identityRegistry.register({
      instanceId: 'inst-apollo-3',
      agentName: 'Apollo',
      processId: 1003,
      role: 'Security Auditor',
      department: 'Security',
      profileLabel: 'Account C',
    });

    identityRegistry.register({
      instanceId: 'inst-goose-4',
      agentName: 'Goose',
      processId: 1004,
      role: 'Software Engineer',
      department: 'Software Engineering',
      profileLabel: 'Account Production Alpha',
    });
  });

  afterEach(() => {
    taskDispatcher.cleanup();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  describe('1. Central Agent Message Bus', () => {
    it('sends and delivers agent-to-agent messages with secret redaction', () => {
      const msg = collaborationManager.postMessage({
        conversationId: 'conv-arch-1',
        senderAgentId: 'inst-atlas-1',
        senderAgentName: 'Atlas Supreme',
        recipientAgentId: 'inst-athena-2',
        recipientAgentName: 'Athena',
        messageType: 'clarification_request',
        content: 'Please research auth token ya29.a0AfH6SM... and API key AIzaSyA12345678901234567890123456789012.',
      });

      expect(msg.messageId).toBeDefined();
      expect(msg.status).toBe('delivered');
      expect(msg.deliveredAt).toBeDefined();
      expect(msg.content).not.toContain('ya29.');
      expect(msg.content).not.toContain('AIzaSy');
      expect(msg.content).toContain('[REDACTED_SECRET]');
    });

    it('supports team broadcasts', () => {
      collaborationManager.postMessage({
        conversationId: 'conv-all-hands',
        senderAgentId: 'inst-atlas-1',
        recipientTeam: 'Software Engineering',
        messageType: 'progress_update',
        content: 'Architecture phase 4 design published.',
      });

      const teamMessages = collaborationManager.getMessages({ team: 'Software Engineering' });
      expect(teamMessages.length).toBe(1);
      expect(teamMessages[0].recipientTeam).toBe('Software Engineering');
    });

    it('acknowledges messages with timestamp and agent ID', () => {
      const msg = collaborationManager.postMessage({
        conversationId: 'conv-1',
        senderAgentId: 'inst-atlas-1',
        recipientAgentId: 'inst-goose-4',
        messageType: 'task_offer',
        content: 'Implement feature X',
      });

      const acked = collaborationManager.acknowledgeMessage(msg.messageId, 'inst-goose-4');
      expect(acked?.status).toBe('acknowledged');
      expect(acked?.acknowledgedAt).toBeDefined();
    });

    it('rejects messages without sender or recipient', () => {
      expect(() => {
        collaborationManager.postMessage({
          content: 'No sender or recipient',
        });
      }).toThrow();
    });
  });

  describe('2. Task Handoff System', () => {
    it('successfully initiates and accepts a task handoff, updating task assignment', () => {
      const task = taskManager.createTask({
        title: 'Build Neural Pipeline',
        description: 'Design and implement neural network pipeline',
        assignedAgentName: 'Atlas Supreme',
        assignedInstanceId: 'inst-atlas-1',
        status: 'running',
      });

      const handoff = collaborationManager.createHandoff({
        currentTaskId: task.taskId,
        sourceAgentId: 'inst-atlas-1',
        sourceAgentName: 'Atlas Supreme',
        destinationAgentId: 'inst-goose-4',
        destinationAgentName: 'Goose',
        objective: 'Implement neural pipeline in Python',
        completedWork: 'Architecture document and schema created',
        remainingWork: 'Write worker scripts and unit tests',
        workspacePath: tempDir,
        expectedDeliverable: 'pipeline.py and test_pipeline.py',
      });

      expect(handoff.status).toBe('pending');

      // Acceptance
      const accepted = collaborationManager.acceptHandoff(handoff.handoffId, 'inst-goose-4');
      expect(accepted.status).toBe('accepted');
      expect(accepted.acceptedAt).toBeDefined();

      // Check task reassignment
      const updatedTask = taskManager.getTask(task.taskId);
      expect(updatedTask?.assignedAgentName).toBe('Goose');
    });

    it('rejects self-handoffs', () => {
      const task = taskManager.createTask({
        title: 'Solo task',
        description: 'Single agent work',
      });

      expect(() => {
        collaborationManager.createHandoff({
          currentTaskId: task.taskId,
          sourceAgentId: 'inst-atlas-1',
          destinationAgentId: 'inst-atlas-1',
          objective: 'Self handoff',
          completedWork: 'None',
          remainingWork: 'All',
          workspacePath: tempDir,
          expectedDeliverable: 'Output',
        });
      }).toThrow(/Source and destination agent cannot be the same/);
    });

    it('detects and prevents circular handoffs', () => {
      const task = taskManager.createTask({
        title: 'Ping pong task',
        description: 'Task being bounced between agents',
      });

      // 1. Atlas -> Goose
      collaborationManager.createHandoff({
        currentTaskId: task.taskId,
        sourceAgentId: 'inst-atlas-1',
        destinationAgentId: 'inst-goose-4',
        objective: 'Step 1',
        completedWork: 'Initial',
        remainingWork: 'Step 2',
        workspacePath: tempDir,
        expectedDeliverable: 'Step 1 complete',
      });

      // 2. Goose -> Atlas (Attempt to bounce back to Atlas)
      expect(() => {
        collaborationManager.createHandoff({
          currentTaskId: task.taskId,
          sourceAgentId: 'inst-goose-4',
          destinationAgentId: 'inst-atlas-1',
          objective: 'Step 2',
          completedWork: 'Step 1',
          remainingWork: 'Final',
          workspacePath: tempDir,
          expectedDeliverable: 'Done',
        });
      }).toThrow(/Circular handoff detected/);
    });
  });

  describe('3. Shared Memory & Knowledge Base', () => {
    it('creates memory entries with scope and secret redaction', () => {
      const memory = collaborationManager.createMemory({
        scope: 'project',
        projectName: 'ADE Headquarters',
        title: 'Architecture Blueprint',
        summary: 'Contains system design and secret sk-proj-1234567890abcdefghijklmn',
        tags: ['architecture', 'design'],
      });

      expect(memory.memoryId).toBeDefined();
      expect(memory.summary).not.toContain('sk-proj-');
      expect(memory.summary).toContain('[REDACTED_SECRET]');
    });

    it('governs global memory requiring approval before publication', () => {
      const memory = collaborationManager.createMemory({
        scope: 'global',
        title: 'Corporate Policy Proposal',
        summary: 'All agents must run in sandbox mode.',
        tags: ['security', 'governance'],
      });

      // Global scope starts as pending
      expect(memory.scope).toBe('global');
      expect(memory.approvalStatus).toBe('pending');

      // Admin approves it
      const approved = collaborationManager.decideMemory(memory.memoryId, 'approved', 'Atlas Supreme');
      expect(approved.approvalStatus).toBe('approved');
      expect(approved.approvedBy).toBe('Atlas Supreme');
    });

    it('searches memory by keyword and filters by tag and project', () => {
      collaborationManager.createMemory({
        scope: 'team',
        department: 'Security',
        projectName: 'Project Alpha',
        title: 'Vulnerability Analysis Guide',
        summary: 'Instructions on finding buffer overflows and race conditions.',
        tags: ['security', 'audit'],
      });

      collaborationManager.createMemory({
        scope: 'team',
        department: 'Software Engineering',
        projectName: 'Project Beta',
        title: 'Frontend Component Guide',
        summary: 'Best practices for React components.',
        tags: ['ui', 'react'],
      });

      const results = collaborationManager.searchMemory({ q: 'overflow' });
      expect(results.length).toBe(1);
      expect(results[0].title).toBe('Vulnerability Analysis Guide');

      const tagResults = collaborationManager.searchMemory({ tags: ['react'] });
      expect(tagResults.length).toBe(1);
      expect(tagResults[0].title).toBe('Frontend Component Guide');
    });
  });

  describe('4. Peer Review & Quality Assurance', () => {
    it('submits a peer review and auto-creates revision task on needs_revision', () => {
      const task = taskManager.createTask({
        title: 'Core Engine Module',
        description: 'Implement core parser',
        assignedAgentName: 'Goose',
        assignedInstanceId: 'inst-goose-4',
        workspacePath: tempDir,
      });

      const review = collaborationManager.createReview({
        taskId: task.taskId,
        reviewerAgentId: 'inst-apollo-3',
        reviewerAgentName: 'Apollo',
        authorAgentId: 'inst-goose-4',
        authorAgentName: 'Goose',
        verdict: 'needs_revision',
        findings: [
          { severity: 'high', description: 'Missing error boundary on invalid JSON' },
          { severity: 'medium', description: 'Inconsistent variable naming' },
        ],
        summary: 'Code is functional but lacks robust error handling.',
      });

      expect(review.verdict).toBe('needs_revision');
      expect(review.followUpTaskId).toBeDefined();

      // Check that a follow-up revision subtask was spawned for the author
      const revisionTask = taskManager.getTask(review.followUpTaskId!);
      expect(revisionTask).toBeDefined();
      expect(revisionTask?.parentTaskId).toBe(task.taskId);
      expect(revisionTask?.title).toContain('Address Peer Review Findings');
    });

    it('prohibits self-approval', () => {
      const task = taskManager.createTask({
        title: 'Self reviewed task',
        description: 'Author attempts to review themselves',
      });

      expect(() => {
        collaborationManager.createReview({
          taskId: task.taskId,
          reviewerAgentId: 'inst-goose-4',
          authorAgentId: 'inst-goose-4',
          verdict: 'approved',
          summary: 'Looks great to me!',
          findings: [],
        });
      }).toThrow(/self-approval prohibited/);
    });

    it('prohibits approval when critical findings exist', () => {
      const task = taskManager.createTask({
        title: 'Vulnerable Task',
        description: 'Contains severe vulnerability',
      });

      expect(() => {
        collaborationManager.createReview({
          taskId: task.taskId,
          reviewerAgentId: 'inst-apollo-3',
          authorAgentId: 'inst-goose-4',
          verdict: 'approved',
          findings: [{ severity: 'critical', description: 'Remote code execution via eval()' }],
          summary: 'Approved despite critical flaw',
        });
      }).toThrow(/Review with critical findings cannot be approved/);
    });
  });

  describe('5. Collaboration Orchestration & Dependencies', () => {
    it('blocks dependent tasks until prerequisites complete, then unblocks them', async () => {
      // Task 1: Prerequisite
      const task1 = taskManager.createTask({
        title: 'Step 1: Data Model',
        description: 'Define schemas',
        status: 'queued',
      });

      // Task 2: Dependent on Task 1
      const task2 = taskManager.createTask({
        title: 'Step 2: API Endpoints',
        description: 'Build endpoints using schemas',
        dependencyTaskIds: [task1.taskId],
        status: 'queued',
      });

      // Attempt dispatching Task 2 while Task 1 is still queued
      const res2 = await taskDispatcher.dispatchTask(task2.taskId);
      expect(res2.success).toBe(false);

      // Verify Task 2 transitioned to 'blocked'
      const t2Blocked = taskManager.getTask(task2.taskId);
      expect(t2Blocked?.status).toBe('blocked');

      // Dispatch Task 1 and let mock finish
      await taskDispatcher.dispatchTask(task1.taskId);
      await new Promise((r) => setTimeout(r, 70));

      const t1Done = taskManager.getTask(task1.taskId);
      expect(t1Done?.status).toBe('completed');

      // Check blocked tasks
      taskDispatcher.checkBlockedTasks();

      // Task 2 should now be unblocked and running or completed
      const t2After = taskManager.getTask(task2.taskId);
      expect(['queued', 'running', 'completed']).toContain(t2After?.status);
      expect(t2After?.status).not.toBe('blocked');
    });

    it('computes collaboration graph nodes and edges from real events', () => {
      // 1. Post message
      collaborationManager.postMessage({
        senderAgentId: 'inst-atlas-1',
        senderAgentName: 'Atlas Supreme',
        recipientAgentId: 'inst-athena-2',
        recipientAgentName: 'Athena',
        messageType: 'general_message',
        content: 'Hello Athena',
      });

      // 2. Post review
      collaborationManager.createReview({
        taskId: 'task-test',
        reviewerAgentId: 'inst-apollo-3',
        reviewerAgentName: 'Apollo',
        authorAgentId: 'inst-goose-4',
        authorAgentName: 'Goose',
        verdict: 'approved',
        summary: 'Clean architecture',
        findings: [],
      });

      const graph = collaborationManager.getCollaborationGraph();
      expect(graph.nodes.length).toBeGreaterThanOrEqual(4);
      expect(graph.edges.length).toBe(3); // 1 direct message + 1 review result message + 1 review edge

      const msgEdge = graph.edges.find((e) => e.type === 'message');
      expect(msgEdge?.source).toBe('inst-atlas-1');
      expect(msgEdge?.target).toBe('inst-athena-2');

      const reviewEdge = graph.edges.find((e) => e.type === 'review');
      expect(reviewEdge?.source).toBe('inst-apollo-3');
      expect(reviewEdge?.target).toBe('inst-goose-4');
    });
  });
});
