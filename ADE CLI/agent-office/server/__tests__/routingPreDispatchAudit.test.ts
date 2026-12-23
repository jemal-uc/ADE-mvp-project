import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import { resolvePlannedRouting } from '../../shared/runtime.js';
import type { ADETask, ADETaskExecution } from '../../shared/task.js';
import { AppDatabase } from '../src/db/database.js';
import { RuntimeProfileRepository, TaskRepository } from '../src/db/repositories.js';
import { IdentityRegistry } from '../src/identityRegistry.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('Phase 6A.4.1 Regression Test Suite: Pre-Dispatch Routing Transparency & Explicit Profile Fix', () => {
  let db: AppDatabase;
  let runtimeRepo: RuntimeProfileRepository;
  let taskRepo: TaskRepository;
  let identityRegistry: IdentityRegistry;
  let taskManager: TaskManager;
  let taskDispatcher: TaskDispatcher;
  let testStorageDir: string;

  beforeEach(() => {
    db = new AppDatabase({ inMemory: true });
    runtimeRepo = new RuntimeProfileRepository(db);
    taskRepo = new TaskRepository(db);

    testStorageDir = path.join(
      os.tmpdir(),
      `ade-regression-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    );
    fs.mkdirSync(testStorageDir, { recursive: true });

    identityRegistry = new IdentityRegistry({ storageDir: testStorageDir });
    taskManager = new TaskManager({ storageDir: testStorageDir });

    taskDispatcher = new TaskDispatcher({
      taskManager,
      identityRegistry,
      runtimeRepo,
      mockMode: true,
    });

    // Register verified Host Profile
    runtimeRepo.upsertProfile({
      runtimeProfileId: 'profile-host-default',
      displayLabel: 'Host Default Profile (Verified)',
      provider: 'antigravity',
      authenticationMethod: 'google-oauth',
      isolationMethod: 'single-host',
      osUserContextId: 'gilberto-pc\\berto',
      executablePath: 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe',
      verificationStatus: 'verified',
      verificationMethod: 'windows-credential-manager',
      status: 'online',
      associatedAgentIds: ['Athena', 'Atlas Supreme', 'Apollo'],
    });

    // Register verified Secondary Isolated Profile
    runtimeRepo.upsertProfile({
      runtimeProfileId: 'profile-research-isolated',
      displayLabel: 'Secondary Isolated Research Runner',
      provider: 'antigravity',
      authenticationMethod: 'google-oauth',
      isolationMethod: 'windows-user',
      osUserContextId: 'gilberto-pc\\ade-research-runner',
      executablePath: 'C:\\ADE-Isolated-Workspace\\bin\\agy.exe',
      runnerEndpoint: 'http://127.0.0.1:4635',
      verificationStatus: 'verified',
      verificationMethod: 'windows-user-runner (gilberto-pc\\ade-research-runner)',
      status: 'online',
      associatedAgentIds: ['Athena'],
    });
  });

  afterEach(() => {
    db.close();
    if (fs.existsSync(testStorageDir)) {
      try {
        fs.rmSync(testStorageDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it('1. A waiting_approval task with NULL boundRuntimeProfileId does not resolve to or claim actual Default Host Profile execution', () => {
    const task = taskManager.createTask({
      title: 'Unexecuted Task Check',
      description: 'Checking unexecuted state',
      requiresApproval: true,
      requiredDepartment: 'Research & Analysis',
      assignedAgentName: 'Athena',
    });

    // Verify task state prior to dispatch
    expect(task.status).toBe('waiting_approval');
    expect(task.boundRuntimeProfileId).toBeUndefined();
    expect(task.executionProfileId).toBeUndefined();
    expect(task.currentExecutionId).toBeUndefined();
    expect(task.profileVerified).toBeFalsy();

    // Actual execution provenance must NOT exist
    const hasExecution = Boolean(
      task.currentExecutionId ||
        task.workerPid ||
        (task.executionHistory && task.executionHistory.length > 0) ||
        (task.status === 'running' && task.boundRuntimeProfileId),
    );
    expect(hasExecution).toBe(false);
  });

  it('2. A waiting_approval task does not display gilberto-pc\\berto as an actual OS execution context before dispatch', () => {
    const task = taskManager.createTask({
      title: 'Pre-Dispatch OS Context Check',
      requiresApproval: true,
      requiredDepartment: 'Research & Analysis',
      assignedAgentName: 'Athena',
    });

    // The actual execution OS user context in database/task must be null/undefined, not fabricated
    expect(task.osUserContextId).toBeUndefined();

    // Planned routing preview predicts the isolated runner's OS user, not the host user
    const preview = resolvePlannedRouting(task, { agentName: 'Athena', department: 'Research & Analysis' }, runtimeRepo.listProfiles());
    expect(preview.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
    expect(preview.osUserContextId).not.toBe('gilberto-pc\\berto');
  });

  it('3. Athena + Research Auto-Schedule shows the correct planned routing preview with profile-research-isolated and correct rationale', () => {
    const task: Partial<ADETask> = {
      taskId: 'task-test-auto-research',
      title: 'Secondary Runtime Execution Proof',
      requiredDepartment: 'Research & Analysis',
      assignedAgentName: 'Athena',
      requiredRuntimeProfileId: undefined, // Auto-Schedule
    };

    const athena = {
      agentName: 'Athena',
      instanceId: 'Athena',
      department: 'Research & Analysis',
    };

    const preview = resolvePlannedRouting(task, athena, runtimeRepo.listProfiles());

    expect(preview.routingMode).toBe('auto_schedule');
    expect(preview.predictedProfileId).toBe('profile-research-isolated');
    expect(preview.predictedProfileDisplayLabel).toBe('Secondary Isolated Research Runner');
    expect(preview.decisionRationale).toBe('Athena + Research & Analysis runtime affinity');
    expect(preview.isVerified).toBe(true);
    expect(preview.isOnline).toBe(true);
    expect(preview.runnerEndpoint).toBe('http://127.0.0.1:4635');
    expect(preview.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
    expect(preview.allowed).toBe(true);
  });

  it('4. Explicit secondary profile selection is persisted in the createTask payload and SQLite', () => {
    const created = taskManager.createTask({
      title: 'Explicit Selection Persistence Test',
      description: 'Verifying requiredRuntimeProfileId persistence',
      requiredRuntimeProfileId: 'profile-research-isolated',
      requiresApproval: true,
      assignedAgentName: 'Athena',
      workspacePath: 'C:\\ADE-Isolated-Workspace\\test',
    });

    expect(created.requiredRuntimeProfileId).toBe('profile-research-isolated');

    // Save to SQLite TaskRepository
    taskRepo.upsertTask(created);

    // Read back from SQLite
    const retrieved = taskRepo.listTasks().find((t) => t.taskId === created.taskId);
    expect(retrieved).toBeDefined();
    expect(retrieved?.requiredRuntimeProfileId).toBe('profile-research-isolated');

    const preview = resolvePlannedRouting(retrieved!, { agentName: 'Athena' }, runtimeRepo.listProfiles());
    expect(preview.routingMode).toBe('explicit');
    expect(preview.targetProfileId).toBe('profile-research-isolated');
    expect(preview.predictedProfileId).toBe('profile-research-isolated');
    expect(preview.decisionRationale).toContain('Explicit operator selection');
  });

  it('5. Explicit secondary profile cannot resolve to host default', () => {
    const athena: ADEAgentIdentity = {
      schemaVersion: 1,
      instanceId: 'inst-athena-1',
      agentName: 'Athena',
      runtime: 'antigravity',
      role: 'Research Specialist',
      department: 'Software Engineering', // Even in another department, explicit requirement takes absolute precedence
      processId: 1001,
      registeredAt: new Date().toISOString(),
      source: 'manual',
    };

    const task: ADETask = {
      schemaVersion: 1,
      taskId: 'task-regression-explicit-pin',
      title: 'Pinned Secondary Profile Task',
      description: 'Ensuring strict pinning without fallback',
      status: 'waiting_approval',
      priority: 'normal',
      assignedAgentName: 'Athena',
      assignedInstanceId: 'inst-athena-1',
      requiredRuntimeProfileId: 'profile-research-isolated',
      workspacePath: 'C:\\ADE-Isolated-Workspace\\e2e-test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'user',
      requiresApproval: true,
      dependencyTaskIds: [],
      subtaskIds: [],
      delegationDepth: 0,
      dispatchMode: 'manual',
      artifacts: [],
      retryCount: 0,
      maxRetries: 3,
    };

    const binding = taskDispatcher.resolveProfileBinding(athena, task);

    expect(binding.allowed).toBe(true);
    expect(binding.profileId).toBe('profile-research-isolated');
    expect(binding.profileId).not.toBe('profile-host-default');
    expect(binding.runnerEndpoint).toBe('http://127.0.0.1:4635');
    expect(binding.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
    expect(binding.osUserContextId).not.toBe('gilberto-pc\\berto');
  });

  it('6. Actual execution provenance appears only after an execution record exists', () => {
    const task = taskManager.createTask({
      title: 'Provenance Lifecycle Test',
      requiredRuntimeProfileId: 'profile-research-isolated',
      workspacePath: 'C:\\ADE-Isolated-Workspace\\e2e-test',
      assignedAgentName: 'Athena',
    });

    // Before execution record:
    expect(task.executionHistory).toHaveLength(0);
    expect(task.currentExecutionId).toBeUndefined();

    // Simulate worker dispatch and execution record creation
    const execRecord: ADETaskExecution = {
      executionId: 'exec-provenance-test-1',
      taskId: task.taskId,
      agentId: 'Athena',
      instanceId: 'Athena',
      executionProfileId: 'profile-research-isolated',
      boundRuntimeProfileId: 'profile-research-isolated',
      runnerEndpoint: 'http://127.0.0.1:4635',
      osUserContextId: 'gilberto-pc\\ade-research-runner',
      runtime: 'antigravity',
      workspacePath: 'C:\\ADE-Isolated-Workspace\\e2e-test',
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: 450,
      exitCode: 0,
      status: 'completed',
      resultSummary: 'Execution verified',
      workerPid: 44112,
      profileVerified: true,
      artifacts: [],
    };

    taskRepo.upsertTask(task);
    taskRepo.upsertExecution(execRecord);

    const updatedTask = taskRepo.listTasks().find((t) => t.taskId === task.taskId);
    expect(updatedTask?.executionHistory).toHaveLength(1);

    const actual = updatedTask!.executionHistory![0];
    expect(actual.boundRuntimeProfileId).toBe('profile-research-isolated');
    expect(actual.runnerEndpoint).toBe('http://127.0.0.1:4635');
    expect(actual.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
    expect(actual.workerPid).toBe(44112);
  });

  it('7. Missing or invalid routing information does not produce a misleading success indicator', () => {
    // 7A: Non-existent runtime profile requested
    const taskInvalidProfile: ADETask = {
      schemaVersion: 1,
      taskId: 'task-invalid-profile',
      title: 'Invalid Profile Request',
      description: 'Testing invalid profile handling',
      status: 'waiting_approval',
      priority: 'normal',
      assignedAgentName: 'Athena',
      requiredRuntimeProfileId: 'profile-non-existent-999',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'user',
      requiresApproval: true,
      dependencyTaskIds: [],
      subtaskIds: [],
      delegationDepth: 0,
      dispatchMode: 'manual',
      artifacts: [],
      retryCount: 0,
      maxRetries: 3,
    };

    const previewInvalid = resolvePlannedRouting(
      taskInvalidProfile,
      { agentName: 'Athena' },
      runtimeRepo.listProfiles(),
    );

    expect(previewInvalid.allowed).toBe(false);
    expect(previewInvalid.isVerified).toBe(false);
    expect(previewInvalid.error).toContain('is not registered in runtime profiles');

    // 7B: Agent association mismatch (Apollo tasked with profile-research-isolated)
    const taskMismatch: ADETask = {
      ...taskInvalidProfile,
      taskId: 'task-mismatch-apollo',
      assignedAgentName: 'Apollo',
      requiredRuntimeProfileId: 'profile-research-isolated',
    };

    const previewMismatch = resolvePlannedRouting(
      taskMismatch,
      { agentName: 'Apollo', department: 'Quality Assurance' },
      runtimeRepo.listProfiles(),
    );

    expect(previewMismatch.allowed).toBe(false);
    expect(previewMismatch.error).toContain('Account profile routing mismatch');

    // 7C: Offline runner endpoint
    runtimeRepo.updateStatus('profile-research-isolated', 'offline');
    const previewOffline = resolvePlannedRouting(
      { ...taskInvalidProfile, requiredRuntimeProfileId: 'profile-research-isolated' },
      { agentName: 'Athena' },
      runtimeRepo.listProfiles(),
    );

    expect(previewOffline.allowed).toBe(false);
    expect(previewOffline.isOnline).toBe(false);
    expect(previewOffline.error).toContain('is offline');
  });
});
