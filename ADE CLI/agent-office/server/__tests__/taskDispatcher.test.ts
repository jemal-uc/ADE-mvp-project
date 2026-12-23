import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('TaskDispatcher & Worker Integration (Phase 3)', () => {
  let tmpDir: string;
  let taskManager: TaskManager;
  let identityRegistry: IdentityRegistry;
  let dispatcher: TaskDispatcher;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-dispatcher-test-'));
    taskManager = new TaskManager({ storageDir: tmpDir });
    identityRegistry = new IdentityRegistry({ storageDir: tmpDir });
    dispatcher = new TaskDispatcher({
      taskManager,
      identityRegistry,
      maxConcurrency: 2,
      mockMode: true,
    });
  });

  afterEach(() => {
    dispatcher.cleanup();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('dispatches task to eligible agent in mock mode and records completion', async () => {
    const { identity: agent } = identityRegistry.register({
      agentName: 'Atlas Worker',
      runtime: 'antigravity',
      processId: 1001,
      department: 'Software Engineering',
      role: 'Implementation Worker',
      source: 'ade-cli',
    });

    const task = taskManager.createTask({
      title: 'Mock Build Task',
      requiredDepartment: 'Software Engineering',
      assignedInstanceId: agent.instanceId,
    });

    const result = await dispatcher.dispatchTask(task.taskId);
    expect(result.success).toBe(true);

    // Immediately task is marked running
    const running = taskManager.getTask(task.taskId);
    expect(running?.status).toBe('running');
    expect(running?.assignedInstanceId).toBe(agent.instanceId);

    // Wait for mock worker completion (50ms)
    await new Promise((r) => setTimeout(r, 80));

    const completed = taskManager.getTask(task.taskId);
    expect(completed?.status).toBe('completed');
    expect(completed?.resultSummary).toContain('Mock task completed successfully');
  });

  it('respects concurrency limits and queues excess tasks', async () => {
    const { identity: agent } = identityRegistry.register({
      agentName: 'Atlas Worker',
      runtime: 'antigravity',
      processId: 2001,
      department: 'Software Engineering',
      source: 'ade-cli',
    });

    const t1 = taskManager.createTask({ title: 'Task 1', assignedInstanceId: agent.instanceId });
    const t2 = taskManager.createTask({ title: 'Task 2', assignedInstanceId: agent.instanceId });
    const t3 = taskManager.createTask({ title: 'Task 3', assignedInstanceId: agent.instanceId });

    // Concurrency limit is 2
    await dispatcher.dispatchTask(t1.taskId);
    await dispatcher.dispatchTask(t2.taskId);
    const r3 = await dispatcher.dispatchTask(t3.taskId);

    expect(dispatcher.getActiveWorkers().length).toBe(2);
    expect(r3.message).toContain('queued');

    const queuedTask = taskManager.getTask(t3.taskId);
    expect(queuedTask?.status).toBe('queued');
    expect(queuedTask?.assignmentReason).toContain('Concurrency limit (2) reached');

    // Wait for t1 and t2 to complete
    await new Promise((r) => setTimeout(r, 120));

    // Queue processor should have picked up t3
    expect(taskManager.getTask(t1.taskId)?.status).toBe('completed');
    expect(taskManager.getTask(t2.taskId)?.status).toBe('completed');
  });

  it('cancels a running task properly', async () => {
    const { identity: agent } = identityRegistry.register({
      agentName: 'Atlas Long Task',
      runtime: 'antigravity',
      processId: 3001,
      source: 'ade-cli',
    });

    const task = taskManager.createTask({
      title: 'Long Task to Cancel',
      assignedInstanceId: agent.instanceId,
    });

    await dispatcher.dispatchTask(task.taskId);
    expect(taskManager.getTask(task.taskId)?.status).toBe('running');

    const cancelled = dispatcher.cancelTask(task.taskId, 'Cancelled by automated test');
    expect(cancelled).toBe(true);

    const taskRecord = taskManager.getTask(task.taskId);
    expect(taskRecord?.status).toBe('cancelled');
    expect(taskRecord?.errorSummary).toContain('Cancelled by automated test');
  });

  it('blocks dispatch of tasks awaiting approval', async () => {
    const task = taskManager.createTask({
      title: 'Sensitive Task',
      requiresApproval: true,
    });

    expect(task.status).toBe('waiting_approval');

    const result = await dispatcher.dispatchTask(task.taskId);
    expect(result.success).toBe(false);
    expect(result.message).toContain('awaiting approval');
  });
});
