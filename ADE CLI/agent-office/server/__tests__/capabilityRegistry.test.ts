import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import type { ADETask } from '../../shared/task.js';
import { CapabilityRepository } from '../src/capabilityRepository.js';
import { AppDatabase } from '../src/db/database.js';
import { TaskManager } from '../src/taskManager.js';

describe('Phase 6B.1: Dynamic Agent Capability & Skill Registry', () => {
  let db: AppDatabase;
  let repo: CapabilityRepository;
  let testStorageDir: string;

  beforeEach(() => {
    testStorageDir = path.join(os.tmpdir(), `ade-cap-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(testStorageDir, { recursive: true });
    db = new AppDatabase({ inMemory: true });
    repo = new CapabilityRepository(db);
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

  describe('1. Schema v4 to v5 Migration & Schema Integrity', () => {
    it('applies Schema v5 migration and records schema version 5', () => {
      const raw = db.getRawDb();
      const version = raw.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number };
      expect(version.v).toBeGreaterThanOrEqual(5);

      const migration = raw.prepare('SELECT * FROM schema_migrations WHERE version = 5').get() as any;
      expect(migration).toBeDefined();
      expect(migration.name).toBe('capabilities_and_skills_v5');
    });

    it('creates agent_capabilities and skill_execution_history with integrity check OK', () => {
      const raw = db.getRawDb();
      const integrity = raw.prepare('PRAGMA integrity_check').all();
      expect(integrity).toEqual([{ integrity_check: 'ok' }]);

      const fk = raw.prepare('PRAGMA foreign_key_check').all();
      expect(fk).toEqual([]);
    });

    it('verifies tasks table schema contains required_capabilities column', () => {
      const raw = db.getRawDb();
      const cols = raw.prepare("PRAGMA table_info('tasks')").all() as Array<{ name: string }>;
      expect(cols.some((c) => c.name === 'required_capabilities')).toBe(true);
    });

    it('verifies migration idempotency across database re-openings', () => {
      const dbPath = path.join(testStorageDir, 'idempotent-test.db');
      const firstDb = new AppDatabase({ dbPath });
      const rawFirst = firstDb.getRawDb();
      const capCountFirst = (rawFirst.prepare('SELECT COUNT(*) as c FROM agent_capabilities').get() as any).c;
      expect(capCountFirst).toBe(20);
      firstDb.close();

      // Second opening
      const secondDb = new AppDatabase({ dbPath });
      const rawSecond = secondDb.getRawDb();
      const capCountSecond = (rawSecond.prepare('SELECT COUNT(*) as c FROM agent_capabilities').get() as any).c;
      expect(capCountSecond).toBe(20);

      const version = rawSecond.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number };
      expect(version.v).toBeGreaterThanOrEqual(5);
      secondDb.close();
    });
  });

  describe('2. Canonical Initial Profiles & Foreign Keys', () => {
    it('seeds 20 canonical capabilities (5 per canonical agent)', () => {
      const stats = repo.getStatistics();
      expect(stats.totalCapabilities).toBe(20);
      expect(stats.byAgent['Atlas Supreme']).toBe(5);
      expect(stats.byAgent['Athena']).toBe(5);
      expect(stats.byAgent['Apollo']).toBe(5);
      expect(stats.byAgent['Goose']).toBe(5);
    });

    it('seeds all initial capabilities as declared with unrated proficiency', () => {
      const allCaps = repo.listCapabilities();
      for (const cap of allCaps) {
        expect(cap.verificationState).toBe('declared');
        expect(cap.evidenceBasedProficiency).toBe('unrated');
        expect(cap.evidenceCount).toBe(0);
      }
    });

    it('strictly enforces foreign key constraints when inserting capability for nonexistent agent', () => {
      expect(() => {
        repo.createCapability({
          agentId: 'NonexistentAgent_XYZ',
          capabilityKey: 'test_cap',
          capabilityName: 'Test Cap',
          category: 'Testing',
        });
      }).toThrow(/not found in AgentRepository/i);
    });
  });

  describe('3. Capability CRUD & Lifecycle', () => {
    it('creates, retrieves, updates, and deletes an agent capability', () => {
      const created = repo.createCapability({
        agentId: 'Athena',
        capabilityKey: 'single_cell_rna_seq',
        capabilityName: 'Single-Cell RNA-Seq',
        category: 'Bioinformatics',
        description: 'Single-cell transcriptomics processing and clustering analysis.',
        declaredProficiency: 'advanced',
      });

      expect(created.capabilityId).toBeDefined();
      expect(created.agentId).toBe('Athena');
      expect(created.capabilityKey).toBe('single_cell_rna_seq');
      expect(created.declaredProficiency).toBe('advanced');
      expect(created.verificationState).toBe('declared');

      // Retrieve by key
      const fetched = repo.getCapabilityByKey('Athena', 'single_cell_rna_seq');
      expect(fetched).not.toBeNull();
      expect(fetched?.capabilityId).toBe(created.capabilityId);

      // Update
      const updated = repo.updateCapability(created.capabilityId, {
        description: 'Updated description for single-cell transcriptomics.',
        declaredProficiency: 'expert',
      });
      expect(updated.description).toBe('Updated description for single-cell transcriptomics.');
      expect(updated.declaredProficiency).toBe('expert');
      expect(updated.version).toBe(2);

      // Delete
      const deleted = repo.deleteCapability(created.capabilityId);
      expect(deleted).toBe(true);
      expect(repo.getCapabilityById(created.capabilityId)).toBeNull();
    });

    it('rejects duplicate capability keys for the same agent', () => {
      expect(() => {
        repo.createCapability({
          agentId: 'Athena',
          capabilityKey: 'academic_research', // Already seeded
          capabilityName: 'Duplicate Academic Research',
          category: 'Research',
        });
      }).toThrow();
    });
  });

  describe('4. Evidence Provenance & Demonstrated vs Declared Capabilities', () => {
    it('transitions verification state from declared to observed upon successful task execution', () => {
      const raw = db.getRawDb();
      const now = new Date().toISOString();
      raw.prepare(`
        INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
        VALUES ('task-bio-001', 'Analyze Gene Expression', 'Run transcriptomics pipeline', 'completed', ?, ?)
      `).run(now, now);
      raw.prepare(`
        INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
        VALUES ('exec-bio-001', 'task-bio-001', 'Athena', 'inst-001', 'completed', ?, ?, 'cli')
      `).run(now, now);

      const cap = repo.getCapabilityByKey('Athena', 'data_analysis')!;
      expect(cap.verificationState).toBe('declared');
      expect(cap.evidenceBasedProficiency).toBe('unrated');

      const evidence = repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-bio-001',
        executionId: 'exec-bio-001',
        outcome: 'success',
        evidenceSource: 'task_execution',
      });

      expect(evidence.historyId).toBeDefined();
      expect(evidence.outcome).toBe('success');

      const updatedCap = repo.getCapabilityById(cap.capabilityId)!;
      expect(updatedCap.verificationState).toBe('observed');
      expect(updatedCap.evidenceBasedProficiency).toBe('beginner');
      expect(updatedCap.evidenceCount).toBe(1);
    });

    it('transitions to verified when supported by approved peer-review evidence', () => {
      const raw = db.getRawDb();
      const now = new Date().toISOString();
      raw.prepare(`
        INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
        VALUES ('task-bio-001', 'Task 1', 'Desc 1', 'completed', ?, ?),
               ('task-bio-002', 'Task 2', 'Desc 2', 'completed', ?, ?)
      `).run(now, now, now, now);
      raw.prepare(`
        INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
        VALUES ('exec-bio-001', 'task-bio-001', 'Athena', 'inst-001', 'completed', ?, ?, 'cli'),
               ('exec-bio-002', 'task-bio-002', 'Athena', 'inst-001', 'completed', ?, ?, 'cli')
      `).run(now, now, now, now);
      raw.prepare(`
        INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
        VALUES ('rev-bio-002', 'task-bio-002', 'Apollo', 'Apollo', 'Athena', 'Athena', 'approved', 'Quality verified', ?)
      `).run(now);

      const cap = repo.getCapabilityByKey('Athena', 'data_analysis')!;

      // 1st execution: observed
      repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-bio-001',
        executionId: 'exec-bio-001',
        outcome: 'success',
        evidenceSource: 'task_execution',
      });

      // 2nd execution with approved peer-review -> verified
      repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-bio-002',
        reviewId: 'rev-bio-002',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      });

      const updatedCap = repo.getCapabilityById(cap.capabilityId)!;
      expect(updatedCap.verificationState).toBe('verified');
      expect(updatedCap.evidenceCount).toBe(2);
    });

    it('transitions to disputed when peer-review is rejected', () => {
      const raw = db.getRawDb();
      const now = new Date().toISOString();
      raw.prepare(`
        INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
        VALUES ('task-sec-001', 'Audit Task', 'Audit desc', 'completed', ?, ?)
      `).run(now, now);
      raw.prepare(`
        INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
        VALUES ('rev-sec-001', 'task-sec-001', 'Athena', 'Athena', 'Apollo', 'Apollo', 'rejected', 'Critical flaws found', ?)
      `).run(now);

      const cap = repo.getCapabilityByKey('Apollo', 'security_auditing')!;

      repo.recordExecutionEvidence({
        agentId: 'Apollo',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-sec-001',
        reviewId: 'rev-sec-001',
        outcome: 'failure',
        reviewResult: 'rejected',
        evidenceSource: 'peer_review',
      });

      const updatedCap = repo.getCapabilityById(cap.capabilityId)!;
      expect(updatedCap.verificationState).toBe('disputed');
    });

    it('retrieves evidence history with accurate provenance and ordering', () => {
      const raw = db.getRawDb();
      const now = new Date().toISOString();
      raw.prepare(`
        INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
        VALUES ('task-bio-h1', 'Task H1', 'Desc H1', 'completed', ?, ?),
               ('task-bio-h2', 'Task H2', 'Desc H2', 'completed', ?, ?)
      `).run(now, now, now, now);
      raw.prepare(`
        INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
        VALUES ('exec-bio-h1', 'task-bio-h1', 'Athena', 'inst-001', 'completed', ?, ?, 'cli'),
               ('exec-bio-h2', 'task-bio-h2', 'Athena', 'inst-001', 'completed', ?, ?, 'cli')
      `).run(now, now, now, now);
      raw.prepare(`
        INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
        VALUES ('rev-bio-h2', 'task-bio-h2', 'Apollo', 'Apollo', 'Athena', 'Athena', 'approved', 'Quality verified', ?)
      `).run(now);

      const cap = repo.getCapabilityByKey('Athena', 'data_analysis')!;

      repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-bio-h1',
        executionId: 'exec-bio-h1',
        outcome: 'success',
        evidenceSource: 'task_execution',
      });

      repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-bio-h2',
        reviewId: 'rev-bio-h2',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      });

      const history = repo.getCapabilityHistory(cap.capabilityId);
      expect(history.length).toBe(2);
      expect(history[0].observedAt).toBeDefined();
      expect(history[0].evidenceSource).toBeDefined();
    });
  });

  describe('5. Deterministic TaskManager Capability Matching', () => {
    let taskManager: TaskManager;

    beforeEach(() => {
      taskManager = new TaskManager({ storageDir: testStorageDir });
    });

    const mockAgents: ADEAgentIdentity[] = [
      {
        schemaVersion: 1,
        instanceId: 'inst-athena',
        agentName: 'Athena',
        runtime: 'antigravity',
        processId: 1001,
        role: 'Research Analyst',
        department: 'Research & Analysis',
        registeredAt: new Date().toISOString(),
        source: 'ade-cli',
      },
      {
        schemaVersion: 1,
        instanceId: 'inst-apollo',
        agentName: 'Apollo',
        runtime: 'antigravity',
        processId: 1002,
        role: 'Security Auditor',
        department: 'Security',
        registeredAt: new Date().toISOString(),
        source: 'ade-cli',
      },
      {
        schemaVersion: 1,
        instanceId: 'inst-goose',
        agentName: 'Goose',
        runtime: 'antigravity',
        processId: 1003,
        role: 'Autonomous Agent',
        department: 'Software Engineering',
        registeredAt: new Date().toISOString(),
        source: 'ade-cli',
      },
    ];

    it('preserves existing scheduling behavior for tasks without capability requirements', () => {
      const task: ADETask = {
        schemaVersion: 1,
        taskId: 'task-legacy-001',
        title: 'Legacy Task',
        description: 'Standard research task without requiredCapabilities',
        status: 'queued',
        priority: 'normal',
        requiredDepartment: 'Research & Analysis',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'user',
        requiresApproval: false,
      };

      const matches = taskManager.findEligibleAgents(task, mockAgents);
      expect(matches.length).toBe(3);
      const athenaMatch = matches.find((m) => m.agent.agentName === 'Athena');
      expect(athenaMatch?.eligible).toBe(true);
      expect(athenaMatch?.score).toBeGreaterThan(100); // Department match bonus
    });

    it('filters and rejects candidates that do not satisfy required capabilities', () => {
      const task: ADETask = {
        schemaVersion: 1,
        taskId: 'task-cap-001',
        title: 'Security Vulnerability Scan',
        description: 'Requires security auditing capability',
        status: 'queued',
        priority: 'high',
        requiredCapabilities: ['security_auditing'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'user',
        requiresApproval: false,
      };

      const capsMap = new Map<string, string[]>();
      capsMap.set('Athena', ['academic_research', 'data_analysis']);
      capsMap.set('Apollo', ['security_auditing', 'threat_modeling']);
      capsMap.set('Goose', ['software_development', 'debugging']);

      const matches = taskManager.findEligibleAgents(task, mockAgents, undefined, capsMap);

      const apolloMatch = matches.find((m) => m.agent.agentName === 'Apollo')!;
      const athenaMatch = matches.find((m) => m.agent.agentName === 'Athena')!;
      const gooseMatch = matches.find((m) => m.agent.agentName === 'Goose')!;

      // Apollo satisfies 'security_auditing'
      expect(apolloMatch.eligible).toBe(true);
      expect(apolloMatch.matchReasons.some((r) => r.includes('Satisfies required capabilities'))).toBe(true);

      // Athena and Goose missing required capability -> rejected
      expect(athenaMatch.eligible).toBe(false);
      expect(athenaMatch.score).toBe(0);
      expect(athenaMatch.matchReasons.some((r) => r.includes('Missing required capability: security_auditing'))).toBe(true);

      expect(gooseMatch.eligible).toBe(false);
      expect(gooseMatch.score).toBe(0);
    });

    it('enforces offline/runtime fail-closed checks regardless of capability match', () => {
      const offlineAgents: ADEAgentIdentity[] = [
        {
          schemaVersion: 1,
          instanceId: 'inst-apollo-offline',
          agentName: 'Apollo',
          runtime: 'antigravity',
          processId: 0, // OFFLINE!
          role: 'Security Auditor',
          department: 'Security',
          registeredAt: new Date().toISOString(),
          source: 'ade-cli',
        },
      ];

      const task: ADETask = {
        schemaVersion: 1,
        taskId: 'task-cap-002',
        title: 'Security Audit',
        description: 'Requires security auditing',
        status: 'queued',
        priority: 'normal',
        requiredCapabilities: ['security_auditing'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'user',
        requiresApproval: false,
      };

      const capsMap = new Map<string, string[]>();
      capsMap.set('Apollo', ['security_auditing']);

      const matches = taskManager.findEligibleAgents(task, offlineAgents, undefined, capsMap);
      const match = matches[0];

      // Must be ineligible because process is offline, even though capability matches!
      expect(match.eligible).toBe(false);
      expect(match.matchReasons.some((r) => r.includes('Agent is currently offline'))).toBe(true);
    });
  });
});
