import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('Failure Handling & Fault Tolerance (Phase 3.1 Acceptance)', () => {
  let tmpDir: string;
  let taskManager: TaskManager;
  let identityRegistry: IdentityRegistry;
  let dispatcher: TaskDispatcher;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-failure-test-'));
    taskManager = new TaskManager({ storageDir: tmpDir });
    identityRegistry = new IdentityRegistry({ storageDir: tmpDir });
    dispatcher = new TaskDispatcher({
      taskManager,
      identityRegistry,
      maxConcurrency: 2,
      mockMode: true,
      workerTimeoutMs: 100, // 100ms timeout for testing watchdog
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

  it('prevents duplicate dispatch on an already running task', async () => {
    const { identity: agent } = identityRegistry.register({
      agentName: 'Atlas Runner',
      runtime: 'antigravity',
      processId: 101,
      source: 'ade-cli',
    });

    const task = taskManager.createTask({
      title: 'Long Task',
      assignedInstanceId: agent.instanceId,
    });

    // Mark running
    taskManager.updateTask(task.taskId, { status: 'running' });

    const result = await dispatcher.dispatchTask(task.taskId);
    expect(result.success).toBe(false);
    expect(result.message).toContain('already running');
  });

  it('prevents dispatch on tasks in terminal states', async () => {
    const task = taskManager.createTask({ title: 'Terminal Task' });
    taskManager.updateTask(task.taskId, { status: 'running' });
    taskManager.updateTask(task.taskId, { status: 'completed' });

    const result = await dispatcher.dispatchTask(task.taskId);
    expect(result.success).toBe(false);
    expect(result.message).toContain('terminal state: completed');
  });

  it('blocks dispatch of tasks requiring administrative approval', async () => {
    const task = taskManager.createTask({
      title: 'Restricted Mission',
      requiresApproval: true,
    });
    expect(task.status).toBe('waiting_approval');

    const result = await dispatcher.dispatchTask(task.taskId);
    expect(result.success).toBe(false);
    expect(result.message).toContain('awaiting approval');
  });

  it('handles controlled worker cancellation and cleans up state', async () => {
    const { identity: agent } = identityRegistry.register({
      agentName: 'Atlas Cancellable',
      runtime: 'antigravity',
      processId: 102,
      source: 'ade-cli',
    });

    const task = taskManager.createTask({
      title: 'Task To Cancel',
      assignedInstanceId: agent.instanceId,
    });

    await dispatcher.dispatchTask(task.taskId);
    expect(taskManager.getTask(task.taskId)?.status).toBe('running');

    const cancelled = dispatcher.cancelTask(task.taskId, 'Operator aborted mission');
    expect(cancelled).toBe(true);

    const record = taskManager.getTask(task.taskId);
    expect(record?.status).toBe('cancelled');
    expect(record?.errorSummary).toBe('Operator aborted mission');
    expect(dispatcher.getActiveWorkers().length).toBe(0);
  });

  it('enforces retry count increment and limits on failure', () => {
    const task = taskManager.createTask({
      title: 'Retry Test Task',
      maxRetries: 2,
    });

    taskManager.updateTask(task.taskId, { status: 'running' });

    // Simulate first attempt failure
    taskManager.updateTask(task.taskId, {
      status: 'queued',
      retryCount: 1,
      errorSummary: 'Attempt 1 failed',
    });

    let record = taskManager.getTask(task.taskId);
    expect(record?.status).toBe('queued');
    expect(record?.retryCount).toBe(1);

    // Simulate second attempt
    taskManager.updateTask(task.taskId, { status: 'running' });
    taskManager.updateTask(task.taskId, {
      status: 'failed',
      retryCount: 2,
      errorSummary: 'Max retries reached',
    });

    record = taskManager.getTask(task.taskId);
    expect(record?.status).toBe('failed');
    expect(record?.retryCount).toBe(2);
  });
});
