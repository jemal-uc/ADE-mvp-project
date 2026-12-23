import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('Security Hardening, Account Isolation & Execution Identity (Phase 3.2)', () => {
  let tmpDir: string;
  let taskManager: TaskManager;
  let identityRegistry: IdentityRegistry;
  let dispatcher: TaskDispatcher;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-sec-test-'));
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

  describe('Workspace Security & Path Traversal Validation', () => {
    it('validates a legitimate workspace directory', () => {
      const res = TaskDispatcher.validateWorkspace(tmpDir);
      expect(res.valid).toBe(true);
      expect(res.normalizedPath).toBeDefined();
    });

    it('rejects a non-existent workspace path', () => {
      const nonExistent = path.join(tmpDir, 'does-not-exist-dir-xyz');
      const res = TaskDispatcher.validateWorkspace(nonExistent);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('does not exist');
    });

    it('rejects execution directly in filesystem root (e.g. C:\\ or /)', () => {
      const rootPath = process.platform === 'win32' ? 'C:\\' : '/';
      const res = TaskDispatcher.validateWorkspace(rootPath);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('prohibited by security policy');
    });

    it('rejects access to critical operating system directories', () => {
      const sysDir = process.platform === 'win32' ? 'C:\\Windows' : '/etc';
      if (fs.existsSync(sysDir)) {
        const res = TaskDispatcher.validateWorkspace(sysDir);
        expect(res.valid).toBe(false);
        expect(res.error).toContain('prohibited by security policy');
      }
    });
  });

  describe('Multi-Account Execution Binding & Isolation', () => {
    it('allows verified host default profile execution', () => {
      const { identity: agent } = identityRegistry.register({
        agentName: 'Atlas Default',
        runtime: 'antigravity',
        processId: 1001,
        profileLabel: 'Account A',
        source: 'ade-cli',
      });

      const task = taskManager.createTask({
        title: 'Default Profile Task',
      });

      const binding = TaskDispatcher.evaluateProfileBinding(agent, task);
      expect(binding.allowed).toBe(true);
      expect(binding.verified).toBe(true);
    });

    it('rejects unverified secondary account profiles to prevent silent credential leakage', () => {
      const { identity: agent } = identityRegistry.register({
        agentName: 'Athena Secondary',
        runtime: 'antigravity',
        processId: 1002,
        profileLabel: 'Account B',
        source: 'ade-cli',
      });

      const task = taskManager.createTask({
        title: 'Account B Task',
        executionProfileId: 'Account B',
      });

      const binding = TaskDispatcher.evaluateProfileBinding(agent, task);
      expect(binding.allowed).toBe(false);
      expect(binding.verified).toBe(false);
      expect(binding.error).toContain('Account profile isolation error');
      expect(binding.error).toContain('Silently executing under host default profile is rejected');
    });

    it('dispatcher fails task immediately when profile binding is rejected', async () => {
      const { identity: agent } = identityRegistry.register({
        agentName: 'Hermes Personal',
        runtime: 'antigravity',
        processId: 1003,
        profileLabel: 'Account Personal',
        source: 'ade-cli',
      });

      const task = taskManager.createTask({
        title: 'Personal Account Task',
        assignedInstanceId: agent.instanceId,
      });

      const result = await dispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Account profile isolation error');

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('failed');
      expect(updated?.profileVerified).toBe(false);
      expect(updated?.errorSummary).toContain('Account profile isolation error');
    });
  });

  describe('Execution Identity & Accounting Observability', () => {
    it('separates residentPid from workerPid and tracks execution history', async () => {
      const residentPid = 2556;
      const { identity: agent } = identityRegistry.register({
        agentName: 'Atlas Supreme',
        runtime: 'antigravity',
        processId: residentPid,
        profileLabel: 'Account Production Alpha',
        source: 'ade-cli',
      });

      const task = taskManager.createTask({
        title: 'Accounting Verification Mission',
        assignedInstanceId: agent.instanceId,
        workspacePath: tmpDir,
      });

      const res = await dispatcher.dispatchTask(task.taskId);
      expect(res.success).toBe(true);

      const runningTask = taskManager.getTask(task.taskId);
      expect(runningTask?.status).toBe('running');
      expect(runningTask?.agentId).toBe('Atlas Supreme');
      expect(runningTask?.residentPid).toBe(residentPid);
      expect(runningTask?.workerPid).toBe(99999); // Mock worker PID
      expect(runningTask?.currentExecutionId).toMatch(/^exec-/);
      expect(runningTask?.profileVerified).toBe(true);
      expect(runningTask?.executionHistory?.length).toBe(1);

      const execRecord = runningTask?.executionHistory?.[0];
      expect(execRecord?.executionId).toBe(runningTask?.currentExecutionId);
      expect(execRecord?.residentPid).toBe(residentPid);
      expect(execRecord?.workerPid).toBe(99999);
      expect(execRecord?.status).toBe('running');

      // Wait for mock worker completion (50ms)
      await new Promise((r) => setTimeout(r, 80));

      const completedTask = taskManager.getTask(task.taskId);
      expect(completedTask?.status).toBe('completed');
      expect(completedTask?.completedAt).toBeDefined();

      const finishedExec = completedTask?.executionHistory?.[0];
      expect(finishedExec?.status).toBe('completed');
      expect(finishedExec?.completedAt).toBeDefined();
      expect(typeof finishedExec?.durationMs).toBe('number');
      expect(finishedExec?.durationMs).toBeGreaterThanOrEqual(40);
      expect(finishedExec?.resultSummary).toContain('Mock task completed successfully');
    });

    it('records cancellation in execution accounting history', async () => {
      const { identity: agent } = identityRegistry.register({
        agentName: 'Atlas Long',
        runtime: 'antigravity',
        processId: 3001,
        source: 'ade-cli',
      });

      const task = taskManager.createTask({
        title: 'Cancellable Accounting Task',
        assignedInstanceId: agent.instanceId,
        workspacePath: tmpDir,
      });

      await dispatcher.dispatchTask(task.taskId);
      expect(taskManager.getTask(task.taskId)?.status).toBe('running');

      const cancelled = dispatcher.cancelTask(task.taskId, 'Aborted by security monitor');
      expect(cancelled).toBe(true);

      const record = taskManager.getTask(task.taskId);
      expect(record?.status).toBe('cancelled');
      expect(record?.errorSummary).toBe('Aborted by security monitor');

      const lastExec = record?.executionHistory?.[0];
      expect(lastExec?.status).toBe('cancelled');
      expect(lastExec?.errorSummary).toBe('Aborted by security monitor');
      expect(typeof lastExec?.durationMs).toBe('number');
    });
  });
});
