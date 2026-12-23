import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import { AppDatabase } from '../src/db/database.js';
import { RuntimeProfileRepository } from '../src/db/repositories.js';
import { IdentityRegistry } from '../src/identityRegistry.js';
import { AgentRunnerDaemon } from '../src/runner/agentRunner.js';
import { TaskDispatcher } from '../src/taskDispatcher.js';
import { TaskManager } from '../src/taskManager.js';

describe('ADE Headquarters Phase 6A: Multi-Account Runtime Isolation & Verification', () => {
  let db: AppDatabase;
  let runtimeRepo: RuntimeProfileRepository;
  let identityRegistry: IdentityRegistry;
  let taskManager: TaskManager;
  let taskDispatcher: TaskDispatcher;
  let testStorageDir: string;
  let runnerDaemon: AgentRunnerDaemon | null = null;

  const TEST_RUNNER_PORT = 4639;
  const TEST_RUNNER_TOKEN = 'test-secret-token-xyz-123';

  beforeEach(() => {
    db = new AppDatabase({ inMemory: true });
    runtimeRepo = new RuntimeProfileRepository(db);

    testStorageDir = path.join(os.tmpdir(), `ade-auth-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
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
        /* ignore cleanup */
      }
    }
  });

  describe('1. Schema v2 & RuntimeProfileRepository Operations', () => {
    it('initializes schema v2 and records migration', () => {
      const raw = db.getRawDb();
      const migration = raw.prepare('SELECT * FROM schema_migrations WHERE version = 2').get() as any;
      expect(migration).toBeDefined();
      expect(migration.name).toBe('runtime_profiles_and_isolation_v2');
    });

    it('populates initial runtime profile seeds', () => {
      const profiles = runtimeRepo.listProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(3);

      const hostProfile = runtimeRepo.getProfile('profile-host-default');
      expect(hostProfile).toBeDefined();
      expect(hostProfile?.verificationStatus).toBe('verified');
      expect(hostProfile?.isolationMethod).toBe('single-host');

      const researchProfile = runtimeRepo.getProfile('profile-research-isolated');
      expect(researchProfile).toBeDefined();
      expect(researchProfile?.verificationStatus).toBe('unverified');
      expect(researchProfile?.isolationMethod).toBe('windows-user');
    });

    it('upserts and retrieves custom runtime profiles', () => {
      const custom = runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-custom-test',
        displayLabel: 'Custom Isolated Runner (Test)',
        provider: 'antigravity',
        authenticationMethod: 'google-oauth',
        isolationMethod: 'windows-user',
        osUserContextId: 'domain\\test-runner',
        verificationStatus: 'unverified',
        status: 'offline',
        allowedWorkspacePaths: [testStorageDir],
        associatedAgentIds: ['Atlas Supreme'],
      });

      expect(custom.runtimeProfileId).toBe('profile-custom-test');
      expect(custom.displayLabel).toBe('Custom Isolated Runner (Test)');

      const fetched = runtimeRepo.getProfile('profile-custom-test');
      expect(fetched).toBeDefined();
      expect(fetched?.osUserContextId).toBe('domain\\test-runner');
      expect(fetched?.allowedWorkspacePaths).toContain(testStorageDir);
      expect(fetched?.associatedAgentIds).toContain('Atlas Supreme');
    });

    it('updates verification status and account identity', () => {
      runtimeRepo.updateVerification(
        'profile-research-isolated',
        'verified',
        'windows-user-runner (gilberto-pc\\ade-research-runner)',
        'research-test@internal.domain',
      );

      const updated = runtimeRepo.getProfile('profile-research-isolated');
      expect(updated?.verificationStatus).toBe('verified');
      expect(updated?.verifiedAccountIdentity).toBe('research-test@internal.domain');
      expect(updated?.lastVerifiedAt).toBeDefined();
    });

    it('associates and disassociates agents with profiles', () => {
      runtimeRepo.associateAgent('profile-research-isolated', 'AgentX');
      let profile = runtimeRepo.getProfile('profile-research-isolated');
      expect(profile?.associatedAgentIds).toContain('AgentX');

      runtimeRepo.disassociateAgent('profile-research-isolated', 'AgentX');
      profile = runtimeRepo.getProfile('profile-research-isolated');
      expect(profile?.associatedAgentIds).not.toContain('AgentX');
    });

    it('prevents deletion of host-default runtime profile', () => {
      const deleted = runtimeRepo.deleteProfile('profile-host-default');
      expect(deleted).toBe(false);

      const stillExists = runtimeRepo.getProfile('profile-host-default');
      expect(stillExists).toBeDefined();
    });
  });

  describe('2. Fail-Closed Routing & Account Isolation Policy', () => {
    let mockAgent: ADEAgentIdentity;

    beforeEach(() => {
      mockAgent = identityRegistry.register({
        processId: 8888,
        agentName: 'Atlas Supreme',
        role: 'Research Specialist',
        department: 'Advanced Research',
        runtime: 'antigravity',
        workspacePath: testStorageDir,
        profileLabel: 'Host Default (Account Production Alpha)',
      }).identity;
    });

    it('rejects dispatch to unverified secondary profile and blocks task', async () => {
      const task = taskManager.createTask({
        title: 'Task Requiring Isolated Context',
        description: 'Analyze data under isolated secondary credentials',
        workspacePath: testStorageDir,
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
      expect(updated?.errorSummary).toContain('Silently executing under host default profile is rejected');
    });

    it('rejects dispatch to unregistered profile and fails task', async () => {
      const task = taskManager.createTask({
        title: 'Task Requiring Nonexistent Account',
        description: 'Execute under phantom profile',
        workspacePath: testStorageDir,
        requiredRuntimeProfileId: 'profile-phantom-nonexistent',
        assignedInstanceId: mockAgent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(false);
      expect(result.message).toContain('not registered in runtime profiles');

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('failed');
      expect(updated?.routingDecisionRationale).toBe('UNVERIFIED_ACCOUNT_DISPATCH_REJECTED');
    });

    it('dispatches successfully when bound to verified host-default profile', async () => {
      const task = taskManager.createTask({
        title: 'Task for Verified Host Context',
        description: 'Execute using verified default host credentials',
        workspacePath: testStorageDir,
        requiredRuntimeProfileId: 'profile-host-default',
        assignedInstanceId: mockAgent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(true);

      // Wait for mock worker completion
      await new Promise((r) => setTimeout(r, 60));

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('completed');
      expect(updated?.executionProfileId).toBe('profile-host-default');
      expect(updated?.profileVerified).toBe(true);
    });
  });

  describe('3. Agent Runner Daemon & Loopback IPC Protocol', () => {
    beforeEach(async () => {
      runnerDaemon = new AgentRunnerDaemon({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        port: TEST_RUNNER_PORT,
        authToken: TEST_RUNNER_TOKEN,
        executablePath: process.execPath,
        allowedWorkspacePaths: [testStorageDir],
      });
      await runnerDaemon.start();
    });

    it('responds to health / ping on loopback interface', async () => {
      const res = await fetch(`http://127.0.0.1:${TEST_RUNNER_PORT}/health`);
      expect(res.status).toBe(200);

      const data = (await res.json()) as any;
      expect(data.status).toBe('online');
      expect(data.runtimeProfileId).toBe('profile-research-isolated');
      expect(data.osUserContextId).toBeDefined();
      expect(data.pid).toBe(process.pid);
    });

    it('rejects unauthenticated dispatch requests with 401', async () => {
      const res = await fetch(`http://127.0.0.1:${TEST_RUNNER_PORT}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: 'task-123',
          executionId: 'exec-123',
          workspacePath: testStorageDir,
        }),
      });

      expect(res.status).toBe(401);
      const data = (await res.json()) as any;
      expect(data.error).toContain('Unauthorized');
    });

    it('verifies runtime context through /verify endpoint', async () => {
      const res = await fetch(`http://127.0.0.1:${TEST_RUNNER_PORT}/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_RUNNER_TOKEN}`,
        },
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as any;
      expect(data.method).toContain('runner');
      expect(data.details).toBeDefined();
    });

    it('executes task through runner daemon over loopback IPC', async () => {
      // 1. Mark profile verified with runner endpoint in repository
      runtimeRepo.upsertProfile({
        runtimeProfileId: 'profile-research-isolated',
        displayLabel: 'Secondary Isolated Runner (Research)',
        runnerEndpoint: `http://127.0.0.1:${TEST_RUNNER_PORT}`,
        verificationStatus: 'verified',
        status: 'online',
      });

      // 2. Set token in dispatcher and disable mockMode for real loopback dispatch
      taskDispatcher.setMockMode(false);
      taskDispatcher.setRunnerToken('profile-research-isolated', TEST_RUNNER_TOKEN);

      const agent = identityRegistry.register({
        processId: 7777,
        agentName: 'Athena',
        role: 'Research Worker',
        department: 'Advanced Research',
        runtime: 'antigravity',
        workspacePath: testStorageDir,
      }).identity;

      const task = taskManager.createTask({
        title: 'IPC Runner Execution Test',
        description: 'Verify isolated execution over loopback IPC',
        workspacePath: testStorageDir,
        requiredRuntimeProfileId: 'profile-research-isolated',
        assignedInstanceId: agent.instanceId,
      });

      const result = await taskDispatcher.dispatchTask(task.taskId);
      expect(result.success).toBe(true);

      const updated = taskManager.getTask(task.taskId);
      expect(updated?.status).toBe('completed');
      expect(updated?.boundRuntimeProfileId).toBe('profile-research-isolated');
      expect(updated?.routingDecisionRationale).toContain('RUNNER_EXECUTION_COMPLETED');
      expect(updated?.executionHistory?.[0].runnerEndpoint).toBe(`http://127.0.0.1:${TEST_RUNNER_PORT}`);
    });
  });
});
