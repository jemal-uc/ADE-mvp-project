/* eslint-disable pixel-agents/no-inline-colors */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AgentMessage, AgentReview, SharedMemory, TaskHandoff } from '../../shared/collaboration.js';
import type { ADEAgentIdentity } from '../../shared/identity.js';
import type { ADETask, ADETaskApproval, ADETaskExecution } from '../../shared/task.js';
import { AnalyticsEngine } from '../src/db/analyticsEngine.js';
import { AppDatabase } from '../src/db/database.js';
import { JsonToSqliteMigrator } from '../src/db/migrator.js';
import {
  AgentRepository,
  CollaborationRepository,
  MemoryRepository,
  ReviewRepository,
  TaskRepository,
  TelemetryRepository,
} from '../src/db/repositories.js';
import { INITIAL_SCHEMA_SQL, SCHEMA_V2_SQL, SEED_DEPARTMENTS_SQL } from '../src/db/schema.js';

describe('ADE Headquarters Phase 5: Database & Intelligence Engine', () => {
  let db: AppDatabase;
  let testStorageDir: string;

  beforeEach(() => {
    db = new AppDatabase({ inMemory: true });
    testStorageDir = path.join(os.tmpdir(), `ade-db-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(testStorageDir, { recursive: true });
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

  describe('1. Database Core & Schema Initialization', () => {
    it('initializes schema and records migration version 1', () => {
      const raw = db.getRawDb();
      const migration = raw.prepare('SELECT * FROM schema_migrations WHERE version = 1').get() as any;
      expect(migration).toBeDefined();
      expect(migration.name).toBe('initial_relational_schema_v1');
    });

    it('records latest schema migration version 4', () => {
      const raw = db.getRawDb();
      const migration = raw.prepare('SELECT * FROM schema_migrations WHERE version = 4').get() as any;
      expect(migration).toBeDefined();
      expect(migration.name).toBe('agent_identity_stabilization_v4');
    });

    it('records latest schema migration version 7 (dag_orchestration_metadata_v7)', () => {
      const raw = db.getRawDb();
      const migration = raw.prepare('SELECT * FROM schema_migrations WHERE version = 7').get() as any;
      expect(migration).toBeDefined();
      expect(migration.name).toBe('dag_orchestration_metadata_v7');

      // Verify DAG metadata columns exist on tasks
      const cols = raw.prepare("PRAGMA table_info('tasks')").all() as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));
      expect(colNames.has('is_mission')).toBe(true);
      expect(colNames.has('plan_id')).toBe(true);
      expect(colNames.has('plan_schema_version')).toBe(true);
      expect(colNames.has('dag_stage')).toBe(true);
      expect(colNames.has('topological_depth')).toBe(true);
      expect(colNames.has('dag_state')).toBe(true);
      expect(colNames.has('dag_manifest_json')).toBe(true);
      expect(colNames.has('mission_budget_tokens')).toBe(true);
      expect(colNames.has('mission_deadline')).toBe(true);
    });

    it('seeds the four canonical agents with persistent seats in schema v4', () => {
      const raw = db.getRawDb();
      const agents = raw.prepare('SELECT agent_id, role, department, seat_id, palette FROM agents ORDER BY agent_id').all() as any[];
      expect(agents.length).toBe(4);
      const agentIds = agents.map((a) => a.agent_id);
      expect(agentIds).toEqual(['Apollo', 'Athena', 'Atlas Supreme', 'Goose']);
      for (const a of agents) {
        expect(a.seat_id).toBeDefined();
        expect(typeof a.palette).toBe('number');
      }
    });

    it('seeds standard departments', () => {
      const raw = db.getRawDb();
      const depts = raw.prepare('SELECT COUNT(*) as c FROM departments').get() as any;
      expect(depts.c).toBeGreaterThanOrEqual(9);

      const eng = raw.prepare("SELECT * FROM departments WHERE name = 'Software Engineering'").get() as any;
      expect(eng).toBeDefined();
      expect(eng.color).toBe('#3B82F6');
    });

    it('enforces foreign key constraints', () => {
      const raw = db.getRawDb();
      const fkCheck = raw.prepare('PRAGMA foreign_keys').get() as any;
      expect(Object.values(fkCheck)[0]).toBe(1);

      // Attempting to insert agent instance with non-existent agent fails foreign key check
      expect(() => {
        raw.prepare(`
          INSERT INTO agent_instances (instance_id, agent_id, runtime, process_id, registered_at, last_heartbeat_at)
          VALUES ('inst-fail', 'non-existent-agent', 'antigravity', 9999, '2026-01-01', '2026-01-01')
        `).run();
      }).toThrow(/FOREIGN KEY/i);
    });

    it('passes integrity check on clean database', () => {
      const integrity = db.checkIntegrity();
      expect(integrity.ok).toBe(true);
      expect(integrity.details).toEqual(['ok']);
    });
  });

  describe('2. Transaction Management & Rollback', () => {
    it('commits atomic operations on success', () => {
      const raw = db.getRawDb();
      const initialCount = (raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c;
      expect(initialCount).toBe(4);

      db.transaction(() => {
        raw.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('AgentA', 'Tester', 'Software Engineering', '2026-01-01', '2026-01-01')").run();
        raw.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('AgentB', 'Tester', 'Software Engineering', '2026-01-01', '2026-01-01')").run();
      });

      const count = (raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c;
      expect(count).toBe(initialCount + 2);
    });

    it('rolls back all operations on transaction failure', () => {
      const raw = db.getRawDb();
      expect(() => {
        db.transaction(() => {
          raw.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('AgentC', 'Tester', 'Software Engineering', '2026-01-01', '2026-01-01')").run();
          throw new Error('Simulated abort');
        });
      }).toThrow('Simulated abort');

      const row = raw.prepare("SELECT * FROM agents WHERE agent_id = 'AgentC'").get();
      expect(row).toBeUndefined();
    });

    it('supports nested transactions via SQLite savepoints', () => {
      const raw = db.getRawDb();
      const initialCount = (raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c;
      expect(initialCount).toBe(4);

      db.transaction(() => {
        raw.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('AgentOuter', 'Lead', 'Executive / Orchestration', '2026-01-01', '2026-01-01')").run();

        // Nested inner transaction
        db.transaction(() => {
          raw.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('AgentInner', 'Worker', 'Executive / Orchestration', '2026-01-01', '2026-01-01')").run();
        });
      });

      const count = (raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c;
      expect(count).toBe(initialCount + 2);
    });
  });

  describe('3. Relational Repositories', () => {
    it('AgentRepository: upserts and lists instances', () => {
      const repo = new AgentRepository(db);
      const identity: ADEAgentIdentity = {
        schemaVersion: 1,
        instanceId: 'inst-1',
        agentName: 'Atlas Supreme',
        runtime: 'antigravity',
        processId: 1234,
        role: 'Chief AI Architect',
        department: 'Executive / Orchestration',
        profileLabel: 'Work Profile',
        workspacePath: 'C:\\workspace',
        registeredAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        source: 'discovery',
      };

      repo.upsertInstance(identity);
      const list = repo.listInstances();
      expect(list.length).toBe(1);
      expect(list[0].agentName).toBe('Atlas Supreme');
      expect(list[0].role).toBe('Chief AI Architect');
      expect(list[0].department).toBe('Executive / Orchestration');
    });

    it('AgentRepository: canonicalizes legacy Atlas to Atlas Supreme', () => {
      const repo = new AgentRepository(db);
      repo.upsertInstance({
        schemaVersion: 1,
        instanceId: 'inst-legacy-atlas',
        agentName: 'Atlas',
        runtime: 'antigravity',
        processId: 5678,
        role: 'Chief AI Architect',
        department: 'Executive / Orchestration',
        registeredAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        source: 'discovery',
      });
      const inst = repo.listInstances().find((i) => i.instanceId === 'inst-legacy-atlas');
      expect(inst?.agentName).toBe('Atlas Supreme');
    });

    it('TaskRepository: upserts tasks, dependencies, and executions', () => {
      const agentRepo = new AgentRepository(db);
      agentRepo.upsertInstance({
        schemaVersion: 1,
        instanceId: 'inst-worker',
        agentName: 'Athena',
        runtime: 'antigravity',
        processId: 5678,
        role: 'Research Analyst',
        department: 'Research & Analysis',
        registeredAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        source: 'manual',
      });

      const taskRepo = new TaskRepository(db);
      const execution: ADETaskExecution = {
        executionId: 'exec-1',
        taskId: 'task-1',
        agentId: 'Athena',
        instanceId: 'inst-worker',
        residentPid: 5678,
        workerPid: 5679,
        executionProfileId: 'profile-primary',
        profileVerified: true,
        runtime: 'antigravity',
        workspacePath: 'C:\\workspace',
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 4500,
        exitCode: 0,
        status: 'completed',
        resultSummary: 'Analysis verified',
        artifacts: ['C:\\workspace\\analysis.md'],
      };

      const task: ADETask = {
        schemaVersion: 1,
        taskId: 'task-1',
        title: 'Deep Market Research',
        description: 'Perform market intelligence benchmark',
        status: 'completed',
        priority: 'high',
        assignedAgentName: 'Athena',
        assignedInstanceId: 'inst-worker',
        assignedPid: 5678,
        requiredDepartment: 'Research & Analysis',
        requiredRole: 'Research Analyst',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 4500,
        createdBy: 'user',
        requiresApproval: false,
        dependencyTaskIds: [],
        subtaskIds: [],
        delegationDepth: 0,
        dispatchMode: 'automatic',
        retryCount: 0,
        maxRetries: 3,
        executionHistory: [execution],
        profileVerified: true,
      };

      taskRepo.upsertTask(task);
      const retrieved = taskRepo.listTasks();
      expect(retrieved.length).toBe(1);
      expect(retrieved[0].taskId).toBe('task-1');
      expect(retrieved[0].status).toBe('completed');
      expect(retrieved[0].executionHistory?.length).toBe(1);
      expect(retrieved[0].executionHistory![0].exitCode).toBe(0);
    });

    it('TaskRepository: upserts and retrieves approvals', () => {
      const taskRepo = new TaskRepository(db);
      // Insert minimal parent task
      taskRepo.upsertTask({
        schemaVersion: 1,
        taskId: 'task-approval-test',
        title: 'Risky Operation',
        description: 'Execute dangerous script',
        status: 'waiting_approval',
        priority: 'critical',
        createdAt: new Date().toISOString(),
        requiresApproval: true,
      } as any);

      const approval: ADETaskApproval = {
        schemaVersion: 1,
        approvalId: 'appr-1',
        taskId: 'task-approval-test',
        requestedBy: 'Atlas',
        actionType: 'command_execution',
        actionDetails: 'rm -rf /tmp/test',
        riskLevel: 'high',
        status: 'approved',
        requestedAt: new Date().toISOString(),
        decidedAt: new Date().toISOString(),
        decidedBy: 'Admin',
        decisionReason: 'Verified safe by lead',
      };

      taskRepo.upsertApproval(approval);
      const list = taskRepo.listApprovals();
      expect(list.length).toBe(1);
      expect(list[0].approvalId).toBe('appr-1');
      expect(list[0].decisionReason).toBe('Verified safe by lead');
    });

    it('CollaborationRepository: upserts and lists messages and handoffs', () => {
      const taskRepo = new TaskRepository(db);
      taskRepo.upsertTask({
        schemaVersion: 1,
        taskId: 'task-collab',
        title: 'Collab Task',
        description: 'Testing handoff',
        status: 'running',
        priority: 'normal',
        createdAt: new Date().toISOString(),
      } as any);

      const collabRepo = new CollaborationRepository(db);
      const msg: AgentMessage = {
        schemaVersion: 1,
        messageId: 'msg-1',
        conversationId: 'conv-1',
        senderAgentId: 'Atlas',
        senderAgentName: 'Atlas Supreme',
        recipientAgentId: 'Athena',
        recipientAgentName: 'Athena',
        messageType: 'task_handoff',
        content: 'Transferring packet parser deliverable',
        createdAt: new Date().toISOString(),
        status: 'delivered',
      };

      collabRepo.upsertMessage(msg);
      const msgs = collabRepo.listMessages();
      expect(msgs.length).toBe(1);
      expect(msgs[0].messageId).toBe('msg-1');
      expect(msgs[0].content).toContain('Transferring');

      const handoff: TaskHandoff = {
        schemaVersion: 1,
        handoffId: 'hnd-1',
        currentTaskId: 'task-collab',
        sourceAgentId: 'Atlas',
        destinationAgentId: 'Athena',
        objective: 'Complete verification',
        completedWork: 'Drafted parser',
        remainingWork: 'Write tests',
        workspacePath: 'C:\\workspace',
        relevantArtifactPaths: ['C:\\workspace\\parser.ts'],
        importantConstraints: ['Must use ChaCha20 cipher'],
        outstandingDecisions: [],
        expectedDeliverable: 'Passing tests',
        handoffTimestamp: new Date().toISOString(),
        status: 'accepted',
        acceptedAt: new Date().toISOString(),
      };

      collabRepo.upsertHandoff(handoff);
      const handoffs = collabRepo.listHandoffs();
      expect(handoffs.length).toBe(1);
      expect(handoffs[0].handoffId).toBe('hnd-1');
      expect(handoffs[0].importantConstraints).toContain('Must use ChaCha20 cipher');
    });

    it('MemoryRepository: stores shared memories and tags', () => {
      const memoryRepo = new MemoryRepository(db);
      const memory: SharedMemory = {
        schemaVersion: 1,
        memoryId: 'mem-1',
        scope: 'global',
        title: 'LFU Cache Sizing Policy',
        summary: 'Cache eviction should use minimum 128 elements threshold',
        tags: ['architecture', 'performance', 'cache'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'Atlas',
        approvalStatus: 'approved',
        approvedBy: 'Lead',
        approvedAt: new Date().toISOString(),
        isHypothesis: false,
      };

      memoryRepo.upsertMemory(memory);
      const memories = memoryRepo.listMemories();
      expect(memories.length).toBe(1);
      expect(memories[0].memoryId).toBe('mem-1');
      expect(memories[0].tags).toContain('performance');
    });

    it('ReviewRepository: stores reviews and findings', () => {
      const taskRepo = new TaskRepository(db);
      taskRepo.upsertTask({
        schemaVersion: 1,
        taskId: 'task-review',
        title: 'Review Target',
        description: 'Needs code review',
        status: 'running',
        priority: 'normal',
        createdAt: new Date().toISOString(),
      } as any);

      const reviewRepo = new ReviewRepository(db);
      const review: AgentReview = {
        schemaVersion: 1,
        reviewId: 'rev-1',
        taskId: 'task-review',
        reviewerAgentId: 'Apollo',
        reviewerAgentName: 'Apollo',
        authorAgentId: 'Goose',
        authorAgentName: 'Goose',
        verdict: 'needs_revision',
        summary: 'Replay window omitted from security spec',
        findings: [
          {
            severity: 'critical',
            description: 'Missing replay window check in packet verification loop',
            artifactReference: 'packet-parser.ts',
          },
        ],
        createdAt: new Date().toISOString(),
      };

      reviewRepo.upsertReview(review);
      const reviews = reviewRepo.listReviews();
      expect(reviews.length).toBe(1);
      expect(reviews[0].reviewId).toBe('rev-1');
      expect(reviews[0].verdict).toBe('needs_revision');
      expect(reviews[0].findings.length).toBe(1);
      expect(reviews[0].findings[0].severity).toBe('critical');
    });

    it('TelemetryRepository: logs and queries telemetry events', () => {
      const telemetryRepo = new TelemetryRepository(db);
      telemetryRepo.logEvent({
        eventType: 'worker_dispatched',
        timestamp: new Date().toISOString(),
        agentId: 'Atlas',
        taskId: 'task-99',
        runtime: 'antigravity',
        workerPid: 4567,
        metadata: { cli: 'agy', promptTokens: 120 },
      });

      const events = telemetryRepo.getEvents({ taskId: 'task-99' });
      expect(events.length).toBe(1);
      expect(events[0].event_type).toBe('worker_dispatched');
      expect(events[0].worker_pid).toBe(4567);
      expect(events[0].metadata?.cli).toBe('agy');
    });
  });

  describe('4. Historical Analytics Engine', () => {
    it('computes system overview and aggregations accurately', () => {
      const agentRepo = new AgentRepository(db);
      agentRepo.upsertInstance({
        schemaVersion: 1,
        instanceId: 'inst-1',
        agentName: 'Atlas Supreme',
        runtime: 'antigravity',
        processId: 1000,
        role: 'Chief AI Architect',
        department: 'Executive / Orchestration',
        registeredAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        source: 'discovery',
      });

      const taskRepo = new TaskRepository(db);
      taskRepo.upsertTask({
        schemaVersion: 1,
        taskId: 'task-success-1',
        title: 'Task 1',
        description: 'Complete successfully',
        status: 'completed',
        priority: 'high',
        assignedAgentName: 'Atlas Supreme',
        assignedInstanceId: 'inst-1',
        requiredDepartment: 'Executive / Orchestration',
        createdAt: '2026-01-01T00:00:00Z',
        completedAt: '2026-01-01T00:00:30Z',
        durationMs: 30000,
      } as any);

      taskRepo.upsertTask({
        schemaVersion: 1,
        taskId: 'task-failed-2',
        title: 'Task 2',
        description: 'Fail on execution',
        status: 'failed',
        priority: 'normal',
        assignedAgentName: 'Atlas Supreme',
        assignedInstanceId: 'inst-1',
        requiredDepartment: 'Executive / Orchestration',
        createdAt: '2026-01-01T01:00:00Z',
        completedAt: '2026-01-01T01:00:15Z',
        durationMs: 15000,
      } as any);

      const analytics = new AnalyticsEngine(db);
      const overview = analytics.getOverview();

      // In Schema v4, 4 canonical agents are seeded by default
      expect(overview.summary.totalAgents).toBe(4);
      expect(overview.summary.totalTasks).toBe(2);
      expect(overview.summary.completedTasks).toBe(1);
      expect(overview.summary.failedTasks).toBe(1);

      const agentPerf = analytics.getAgentPerformance();
      expect(agentPerf.length).toBe(4);
      const atlasPerf = agentPerf.find((a) => a.agentName === 'Atlas Supreme');
      expect(atlasPerf).toBeDefined();
      expect(atlasPerf!.completedTasks).toBe(1);
      expect(atlasPerf!.completionRatePercent).toBe(50);

      const deptPerf = analytics.getDepartmentPerformance();
      const execDept = deptPerf.find((d) => d.department === 'Executive / Orchestration');
      expect(execDept).toBeDefined();
      expect(execDept!.totalTasks).toBe(2);
      expect(execDept!.completionRatePercent).toBe(50);
    });
  });

  describe('5. JSON-to-SQLite Migration Engine', () => {
    it('executes dry run and full transactional migration with strict reconciliation', () => {
      // 1. Prepare sample JSON source files in testStorageDir
      const identities = {
        schemaVersion: 1,
        identities: {
          'inst-sample': {
            schemaVersion: 1,
            instanceId: 'inst-sample',
            agentName: 'SampleAgent',
            runtime: 'antigravity',
            processId: 7777,
            role: 'Tester',
            department: 'Quality Assurance',
            registeredAt: '2026-01-01T00:00:00Z',
            lastHeartbeatAt: '2026-01-01T00:00:00Z',
            source: 'discovery',
          },
        },
      };

      const tasks = {
        schemaVersion: 1,
        tasks: {
          'task-sample': {
            schemaVersion: 1,
            taskId: 'task-sample',
            title: 'Sample Migration Task',
            description: 'Verify migration from JSON',
            status: 'completed',
            priority: 'normal',
            assignedAgentName: 'SampleAgent',
            assignedInstanceId: 'inst-sample',
            assignedPid: 7777,
            requiredDepartment: 'Quality Assurance',
            requiredRole: 'Tester',
            createdAt: '2026-01-01T00:00:00Z',
            durationMs: 12000,
            executionHistory: [
              {
                executionId: 'exec-sample',
                taskId: 'task-sample',
                agentId: 'SampleAgent',
                instanceId: 'inst-sample',
                residentPid: 7777,
                workerPid: 7778,
                executionProfileId: 'default',
                profileVerified: true,
                runtime: 'antigravity',
                workspacePath: 'C:\\test',
                startedAt: '2026-01-01T00:00:00Z',
                status: 'completed',
                artifacts: [],
              },
            ],
          },
        },
      };

      const approvals = {
        schemaVersion: 1,
        approvals: {
          'appr-sample': {
            schemaVersion: 1,
            approvalId: 'appr-sample',
            taskId: 'task-sample',
            requestedBy: 'SampleAgent',
            actionType: 'agent_launch',
            actionDetails: 'Launch QA worker',
            riskLevel: 'low',
            status: 'approved',
            requestedAt: '2026-01-01T00:00:00Z',
            decisionReason: 'Approved for test',
          },
        },
      };

      fs.writeFileSync(path.join(testStorageDir, 'identities.json'), JSON.stringify(identities, null, 2));
      fs.writeFileSync(path.join(testStorageDir, 'tasks.json'), JSON.stringify(tasks, null, 2));
      fs.writeFileSync(path.join(testStorageDir, 'approvals.json'), JSON.stringify(approvals, null, 2));

      const migrator = new JsonToSqliteMigrator(db, { storageDir: testStorageDir });

      // Step A: Dry Run
      const dryReport = migrator.migrate({ dryRun: true });
      expect(dryReport.dryRun).toBe(true);
      expect(dryReport.success).toBe(true);
      expect(dryReport.reconciliation.identities.source).toBe(1);
      expect(dryReport.reconciliation.tasks.source).toBe(1);
      expect(dryReport.reconciliation.executions.source).toBe(1);
      expect(dryReport.reconciliation.approvals.source).toBe(1);

      // Verify DB still contains exactly baseline canonical agents after dry run (no records added)
      const raw = db.getRawDb();
      expect((raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c).toBe(4);

      // Step B: Real Migration
      const realReport = migrator.migrate({ dryRun: false });
      expect(realReport.dryRun).toBe(false);
      expect(realReport.success).toBe(true);
      expect(realReport.backupPath).toBeDefined();
      expect(fs.existsSync(realReport.backupPath!)).toBe(true);

      // Reconciled counts in DB
      expect(realReport.reconciliation.identities.match).toBe(true);
      expect(realReport.reconciliation.tasks.match).toBe(true);
      expect(realReport.reconciliation.executions.match).toBe(true);
      expect(realReport.reconciliation.approvals.match).toBe(true);

      const dbAgentCount = (raw.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c;
      const dbTaskCount = (raw.prepare('SELECT COUNT(*) as c FROM tasks').get() as any).c;
      const dbExecCount = (raw.prepare('SELECT COUNT(*) as c FROM executions').get() as any).c;
      const dbApprCount = (raw.prepare('SELECT COUNT(*) as c FROM task_approvals').get() as any).c;

      // 4 baseline canonical agents + 1 migrated SampleAgent = 5 agents
      expect(dbAgentCount).toBe(5);
      expect(dbTaskCount).toBe(1);
      expect(dbExecCount).toBe(1);
      expect(dbApprCount).toBe(1);
    });
  });

  describe('6. Schema Migration Compatibility & Idempotency', () => {
    it('verifies idempotent initialization on existing schema v4 database', () => {
      const dbPath = path.join(testStorageDir, 'idempotent-v4.db');
      const firstDb = new AppDatabase({ dbPath });
      const rawFirst = firstDb.getRawDb();
      expect((rawFirst.prepare('SELECT COUNT(*) as c FROM agents').get() as any).c).toBe(4);
      firstDb.close();

      // Re-open existing database — should be completely idempotent
      const secondDb = new AppDatabase({ dbPath });
      const rawSecond = secondDb.getRawDb();
      const versions = rawSecond.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as any[];
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);

      const agents = rawSecond.prepare('SELECT agent_id FROM agents ORDER BY agent_id').all() as any[];
      expect(agents.length).toBe(4);
      expect(agents.map((a) => a.agent_id)).toEqual(['Apollo', 'Athena', 'Atlas Supreme', 'Goose']);

      const integrity = secondDb.checkIntegrity();
      expect(integrity.ok).toBe(true);
      secondDb.close();
    });

    it('migrates an initial schema v1 database to current schema v4 while preserving data', () => {
      const v1DbPath = path.join(testStorageDir, 'v1-migration.db');
      // Set up a raw SQLite database with Schema v1
      const { DatabaseSync } = require('node:sqlite');
      const rawV1 = new DatabaseSync(v1DbPath);
      rawV1.exec(INITIAL_SCHEMA_SQL);
      rawV1.exec(SEED_DEPARTMENTS_SQL);
      rawV1.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        1,
        'initial_relational_schema_v1',
        new Date().toISOString(),
      );
      rawV1.prepare("INSERT INTO agents (agent_id, role, department, created_at, updated_at) VALUES ('LegacyAuditor', 'Auditor', 'Security', '2026-01-01', '2026-01-01')").run();
      rawV1.prepare(`
        INSERT INTO tasks (task_id, title, description, status, priority, assigned_agent_id, created_at, updated_at)
        VALUES ('task-v1-001', 'Legacy V1 Task', 'Preserve across migrations', 'completed', 'normal', 'LegacyAuditor', '2026-01-01', '2026-01-01')
      `).run();
      rawV1.close();

      // Opening with AppDatabase runs migrations v2 -> v3 -> v4
      const migratedDb = new AppDatabase({ dbPath: v1DbPath });
      const raw = migratedDb.getRawDb();

      // Migrations 1, 2, 3, 4, 5 all recorded
      const versions = raw.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as any[];
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);

      // Legacy auditor preserved and 4 canonical agents seeded
      const legacyAgent = raw.prepare("SELECT * FROM agents WHERE agent_id = 'LegacyAuditor'").get() as any;
      expect(legacyAgent).toBeDefined();
      const canonicals = raw.prepare("SELECT agent_id FROM agents WHERE agent_id IN ('Atlas Supreme', 'Athena', 'Apollo', 'Goose')").all();
      expect(canonicals.length).toBe(4);

      // Historical task preserved
      const task = raw.prepare("SELECT * FROM tasks WHERE task_id = 'task-v1-001'").get() as any;
      expect(task).toBeDefined();
      expect(task.title).toBe('Legacy V1 Task');

      migratedDb.close();
    });

    it('migrates a schema v2 database to current schema v4 while preserving runtime profiles', () => {
      const v2DbPath = path.join(testStorageDir, 'v2-migration.db');
      const { DatabaseSync } = require('node:sqlite');
      const rawV2 = new DatabaseSync(v2DbPath);
      rawV2.exec(INITIAL_SCHEMA_SQL);
      rawV2.exec(SEED_DEPARTMENTS_SQL);
      rawV2.exec(SCHEMA_V2_SQL);
      rawV2.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?), (2, ?, ?)').run(
        'initial_relational_schema_v1',
        new Date().toISOString(),
        'runtime_profiles_and_isolation_v2',
        new Date().toISOString(),
      );
      rawV2.close();

      const migratedDb = new AppDatabase({ dbPath: v2DbPath });
      const raw = migratedDb.getRawDb();

      const versions = raw.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as any[];
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);

      // Runtime profiles from v2 exist
      const profiles = raw.prepare('SELECT runtime_profile_id FROM runtime_profiles').all() as any[];
      expect(profiles.length).toBeGreaterThanOrEqual(1);

      migratedDb.close();
    });

    it('migrates schema v3 to v4: re-links transient Goose PIDs while protecting Atlas', () => {
      const v3DbPath = path.join(testStorageDir, 'v3-migration.db');
      const { DatabaseSync } = require('node:sqlite');
      const rawV3 = new DatabaseSync(v3DbPath);
      rawV3.exec(INITIAL_SCHEMA_SQL);
      rawV3.exec(SEED_DEPARTMENTS_SQL);
      rawV3.exec(SCHEMA_V2_SQL);
      rawV3.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?), (2, ?, ?), (3, ?, ?)').run(
        'initial_relational_schema_v1',
        new Date().toISOString(),
        'runtime_profiles_and_isolation_v2',
        new Date().toISOString(),
        'runtime_routing_and_provenance_v3',
        new Date().toISOString(),
      );

      // Insert pre-v4 tasks and executions
      rawV3.prepare(`
        INSERT INTO tasks (task_id, title, description, status, priority, assigned_agent_id, created_at, updated_at)
        VALUES ('task-v3-goose', 'Goose Task', 'Goose test', 'completed', 'normal', 'Goose 7777', '2026-01-01', '2026-01-01')
      `).run();
      rawV3.prepare(`
        INSERT INTO tasks (task_id, title, description, status, priority, assigned_agent_id, created_at, updated_at)
        VALUES ('task-v3-atlas', 'Atlas Task', 'Atlas test', 'completed', 'normal', 'Atlas (28940)', '2026-01-01', '2026-01-01')
      `).run();
      rawV3.close();

      // Open with AppDatabase to apply Migration v4
      const migratedDb = new AppDatabase({ dbPath: v3DbPath });
      const raw = migratedDb.getRawDb();

      const gooseTask = raw.prepare("SELECT assigned_agent_id FROM tasks WHERE task_id = 'task-v3-goose'").get() as any;
      const atlasTask = raw.prepare("SELECT assigned_agent_id FROM tasks WHERE task_id = 'task-v3-atlas'").get() as any;

      // Goose 7777 re-linked to canonical Goose
      expect(gooseTask.assigned_agent_id).toBe('Goose');
      // Atlas (28940) preserved verbatim
      expect(atlasTask.assigned_agent_id).toBe('Atlas (28940)');

      migratedDb.close();
    });
  });
});
