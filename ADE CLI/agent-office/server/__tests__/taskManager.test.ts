import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import {
  isValidStatusTransition,
  TASK_DELEGATION_LIMITS,
  validateApproval,
  validateTask,
} from '../../shared/task.js';
import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskManager } from '../src/taskManager.js';

describe('TaskManager & Task Lifecycle State Machine (Phase 3)', () => {
  let tmpDir: string;
  let tasksFile: string;
  let taskManager: TaskManager;
  let identityRegistry: IdentityRegistry;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-task-test-'));
    tasksFile = path.join(tmpDir, 'tasks.json');
    taskManager = new TaskManager({ storageDir: tmpDir });
    identityRegistry = new IdentityRegistry({ storageDir: tmpDir });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe('Task Contract Validation & Sanitization', () => {
    it('validates a compliant ADETask structure', () => {
      const valid = {
        schemaVersion: 1,
        taskId: 'task-001',
        title: 'Build Authentication Module',
        description: 'Implement JWT refresh tokens',
        status: 'draft',
        priority: 'high',
        createdAt: new Date().toISOString(),
        createdBy: 'user',
        requiresApproval: false,
      };
      const res = validateTask(valid);
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
    });

    it('rejects tasks with missing required fields or invalid enum status', () => {
      const invalid = {
        schemaVersion: 1,
        taskId: '',
        title: '',
        status: 'non_existent_status',
        priority: 'ultra_critical',
      };
      const res = validateTask(invalid);
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBeGreaterThanOrEqual(3);
    });

    it('validates a compliant ADETaskApproval structure', () => {
      const valid = {
        schemaVersion: 1,
        approvalId: 'app-001',
        taskId: 'task-001',
        requestedBy: 'Atlas',
        actionType: 'command_execution' as const,
        actionDetails: 'Writing to src/config.json',
        riskLevel: 'medium' as const,
        status: 'pending' as const,
        requestedAt: new Date().toISOString(),
      };
      const res = validateApproval(valid);
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
    });

    it('enforces valid status transitions according to the state machine', () => {
      expect(isValidStatusTransition('draft', 'queued')).toBe(true);
      expect(isValidStatusTransition('queued', 'assigned')).toBe(true);
      expect(isValidStatusTransition('assigned', 'running')).toBe(true);
      expect(isValidStatusTransition('running', 'completed')).toBe(true);
      expect(isValidStatusTransition('running', 'failed')).toBe(true);

      // Disallowed transitions
      expect(isValidStatusTransition('draft', 'completed')).toBe(false);
      expect(isValidStatusTransition('completed', 'running')).toBe(false);
      expect(isValidStatusTransition('failed', 'running')).toBe(false);
    });
  });

  describe('Task CRUD & Atomic Persistence Across Restarts', () => {
    it('creates a task, persists it atomically, and reloads on new TaskManager instance', () => {
      const created = taskManager.createTask({
        title: 'Database Migration',
        description: 'Migrate users table to v2',
        priority: 'critical',
        requiredDepartment: 'DevOps / Infrastructure',
        requiredRole: 'DevOps Engineer',
      });

      expect(created.taskId).toBeDefined();
      expect(created.status).toBe('queued');
      expect(fs.existsSync(tasksFile)).toBe(true);

      // Create new instance pointing to same storage
      const reloaded = new TaskManager({ storageDir: tmpDir });
      const fetched = reloaded.getTask(created.taskId);

      expect(fetched).toBeDefined();
      expect(fetched?.title).toBe('Database Migration');
      expect(fetched?.priority).toBe('critical');
      expect(fetched?.requiredDepartment).toBe('DevOps / Infrastructure');
    });

    it('updates a task through valid state transitions and persists results', () => {
      const task = taskManager.createTask({
        title: 'Run Integration Tests',
        priority: 'normal',
      });

      // queued -> assigned -> running -> completed
      taskManager.updateTask(task.taskId, { status: 'assigned' });
      taskManager.updateTask(task.taskId, { status: 'running' });
      const completed = taskManager.updateTask(task.taskId, {
        status: 'completed',
        resultSummary: 'All 42 integration tests passed with 0 failures',
      });

      expect(completed.status).toBe('completed');
      expect(completed.resultSummary).toContain('All 42 integration tests passed');
      expect(completed.startedAt).toBeDefined();
      expect(completed.completedAt).toBeDefined();

      // Verify on disk
      const fresh = new TaskManager({ storageDir: tmpDir });
      expect(fresh.getTask(task.taskId)?.status).toBe('completed');
    });

    it('rejects invalid state transition attempts', () => {
      const task = taskManager.createTask({
        title: 'Draft Task',
        status: 'draft',
      });

      expect(() => {
        taskManager.updateTask(task.taskId, { status: 'completed' });
      }).toThrow(/Invalid state transition/);
    });

    it('deletes a task cleanly from store', () => {
      const task = taskManager.createTask({ title: 'Temporary task' });
      expect(taskManager.getTask(task.taskId)).toBeDefined();

      const deleted = taskManager.deleteTask(task.taskId);
      expect(deleted).toBe(true);
      expect(taskManager.getTask(task.taskId)).toBeUndefined();
    });
  });

  describe('Intelligent Agent Matching & Scheduler', () => {
    let agentDev: ADEAgentIdentity;
    let agentSec: ADEAgentIdentity;
    let agentOffline: ADEAgentIdentity;

    beforeEach(() => {
      agentDev = identityRegistry.register({
        instanceId: 'inst-dev-1',
        agentName: 'Atlas Dev',
        runtime: 'antigravity',
        processId: 1001,
        department: 'Software Engineering',
        role: 'Implementation Worker',
        source: 'ade-cli',
      }).identity;

      agentSec = identityRegistry.register({
        instanceId: 'inst-sec-1',
        agentName: 'Athena Sec',
        runtime: 'antigravity',
        processId: 1002,
        department: 'Security',
        role: 'Security Auditor',
        source: 'ade-cli',
      }).identity;

      agentOffline = identityRegistry.register({
        instanceId: 'inst-offline-1',
        agentName: 'Apollo Offline',
        runtime: 'antigravity',
        processId: 1003,
        department: 'Software Engineering',
        role: 'Implementation Worker',
        source: 'ade-cli',
      }).identity;
      // Mark offline
      identityRegistry.deregister(agentOffline.instanceId);
    });

    it('ranks eligible online agents by department and role matching', () => {
      const task = taskManager.createTask({
        title: 'Refactor Core Logic',
        requiredDepartment: 'Software Engineering',
        requiredRole: 'Implementation Worker',
        requiredRuntime: 'antigravity',
      });

      const agents = [agentDev, agentSec, identityRegistry.get(agentOffline.instanceId)!];
      const matches = taskManager.findEligibleAgents(task, agents);

      expect(matches.length).toBe(3);

      // Best match should be agentDev
      expect(matches[0].agent.instanceId).toBe('inst-dev-1');
      expect(matches[0].eligible).toBe(true);
      expect(matches[0].score).toBeGreaterThan(matches[1].score);

      // Offline agent should be marked ineligible
      const offlineMatch = matches.find((m) => m.agent.instanceId === 'inst-offline-1');
      expect(offlineMatch?.eligible).toBe(false);
      expect(offlineMatch?.matchReasons).toContain('Agent is currently offline (no active OS process)');
    });

    it('assigns agent to task and updates status to assigned', () => {
      const task = taskManager.createTask({ title: 'Security Audit Scan' });
      const assigned = taskManager.assignTask(task.taskId, agentSec, 'manual', 'Selected by lead');

      expect(assigned.status).toBe('assigned');
      expect(assigned.assignedInstanceId).toBe('inst-sec-1');
      expect(assigned.assignedAgentName).toBe('Athena Sec');
      expect(assigned.assignmentReason).toBe('Selected by lead');
    });
  });

  describe('Administrative Approval Inbox & Governance', () => {
    it('creates an approval record automatically when task requires approval', () => {
      const task = taskManager.createTask({
        title: 'Deploy to Cloud Cluster',
        priority: 'critical',
        requiresApproval: true,
      });

      expect(task.status).toBe('waiting_approval');
      expect(task.approvalId).toBeDefined();

      const approval = taskManager.getApproval(task.approvalId!);
      expect(approval).toBeDefined();
      expect(approval?.status).toBe('pending');
      expect(approval?.riskLevel).toBe('critical');
    });

    it('approving an approval request transitions task to queued/assigned', () => {
      const task = taskManager.createTask({
        title: 'Wipe Cache Files',
        requiresApproval: true,
      });

      const decided = taskManager.decideApproval(
        task.approvalId!,
        'approved',
        'Lead Architect',
        'Approved after manual code review',
      );

      expect(decided.status).toBe('approved');
      expect(decided.decidedBy).toBe('Lead Architect');

      // Task status should now be queued to proceed
      const updatedTask = taskManager.getTask(task.taskId);
      expect(updatedTask?.status).toBe('queued');
      expect(updatedTask?.resultSummary).toContain('Approved by Lead Architect');
    });

    it('rejecting an approval request cancels the task', () => {
      const task = taskManager.createTask({
        title: 'Dangerous Operation',
        requiresApproval: true,
      });

      taskManager.decideApproval(task.approvalId!, 'rejected', 'Security Auditor', 'Policy violation');

      const updatedTask = taskManager.getTask(task.taskId);
      expect(updatedTask?.status).toBe('cancelled');
      expect(updatedTask?.errorSummary).toContain('Execution rejected by Security Auditor');
    });

    it('deferring an approval request blocks the task', () => {
      const task = taskManager.createTask({
        title: 'Ambiguous Operation',
        requiresApproval: true,
      });

      taskManager.decideApproval(task.approvalId!, 'deferred', 'Manager', 'Needs more info');

      const updatedTask = taskManager.getTask(task.taskId);
      expect(updatedTask?.status).toBe('blocked');
    });
  });

  describe('Task Delegation & Parent-Child Hierarchy', () => {
    it('creates child subtasks linked to parent task', () => {
      const parent = taskManager.createTask({
        title: 'Master Research Initiative',
        description: 'Conduct literature and data analysis',
      });

      const sub1 = taskManager.createSubtask(parent.taskId, {
        title: 'Literature Review',
        description: 'Search arXiv for multi-agent benchmarks',
      });

      const sub2 = taskManager.createSubtask(parent.taskId, {
        title: 'Data Benchmark Utility',
        description: 'Benchmark latency',
      });

      expect(sub1.parentTaskId).toBe(parent.taskId);
      expect(sub1.delegationDepth).toBe(1);
      expect(sub2.parentTaskId).toBe(parent.taskId);

      const refreshedParent = taskManager.getTask(parent.taskId);
      expect(refreshedParent?.subtaskIds).toEqual([sub1.taskId, sub2.taskId]);
    });

    it('prevents parent task completion when child subtasks are still pending', () => {
      const parent = taskManager.createTask({
        title: 'Parent Project',
      });

      const subtask = taskManager.createSubtask(parent.taskId, {
        title: 'Mandatory Subtask',
      });

      // Advance parent to running
      taskManager.updateTask(parent.taskId, { status: 'assigned' });
      taskManager.updateTask(parent.taskId, { status: 'running' });

      // Attempting to complete parent while subtask is still 'queued' must throw
      expect(() => {
        taskManager.updateTask(parent.taskId, { status: 'completed' });
      }).toThrow(/child tasks are still unfinished/);

      // Now complete subtask
      taskManager.updateTask(subtask.taskId, { status: 'assigned' });
      taskManager.updateTask(subtask.taskId, { status: 'running' });
      taskManager.updateTask(subtask.taskId, { status: 'completed' });

      // Parent can now successfully complete
      const completedParent = taskManager.updateTask(parent.taskId, { status: 'completed' });
      expect(completedParent.status).toBe('completed');
    });

    it('enforces maximum delegation depth limit (depth <= 3)', () => {
      const t0 = taskManager.createTask({ title: 'Level 0' });
      const t1 = taskManager.createSubtask(t0.taskId, { title: 'Level 1' });
      const t2 = taskManager.createSubtask(t1.taskId, { title: 'Level 2' });
      const t3 = taskManager.createSubtask(t2.taskId, { title: 'Level 3' });

      // Level 4 exceeds max depth of 3 and must be rejected
      expect(() => {
        taskManager.createSubtask(t3.taskId, { title: 'Level 4' });
      }).toThrow(/Delegation depth limit reached/);
    });

    it('enforces maximum child subtasks limit per parent', () => {
      const parent = taskManager.createTask({ title: 'Busy Parent' });

      for (let i = 0; i < TASK_DELEGATION_LIMITS.MAX_CHILD_TASKS; i++) {
        taskManager.createSubtask(parent.taskId, { title: `Subtask ${i}` });
      }

      // Adding 11th subtask must be rejected
      expect(() => {
        taskManager.createSubtask(parent.taskId, { title: 'Exceeded Child' });
      }).toThrow(/Child task limit reached/);
    });
  });

  describe('Real-Time Lifecycle Event Bus', () => {
    it('notifies registered listeners of state transition events', () => {
      const receivedEvents: string[] = [];
      const unsubscribe = taskManager.onLifecycleEvent((ev) => {
        receivedEvents.push(ev.eventType);
      });

      const task = taskManager.createTask({ title: 'Observed Task' });
      taskManager.updateTask(task.taskId, { status: 'assigned' });
      taskManager.updateTask(task.taskId, { status: 'running' });
      taskManager.updateTask(task.taskId, { status: 'completed' });

      expect(receivedEvents).toContain('taskCreated');
      expect(receivedEvents).toContain('taskAssigned');
      expect(receivedEvents).toContain('taskStarted');
      expect(receivedEvents).toContain('taskCompleted');

      unsubscribe();
    });
  });
});
