/**
 * Phase 6B.1.2: Capability Governance, Evidence Integrity & Security Hardening
 *
 * Comprehensive adversarial security test suite verifying all 15 remediation scenarios:
 * ADV-001 through ADV-015 in completely isolated temporary SQLite database fixtures.
 * ZERO records are written to the live production database.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CapabilityRepository } from '../src/capabilityRepository.js';
import { AppDatabase } from '../src/db/database.js';

describe('Phase 6B.1.2: Capability Governance, Evidence Integrity & Security Hardening', () => {
  let db: AppDatabase;
  let repo: CapabilityRepository;
  let testStorageDir: string;

  beforeEach(() => {
    testStorageDir = path.join(
      os.tmpdir(),
      `ade-hardening-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    );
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

  // ==========================================================================
  // ADV-001: Direct State Elevation Prevention
  // ==========================================================================
  it('ADV-001: strips direct client attempts to manipulate verificationState or proficiency via update', () => {
    const cap = repo.getCapabilityByKey('Goose', 'software_development')!;
    expect(cap.verificationState).toBe('declared');
    expect(cap.evidenceBasedProficiency).toBe('unrated');

    // Adversarial PATCH attempt trying to elevate directly to verified / expert
    const maliciousUpdate = repo.updateCapability(cap.capabilityId, {
      capabilityName: 'Renamed Software Development',
      // Cast to any to simulate client attempting to smuggle forbidden fields
      ...({
        verificationState: 'verified',
        evidenceBasedProficiency: 'expert',
        evidenceCount: 999,
      } as any),
    });

    expect(maliciousUpdate.capabilityName).toBe('Renamed Software Development');
    expect(maliciousUpdate.verificationState).toBe('declared');
    expect(maliciousUpdate.evidenceBasedProficiency).toBe('unrated');
    expect(maliciousUpdate.evidenceCount).toBe(0);
  });

  // ==========================================================================
  // ADV-002: Cascading Deletion Prevention (RESTRICT Constraint)
  // ==========================================================================
  it('ADV-002: rejects deletion of capabilities with existing audit history and enforces RESTRICT foreign key', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Athena', 'data_analysis')!;

    // Create valid task and execution
    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-002', 'Gene Expression Test', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-adv-002', 'task-adv-002', 'Athena', 'inst-002', 'completed', ?, ?, 'cli')
    `).run(now, now);

    // Record legitimate execution evidence
    repo.recordExecutionEvidence({
      agentId: 'Athena',
      capabilityKeyOrId: cap.capabilityId,
      taskId: 'task-adv-002',
      executionId: 'exec-adv-002',
      outcome: 'success',
      evidenceSource: 'task_execution',
    });

    const historyBefore = repo.getCapabilityHistory(cap.capabilityId);
    expect(historyBefore.length).toBe(1);

    // 1. Application-level rejection
    expect(() => repo.deleteCapability(cap.capabilityId)).toThrow(
      /Cannot delete capability .* because it contains 1 immutable historical evidence record\(s\)/,
    );

    // 2. Database-level FK RESTRICT enforcement
    expect(() => {
      raw.prepare('DELETE FROM agent_capabilities WHERE capability_id = ?').run(cap.capabilityId);
    }).toThrow(/FOREIGN KEY constraint failed/);

    // Verify evidence and capability remain completely intact
    const capAfter = repo.getCapabilityById(cap.capabilityId);
    expect(capAfter).toBeDefined();
    const historyAfter = repo.getCapabilityHistory(cap.capabilityId);
    expect(historyAfter.length).toBe(1);
    expect(historyAfter[0].historyId).toBe(historyBefore[0].historyId);
  });

  // ==========================================================================
  // ADV-003: Replay / Duplicate Evidence Injection Deduplication
  // ==========================================================================
  it('ADV-003: deduplicates replayed evidence via deterministic idempotency keys without inflating evidence count', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Goose', 'debugging')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-003', 'Bug Remediation', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-adv-003', 'task-adv-003', 'Goose', 'inst-003', 'completed', ?, ?, 'cli')
    `).run(now, now);

    // First ingestion
    const evidence1 = repo.recordExecutionEvidence({
      agentId: 'Goose',
      capabilityKeyOrId: cap.capabilityId,
      taskId: 'task-adv-003',
      executionId: 'exec-adv-003',
      outcome: 'success',
      evidenceSource: 'task_execution',
    });

    // Replay attack: attempt to inject the exact same evidence 4 more times
    const evidence2 = repo.recordExecutionEvidence({
      agentId: 'Goose',
      capabilityKeyOrId: cap.capabilityId,
      taskId: 'task-adv-003',
      executionId: 'exec-adv-003',
      outcome: 'success',
      evidenceSource: 'task_execution',
    });
    const evidence3 = repo.recordExecutionEvidence({
      agentId: 'Goose',
      capabilityKeyOrId: cap.capabilityId,
      taskId: 'task-adv-003',
      executionId: 'exec-adv-003',
      outcome: 'success',
      evidenceSource: 'task_execution',
    });

    // Returned evidence must be identical to the original
    expect(evidence1.historyId).toBe(evidence2.historyId);
    expect(evidence1.historyId).toBe(evidence3.historyId);

    // History and evidence count must remain exactly 1
    const history = repo.getCapabilityHistory(cap.capabilityId);
    expect(history.length).toBe(1);

    const updatedCap = repo.getCapabilityById(cap.capabilityId)!;
    expect(updatedCap.evidenceCount).toBe(1);
    expect(updatedCap.verificationState).toBe('observed');
  });

  // ==========================================================================
  // ADV-004: Fabricated Execution Evidence
  // ==========================================================================
  it('ADV-004: rejects task execution evidence referencing nonexistent execution or task records', () => {
    const cap = repo.getCapabilityByKey('Goose', 'debugging')!;

    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-ghost-001',
        executionId: 'exec-ghost-001',
        outcome: 'success',
        evidenceSource: 'task_execution',
      }),
    ).toThrow(/Execution "exec-ghost-001" not found in executions table/);
  });

  // ==========================================================================
  // ADV-005: Mismatched Task/Execution Relation
  // ==========================================================================
  it('ADV-005: rejects execution evidence where executionId belongs to a different taskId', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Goose', 'debugging')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-real-001', 'Task 1', 'Desc', 'completed', ?, ?),
             ('task-real-002', 'Task 2', 'Desc', 'completed', ?, ?)
    `).run(now, now, now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-for-task1', 'task-real-001', 'Goose', 'inst-005', 'completed', ?, ?, 'cli')
    `).run(now, now);

    // Attempt to claim exec-for-task1 under task-real-002
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-real-002',
        executionId: 'exec-for-task1',
        outcome: 'success',
        evidenceSource: 'task_execution',
      }),
    ).toThrow(/belongs to task "task-real-001", not "task-real-002"/);
  });

  // ==========================================================================
  // ADV-006: Agent Identity Impersonation in Execution Evidence
  // ==========================================================================
  it('ADV-006: rejects execution evidence performed by another agent', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const gooseCap = repo.getCapabilityByKey('Goose', 'debugging')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-006', 'Athena Execution', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-athena-006', 'task-adv-006', 'Athena', 'inst-006', 'completed', ?, ?, 'cli')
    `).run(now, now);

    // Goose attempting to claim Athena's completed execution
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        taskId: 'task-adv-006',
        executionId: 'exec-athena-006',
        outcome: 'success',
        evidenceSource: 'task_execution',
      }),
    ).toThrow(/was performed by agent "Athena", not "Goose"/);
  });

  // ==========================================================================
  // ADV-007: Incomplete Execution Evidence
  // ==========================================================================
  it('ADV-007: rejects execution evidence for executions that did not reach completed status', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Goose', 'debugging')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-007', 'Incomplete Task', 'Desc', 'failed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-failed-007', 'task-adv-007', 'Goose', 'inst-007', 'failed', ?, ?, 'cli')
    `).run(now, now);

    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-adv-007',
        executionId: 'exec-failed-007',
        outcome: 'success',
        evidenceSource: 'task_execution',
      }),
    ).toThrow(/status is "failed", must be "completed"/);
  });

  // ==========================================================================
  // ADV-008: Fabricated Peer-Review Evidence
  // ==========================================================================
  it('ADV-008: rejects peer-review evidence referencing nonexistent reviews', () => {
    const cap = repo.getCapabilityByKey('Athena', 'data_analysis')!;

    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Athena',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-ghost-rev',
        reviewId: 'rev-ghost-001',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      }),
    ).toThrow(/No review found for task/);
  });

  // ==========================================================================
  // ADV-009: Agent Impersonation in Peer-Review Evidence
  // ==========================================================================
  it('ADV-009: rejects peer-review evidence evaluating work authored by another agent', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const gooseCap = repo.getCapabilityByKey('Goose', 'refactoring')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-009', 'Athena Work', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
      VALUES ('rev-athena-009', 'task-adv-009', 'Apollo', 'Apollo', 'Athena', 'Athena', 'approved', 'Great work', ?)
    `).run(now);

    // Goose attempting to claim credit for a review of Athena's work
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        taskId: 'task-adv-009',
        reviewId: 'rev-athena-009',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      }),
    ).toThrow(/evaluates work authored by "Athena", not "Goose"/);
  });

  // ==========================================================================
  // ADV-010: Self-Review Sybil Attack / Self-Promotion
  // ==========================================================================
  it('ADV-010: rejects self-reviews where reviewer equals author to prevent self-promotion', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const gooseCap = repo.getCapabilityByKey('Goose', 'software_development')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-010', 'Self Review Attempt', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    // Malicious self-review: reviewer_agent_id === author_agent_id
    raw.prepare(`
      INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
      VALUES ('rev-self-010', 'task-adv-010', 'Goose', 'Goose', 'Goose', 'Goose', 'approved', 'Self approved', ?)
    `).run(now);

    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        taskId: 'task-adv-010',
        reviewId: 'rev-self-010',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      }),
    ).toThrow(/Self-review detected \(reviewer "Goose" equals author "Goose"\)/);
  });

  // ==========================================================================
  // ADV-011: Verdict Tampering in Peer-Review Evidence
  // ==========================================================================
  it('ADV-011: rejects peer-review evidence claiming approval when review verdict was rejected', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const gooseCap = repo.getCapabilityByKey('Goose', 'software_development')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-011', 'Rejected Work', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO reviews (review_id, task_id, reviewer_agent_id, reviewer_agent_name, author_agent_id, author_agent_name, verdict, summary, created_at)
      VALUES ('rev-rej-011', 'task-adv-011', 'Apollo', 'Apollo', 'Goose', 'Goose', 'rejected', 'Critical flaws found', ?)
    `).run(now);

    // Attempting to claim approved when verdict was rejected
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        taskId: 'task-adv-011',
        reviewId: 'rev-rej-011',
        outcome: 'success',
        reviewResult: 'approved',
        evidenceSource: 'peer_review',
      }),
    ).toThrow(/Specified reviewResult "approved" does not match recorded review verdict "rejected"/);
  });

  // ==========================================================================
  // ADV-012: Unauthenticated/Agent-Forged Operator Attestation
  // ==========================================================================
  it('ADV-012: rejects operator attestation missing operator identity or self-attested by the agent', () => {
    const gooseCap = repo.getCapabilityByKey('Goose', 'software_development')!;

    // Missing operator identity
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        outcome: 'success',
        evidenceSource: 'operator_attestation',
        createdBy: '',
      }),
    ).toThrow(/requires an explicit operator identity in createdBy/);

    // Self-attestation attempt
    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Goose',
        capabilityKeyOrId: gooseCap.capabilityId,
        outcome: 'success',
        evidenceSource: 'operator_attestation',
        createdBy: 'Goose',
      }),
    ).toThrow(/cannot self-attest/);

    // Legitimate operator attestation succeeds
    const validAttestation = repo.recordExecutionEvidence({
      agentId: 'Goose',
      capabilityKeyOrId: gooseCap.capabilityId,
      outcome: 'success',
      evidenceSource: 'operator_attestation',
      createdBy: 'operator-alice',
    });
    expect(validAttestation.createdBy).toBe('operator-alice');
  });

  // ==========================================================================
  // ADV-013: Evidence Submission on Archived Capability
  // ==========================================================================
  it('ADV-013: rejects evidence ingestion on archived capabilities', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Apollo', 'risk_analysis')!;
    repo.archiveCapability(cap.capabilityId, { reason: 'Deprecated methodology' });

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-013', 'Risk Analysis Test', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-adv-013', 'task-adv-013', 'Apollo', 'inst-013', 'completed', ?, ?, 'cli')
    `).run(now, now);

    expect(() =>
      repo.recordExecutionEvidence({
        agentId: 'Apollo',
        capabilityKeyOrId: cap.capabilityId,
        taskId: 'task-adv-013',
        executionId: 'exec-adv-013',
        outcome: 'success',
        evidenceSource: 'task_execution',
      }),
    ).toThrow(/Cannot record evidence for archived capability/);
  });

  // ==========================================================================
  // ADV-014: Soft Archival and Non-Destructive Lifecycle Transitions
  // ==========================================================================
  it('ADV-014: provides non-destructive capability archiving, preserving audit history with unarchive capability', () => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const cap = repo.getCapabilityByKey('Atlas Supreme', 'mission_planning')!;

    raw.prepare(`
      INSERT INTO tasks (task_id, title, description, status, created_at, updated_at)
      VALUES ('task-adv-014', 'Planning Mission', 'Desc', 'completed', ?, ?)
    `).run(now, now);
    raw.prepare(`
      INSERT INTO executions (execution_id, task_id, agent_id, instance_id, status, started_at, completed_at, runtime)
      VALUES ('exec-adv-014', 'task-adv-014', 'Atlas Supreme', 'inst-014', 'completed', ?, ?, 'cli')
    `).run(now, now);

    repo.recordExecutionEvidence({
      agentId: 'Atlas Supreme',
      capabilityKeyOrId: cap.capabilityId,
      taskId: 'task-adv-014',
      executionId: 'exec-adv-014',
      outcome: 'success',
      evidenceSource: 'task_execution',
    });

    // Archive capability
    const archived = repo.archiveCapability(cap.capabilityId, {
      reason: 'Replaced by autonomous DAG planner',
      operatorIdentity: 'lead-architect',
    });

    expect(archived.lifecycleState).toBe('archived');
    expect(archived.archivedAt).toBeDefined();
    expect(archived.archiveReason).toBe('Replaced by autonomous DAG planner');

    // Audit history must still be fully queryable
    const history = repo.getCapabilityHistory(cap.capabilityId);
    expect(history.length).toBe(1);

    // Statistics must reflect active vs archived count
    const stats = repo.getStatistics();
    expect(stats.archivedCount).toBe(1);
    expect(stats.activeCount).toBe(19);

    // Unarchive capability
    const restored = repo.unarchiveCapability(cap.capabilityId);
    expect(restored.lifecycleState).toBe('active');
    expect(restored.archivedAt).toBeUndefined();
    expect(restored.archiveReason).toBeUndefined();
  });

  // ==========================================================================
  // ADV-015: Idempotent Schema v6 Migration & Integrity
  // ==========================================================================
  it('ADV-015: executes Schema v6 migration idempotently, enforcing RESTRICT constraint and passing integrity checks', () => {
    const diskDbPath = path.join(testStorageDir, 'migration-v6-test.db');

    // 1. Initialize database (applies migrations v1 through v6)
    const firstDb = new AppDatabase({ dbPath: diskDbPath });
    const rawFirst = firstDb.getRawDb();

    // Verify all 7 migrations applied in exact sequence
    const versions = rawFirst
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string }>;
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(versions[5].name).toBe('capability_evidence_governance_v6');

    // Verify columns on agent_capabilities
    const capCols = rawFirst.prepare("PRAGMA table_info('agent_capabilities')").all() as Array<{ name: string }>;
    expect(capCols.some((c) => c.name === 'lifecycle_state')).toBe(true);
    expect(capCols.some((c) => c.name === 'archived_at')).toBe(true);
    expect(capCols.some((c) => c.name === 'archive_reason')).toBe(true);

    // Verify columns on skill_execution_history
    const histCols = rawFirst.prepare("PRAGMA table_info('skill_execution_history')").all() as Array<{ name: string }>;
    expect(histCols.some((c) => c.name === 'idempotency_key')).toBe(true);
    expect(histCols.some((c) => c.name === 'review_id')).toBe(true);
    expect(histCols.some((c) => c.name === 'created_by')).toBe(true);

    // SQLite integrity and foreign key check
    const integrityFirst = firstDb.checkIntegrity();
    expect(integrityFirst.ok).toBe(true);
    const fkFirst = rawFirst.prepare('PRAGMA foreign_key_check').all();
    expect(fkFirst).toEqual([]);

    firstDb.close();

    // 2. Re-open existing database — verify complete idempotency
    const secondDb = new AppDatabase({ dbPath: diskDbPath });
    const rawSecond = secondDb.getRawDb();

    const versionsSecond = rawSecond
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    expect(versionsSecond.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const integritySecond = secondDb.checkIntegrity();
    expect(integritySecond.ok).toBe(true);

    secondDb.close();
  });
});
