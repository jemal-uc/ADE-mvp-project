import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import { AppDatabase } from '../src/db/database.js';
import { RuntimeProfileRepository, TaskRepository } from '../src/db/repositories.js';
import { IdentityRegistry } from '../src/identityRegistry.js';
import { AgentRunnerDaemon } from '../src/runner/agentRunner.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('ADE Headquarters Phase 6A.3: Runtime-Aware Routing & Execution Provenance', () => {
  let db: AppDatabase;
  let runtimeRepo: RuntimeProfileRepository;
  let taskRepo: TaskRepository;
  let identityRegistry: IdentityRegistry;
  let taskManager: TaskManager;
  let taskDispatcher: TaskDispatcher;
  let testStorageDir: string;
  let runnerDaemon: AgentRunnerDaemon | null = null;

  const TEST_RUNNER_PORT = 4641;
  const TEST_RUNNER_TOKEN = 'test-routing-token-abc-999';

  beforeEach(() => {
    db = new AppDatabase({ inMemory: true });
    runtimeRepo = new RuntimeProfileRepository(db);
    taskRepo = new TaskRepository(db);

    testStorageDir = path.join(os.tmpdir(), `ade-routing-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(testStorageDir, { recursive: true });

    identityRegistry = new IdentityRegistry({ storageDir: testStorageDir });
    taskManager = new TaskManager({ storageDir: testStorageDir });

    taskDispatcher = new TaskDispatcher({
      taskManager,
      identityRegistry,
      runtimeRepo,
      mockMode: true,
    });
  });

  afterEach(async () => {
    if (runnerDaemon) {
      await runnerDaemon.stop();
      runnerDaemon = null;
    }

    db.close();
    if (fs.existsSync(testStorageDir)) {
      try {
        fs.rmSync(testStorageDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  describe('1. Schema v3 & Execution Provenance Persistence', () => {
    it('applies schema v3 migration runtime_routing_and_provenance_v3', () => {
      const raw = db.getRawDb();
      const v3 = raw.prepare('SELECT * FROM schema_migrations WHERE version = 3').get() as any;
      expect(v3).toBeDefined();
      expect(v3.name).toBe('runtime_routing_and_provenance_v3');
    });

    it('persists execution provenance fields including bound profile, endpoint, and os context', () => {
      const task = taskManager.createTask({
        title: 'Provenance Persistence Test',
        description: 'Verify execution provenance fields in SQLite',
        workspacePath: testStorageDir,
        requiredRuntimeProfileId: 'profile-research-isolated',
      });
      taskRepo.upsertTask(task);

      const execId = `exec-test-prov-1`;
      taskRepo.upsertExecution({
        executionId: execId,
        taskId: task.taskId,
        missionId: 'mission-prov-1',
        agentId: 'Athena',
        instanceId: 'athena-inst-1',
        residentPid: 1234,
        workerPid: 5678,
        executionProfileId: 'profile-research-isolated',
        profileVerified: true,
        boundRuntimeProfileId: 'profile-research-isolated',
        runnerEndpoint: 'http://127.0.0.1:4635',
        osUserContextId: 'gilberto-pc\\ade-research-runner',
        runtime: 'antigravity',
        workspacePath: testStorageDir,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 1500,
        exitCode: 0,
        status: 'completed',
        resultSummary: 'Executed with high fidelity provenance',
        artifacts: ['test_output.json'],
        artifactDetails: [
          {
            path: path.join(testStorageDir, 'test_output.json'),
            name: 'test_output.json',
            sizeBytes: 1024,
            sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          },
        ],
      });

      const tasks = taskRepo.listTasks();
      const foundTask = tasks.find((t) => t.taskId === task.taskId);
      expect(foundTask).toBeDefined();
      expect(foundTask?.executionHistory).toHaveLength(1);

      const history = foundTask!.executionHistory![0];
      expect(history.boundRuntimeProfileId).toBe('profile-research-isolated');
      expect(history.runnerEndpoint).toBe('http://127.0.0.1:4635');
      expect(history.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
      expect(history.workerPid).toBe(5678);
      expect(history.artifactDetails).toHaveLength(1);
      expect(history.artifactDetails![0].sha256).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(history.artifactDetails![0].sizeBytes).toBe(1024);
    });
  });

  describe('2. Runtime-Aware Scheduler (findEligibleAgents)', () => {
    beforeEach(() => {
      identityRegistry.register({
        agentName: 'Atlas Supreme',
        runtime: 'antigravity',
        processId: 1001,
        role: 'Lead Architect',
        department: 'Software Engineering',
        profileLabel: 'Host Default (Account Production Alpha)',
        runtimeProfileId: 'profile-host-default',
      });

      identityRegistry.register({
        agentName: 'Athena',
        runtime: 'antigravity',
        processId: 2002,
        role: 'Research Analyst',
        department: 'Research & Analysis',
        profileLabel: 'Secondary Isolated Runner (Research)',
        runtimeProfileId: 'profile-research-isolated',
      });
    });

    it('matches and scores candidate when requiredRuntimeProfileId matches profile association', () => {
      // Temporarily mark research profile online and verified
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        status: 'online',
        verificationStatus: 'verified',
        associatedAgentIds: ['Athena'],
      });

      const task = taskManager.createTask({
        title: 'Deep Research Task',
        requiredDepartment: 'Research & Analysis',
        requiredRuntimeProfileId: 'profile-research-isolated',
      });

      const profiles = runtimeRepo.listProfiles();
      const available = identityRegistry.list({ activeOnly: true });
      const matches = taskManager.findEligibleAgents(task, available, profiles);

      expect(matches.length).toBe(2);
      const athenaMatch = matches.find((m) => m.agent.agentName === 'Athena');
      const atlasMatch = matches.find((m) => m.agent.agentName === 'Atlas Supreme');

      expect(athenaMatch).toBeDefined();
      expect(athenaMatch?.eligible).toBe(true);
      expect(athenaMatch?.matchReasons.some((r) => r.includes('Associated with requested runtime profile'))).toBe(true);

      expect(atlasMatch).toBeDefined();
      expect(atlasMatch?.eligible).toBe(false);
      expect(atlasMatch?.matchReasons.some((r) => r.includes('not associated with requested runtime profile'))).toBe(true);
    });

    it('rejects all candidates if requested runtime profile is unverified or offline', () => {
      const task = taskManager.createTask({
        title: 'Strict Security Task',
        requiredRuntimeProfileId: 'profile-research-isolated', // Seeded as unverified & offline
      });

      const profiles = runtimeRepo.listProfiles();
      const available = identityRegistry.list({ activeOnly: true });
      const matches = taskManager.findEligibleAgents(task, available, profiles);

      const eligible = matches.filter((m) => m.eligible);
      expect(eligible).toHaveLength(0);

      const athenaMatch = matches.find((m) => m.agent.agentName === 'Athena');
      expect(athenaMatch?.eligible).toBe(false);
      expect(athenaMatch?.matchReasons.some((r) => r.includes('not verified') || r.includes('offline'))).toBe(true);
    });

    it('disambiguates multi-bound Athena using department affinity in auto-schedule mode', () => {
      // Athena is in both host and research profiles
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-host-default',
        displayLabel: 'Host Default',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'single-host',
        status: 'online',
        verificationStatus: 'verified',
        associatedAgentIds: ['Athena', 'Atlas Supreme'],
      });

      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        status: 'online',
        verificationStatus: 'verified',
        associatedAgentIds: ['Athena'],
      });

      const researchTask = taskManager.createTask({
        title: 'Research Investigation',
        requiredDepartment: 'Research & Analysis',
      });

      const profiles = runtimeRepo.listProfiles();
      const available = identityRegistry.list({ activeOnly: true });
      const matches = taskManager.findEligibleAgents(researchTask, available, profiles);

      const athenaMatch = matches.find((m) => m.agent.agentName === 'Athena');
      expect(athenaMatch?.eligible).toBe(true);
      expect(athenaMatch?.matchReasons.some((r) => r.includes('Research department affinity matched isolated profile'))).toBe(true);
    });
  });

  describe('3. Strict Profile Resolution & Fail-Closed Dispatch Policy', () => {
    let mockAgent: ADEAgentIdentity;

    beforeEach(() => {
      mockAgent = identityRegistry.register({
        agentName: 'Atlas Supreme',
        runtime: 'antigravity',
        processId: 3003,
        role: 'Lead Architect',
        department: 'Software Engineering',
        profileLabel: 'Host Default (Account Production Alpha)',
        runtimeProfileId: 'profile-host-default',
      }).identity;
    });

    it('rejects dispatch if explicit runtime profile is unverified (fail-closed)', async () => {
      const task = taskManager.createTask({
        title: 'Unverified Dispatch Test',
        requiredRuntimeProfileId: 'profile-research-isolated',
        assignedInstanceId: mockAgent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Account profile isolation error');
      expect(result.message).toContain('unverified');

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('failed');
      expect(updated?.routingDecisionRationale).toBe('UNVERIFIED_ACCOUNT_DISPATCH_REJECTED');
    });

    it('rejects dispatch if agent is not associated with the requested runtime profile', async () => {
      // Make profile verified but only associated with Athena
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        status: 'online',
        verificationStatus: 'verified',
        associatedAgentIds: ['Athena'],
      });

      // Task explicitly requests profile-research-isolated for Atlas Supreme
      const task = taskManager.createTask({
        title: 'Mismatched Agent Dispatch Test',
        requiredRuntimeProfileId: 'profile-research-isolated',
        assignedInstanceId: mockAgent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Account profile routing mismatch');
      expect(result.message).toContain('Atlas Supreme');

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('failed');
    });

    it('rejects dispatch if target runner daemon endpoint is offline', async () => {
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        runnerEndpoint: 'http://127.0.0.1:4635',
        status: 'offline', // Offline runner
        verificationStatus: 'verified',
        associatedAgentIds: ['Atlas Supreme'],
      });

      const task = taskManager.createTask({
        title: 'Offline Runner Test',
        requiredRuntimeProfileId: 'profile-research-isolated',
        assignedInstanceId: mockAgent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Runner endpoint offline error');

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('failed');
    });
  });

  describe('4. Loopback IPC Dispatch & End-to-End Execution Provenance', () => {
    let athenaAgent: ADEAgentIdentity;

    beforeEach(async () => {
      athenaAgent = identityRegistry.register({
        agentName: 'Athena',
        runtime: 'antigravity',
        processId: 4004,
        role: 'Research Analyst',
        department: 'Research & Analysis',
        runtimeProfileId: 'profile-research-isolated',
      }).identity;

      // Start actual loopback test runner
      runnerDaemon = new AgentRunnerDaemon({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        port: TEST_RUNNER_PORT,
        authToken: TEST_RUNNER_TOKEN,
        executablePath: process.execPath,
        allowedWorkspacePaths: [testStorageDir],
        osUserContextId: 'gilberto-pc\\ade-research-runner',
      });
      await runnerDaemon.start();

      // Configure profile in repository as online & verified
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        runnerEndpoint: `http://127.0.0.1:${TEST_RUNNER_PORT}`,
        status: 'online',
        verificationStatus: 'verified',
        associatedAgentIds: ['Athena'],
      });

      taskDispatcher.setRunnerToken('profile-research-isolated', TEST_RUNNER_TOKEN);
      taskDispatcher.setMockMode(false); // Test real HTTP loopback IPC
    });

    it('dispatches task to isolated runner and records full execution provenance in task and history', async () => {
      const task = taskManager.createTask({
        title: 'End-to-End Isolated Research Mission',
        description: 'Verify execution across secondary Windows context',
        workspacePath: testStorageDir,
        requiredRuntimeProfileId: 'profile-research-isolated',
        assignedInstanceId: athenaAgent.instanceId,
      });

      const dispatchResult = await taskDispatcher.dispatchTask(task.taskId);
      expect(dispatchResult.success).toBe(true);

      const completedTask = taskManager.getTask(task.taskId);
      expect(completedTask).toBeDefined();
      expect(completedTask?.status).toBe('completed');
      expect(completedTask?.boundRuntimeProfileId).toBe('profile-research-isolated');
      expect(completedTask?.runnerEndpoint).toBe(`http://127.0.0.1:${TEST_RUNNER_PORT}`);
      expect(completedTask?.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
      expect(completedTask?.workerPid).toBeDefined();
      expect(completedTask?.routingDecisionRationale).toContain('RUNNER_EXECUTION_COMPLETED');

      // Verify execution record
      expect(completedTask?.executionHistory).toHaveLength(1);
      const execution = completedTask!.executionHistory![0];
      expect(execution.status).toBe('completed');
      expect(execution.boundRuntimeProfileId).toBe('profile-research-isolated');
      expect(execution.runnerEndpoint).toBe(`http://127.0.0.1:${TEST_RUNNER_PORT}`);
      expect(execution.osUserContextId).toBe('gilberto-pc\\ade-research-runner');
      expect(execution.artifactDetails).toBeDefined();
      expect(execution.artifactDetails!.length).toBeGreaterThan(0);
      expect(execution.artifactDetails![0].sha256).toBeDefined();
      expect(execution.artifactDetails![0].sha256).toHaveLength(64);
    });
  });
});
