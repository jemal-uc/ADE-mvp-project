/**
 * ADE Headquarters Capability & Skill Registry Repository (Phase 6B.1.2)
 *
 * Implements persistent data access, CRUD operations, evidence provenance logging,
 * relational cross-validation, idempotency deduplication, and auditable proficiency
 * calculation for multi-agent capabilities.
 */

import type { DatabaseSync } from 'node:sqlite';

import type {
  AgentCapability,
  ArchiveCapabilityDto,
  CapabilityStats,
  CreateCapabilityDto,
  EvidenceSource,
  ExecutionOutcome,
  LifecycleState,
  ProficiencyLevel,
  ReviewOutcome,
  SkillExecutionEvidence,
  UpdateCapabilityDto,
  VerificationState,
} from '../../shared/capability.js';
import type { AppDatabase } from './db/database.js';

export interface RecordEvidenceParams {
  agentId: string;
  capabilityKeyOrId: string;
  taskId?: string;
  executionId?: string;
  reviewId?: string;
  outcome: ExecutionOutcome;
  reviewResult?: ReviewOutcome;
  evidenceSource: EvidenceSource;
  idempotencyKey?: string;
  createdBy?: string;
}

export class CapabilityRepository {
  constructor(private db: AppDatabase) {}

  private get raw(): DatabaseSync {
    return this.db.getRawDb();
  }

  /**
   * Maps a database row to an AgentCapability domain object.
   */
  private mapCapabilityRow(row: any): AgentCapability {
    let metadata: Record<string, unknown> | undefined;
    if (row.metadata_json) {
      try {
        metadata = JSON.parse(row.metadata_json);
      } catch {
        metadata = {};
      }
    }

    return {
      capabilityId: row.capability_id,
      agentId: row.agent_id,
      capabilityKey: row.capability_key,
      capabilityName: row.capability_name,
      category: row.category,
      description: row.description || '',
      declaredProficiency: (row.declared_proficiency || 'intermediate') as ProficiencyLevel,
      evidenceBasedProficiency: (row.evidence_based_proficiency || 'unrated') as ProficiencyLevel,
      verificationState: (row.verification_state || 'declared') as VerificationState,
      lifecycleState: (row.lifecycle_state || 'active') as LifecycleState,
      archivedAt: row.archived_at || undefined,
      archiveReason: row.archive_reason || undefined,
      evidenceCount: Number(row.evidence_count || 0),
      version: Number(row.version || 1),
      metadata,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Maps a database row to a SkillExecutionEvidence object.
   */
  private mapEvidenceRow(row: any): SkillExecutionEvidence {
    return {
      historyId: row.history_id,
      agentId: row.agent_id,
      capabilityId: row.capability_id,
      taskId: row.task_id || undefined,
      executionId: row.execution_id || undefined,
      reviewId: row.review_id || undefined,
      outcome: row.outcome as ExecutionOutcome,
      reviewResult: (row.review_result as ReviewOutcome) || undefined,
      evidenceSource: row.evidence_source as EvidenceSource,
      idempotencyKey: row.idempotency_key || undefined,
      createdBy: row.created_by || undefined,
      observedAt: row.observed_at,
      createdAt: row.observed_at,
    };
  }

  /**
   * Lists all capabilities across all agents, with optional filtering.
   */
  public listCapabilities(filter?: {
    agentId?: string;
    category?: string;
    lifecycleState?: LifecycleState;
  }): AgentCapability[] {
    let sql = 'SELECT * FROM agent_capabilities WHERE 1=1';
    const params: string[] = [];

    if (filter?.agentId) {
      sql += ' AND agent_id = ?';
      params.push(filter.agentId);
    }
    if (filter?.category) {
      sql += ' AND category = ?';
      params.push(filter.category);
    }
    if (filter?.lifecycleState) {
      sql += ' AND lifecycle_state = ?';
      params.push(filter.lifecycleState);
    }

    sql += ' ORDER BY agent_id ASC, category ASC, capability_name ASC';
    const rows = this.raw.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapCapabilityRow(r));
  }

  /**
   * Retrieves all capabilities assigned to a specific agent.
   */
  public getAgentCapabilities(agentId: string, lifecycleState?: LifecycleState): AgentCapability[] {
    let sql = 'SELECT * FROM agent_capabilities WHERE agent_id = ?';
    const params: string[] = [agentId];

    if (lifecycleState) {
      sql += ' AND lifecycle_state = ?';
      params.push(lifecycleState);
    }

    sql += ' ORDER BY category ASC, capability_name ASC';
    const rows = this.raw.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapCapabilityRow(r));
  }

  /**
   * Retrieves a single capability by capabilityId.
   */
  public getCapabilityById(capabilityId: string): AgentCapability | null {
    const stmt = this.raw.prepare('SELECT * FROM agent_capabilities WHERE capability_id = ?');
    const row = stmt.get(capabilityId) as any;
    if (!row) return null;
    return this.mapCapabilityRow(row);
  }

  /**
   * Retrieves a capability by agentId and capabilityKey.
   */
  public getCapabilityByKey(agentId: string, capabilityKey: string): AgentCapability | null {
    const stmt = this.raw.prepare(
      'SELECT * FROM agent_capabilities WHERE agent_id = ? AND capability_key = ?',
    );
    const row = stmt.get(agentId, capabilityKey) as any;
    if (!row) return null;
    return this.mapCapabilityRow(row);
  }

  /**
   * Creates a new capability for an agent.
   */
  public createCapability(dto: CreateCapabilityDto): AgentCapability {
    const agentId = String(dto.agentId).trim();
    const capabilityKey = String(dto.capabilityKey).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const capabilityName = String(dto.capabilityName).trim();
    const category = String(dto.category).trim();

    if (!agentId) throw new Error('agentId is required');
    if (!capabilityKey) throw new Error('capabilityKey is required');
    if (!capabilityName) throw new Error('capabilityName is required');
    if (!category) throw new Error('category is required');

    // Verify agent exists
    const agentCheck = this.raw.prepare('SELECT agent_id FROM agents WHERE agent_id = ?').get(agentId);
    if (!agentCheck) {
      throw new Error(`Agent "${agentId}" not found in AgentRepository`);
    }

    const capabilityId = `cap-${agentId.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${capabilityKey.replace(/_/g, '-')}-${Date.now().toString(36).slice(-4)}`;
    const now = new Date().toISOString();
    const declaredProficiency = dto.declaredProficiency || 'intermediate';
    const metadataJson = dto.metadata ? JSON.stringify(dto.metadata) : '{}';

    const stmt = this.raw.prepare(`
      INSERT INTO agent_capabilities (
        capability_id, agent_id, capability_key, capability_name, category, description,
        declared_proficiency, evidence_based_proficiency, verification_state, lifecycle_state,
        evidence_count, version, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unrated', 'declared', 'active', 0, 1, ?, ?, ?)
    `);

    stmt.run(
      capabilityId,
      agentId,
      capabilityKey,
      capabilityName,
      category,
      dto.description || '',
      declaredProficiency,
      metadataJson,
      now,
      now,
    );

    const created = this.getCapabilityById(capabilityId);
    if (!created) throw new Error('Failed to retrieve newly created capability');
    return created;
  }

  /**
   * Updates an existing capability.
   * Direct mutation of verification_state or evidence_based_proficiency is explicitly prevented (VULN-001).
   */
  public updateCapability(capabilityId: string, dto: UpdateCapabilityDto): AgentCapability {
    const existing = this.getCapabilityById(capabilityId);
    if (!existing) {
      throw new Error(`Capability "${capabilityId}" not found`);
    }

    const newName = dto.capabilityName !== undefined ? String(dto.capabilityName).trim() : existing.capabilityName;
    const newCategory = dto.category !== undefined ? String(dto.category).trim() : existing.category;
    const newDescription = dto.description !== undefined ? String(dto.description).trim() : existing.description;
    const newDeclared = dto.declaredProficiency !== undefined ? dto.declaredProficiency : existing.declaredProficiency;
    const newLifecycle = dto.lifecycleState !== undefined ? dto.lifecycleState : existing.lifecycleState;
    const newMetadata = dto.metadata !== undefined ? JSON.stringify(dto.metadata) : JSON.stringify(existing.metadata || {});
    const now = new Date().toISOString();
    const newVersion = existing.version + 1;

    let archivedAt = existing.archivedAt || null;
    let archiveReason = existing.archiveReason || null;
    if (newLifecycle === 'archived' && existing.lifecycleState !== 'archived') {
      archivedAt = now;
      archiveReason = 'Archived via capability update';
    } else if (newLifecycle === 'active' && existing.lifecycleState === 'archived') {
      archivedAt = null;
      archiveReason = null;
    }

    const stmt = this.raw.prepare(`
      UPDATE agent_capabilities
      SET capability_name = ?, category = ?, description = ?, declared_proficiency = ?,
          lifecycle_state = ?, archived_at = ?, archive_reason = ?, metadata_json = ?, version = ?, updated_at = ?
      WHERE capability_id = ?
    `);

    stmt.run(
      newName,
      newCategory,
      newDescription,
      newDeclared,
      newLifecycle,
      archivedAt,
      archiveReason,
      newMetadata,
      newVersion,
      now,
      capabilityId,
    );

    const updated = this.getCapabilityById(capabilityId);
    if (!updated) throw new Error('Failed to retrieve updated capability');
    return updated;
  }

  /**
   * Safely archives a capability without deleting immutable audit history (VULN-002).
   */
  public archiveCapability(capabilityId: string, dto?: ArchiveCapabilityDto): AgentCapability {
    const existing = this.getCapabilityById(capabilityId);
    if (!existing) {
      throw new Error(`Capability "${capabilityId}" not found`);
    }

    const now = new Date().toISOString();
    const reason = dto?.reason?.trim() || 'Archived by operator';

    const stmt = this.raw.prepare(`
      UPDATE agent_capabilities
      SET lifecycle_state = 'archived', archived_at = ?, archive_reason = ?, version = version + 1, updated_at = ?
      WHERE capability_id = ?
    `);

    stmt.run(now, reason, now, capabilityId);

    const updated = this.getCapabilityById(capabilityId);
    if (!updated) throw new Error('Failed to retrieve archived capability');
    return updated;
  }

  /**
   * Unarchives a previously archived capability.
   */
  public unarchiveCapability(capabilityId: string): AgentCapability {
    const existing = this.getCapabilityById(capabilityId);
    if (!existing) {
      throw new Error(`Capability "${capabilityId}" not found`);
    }

    const now = new Date().toISOString();
    const stmt = this.raw.prepare(`
      UPDATE agent_capabilities
      SET lifecycle_state = 'active', archived_at = NULL, archive_reason = NULL, version = version + 1, updated_at = ?
      WHERE capability_id = ?
    `);

    stmt.run(now, capabilityId);

    const updated = this.getCapabilityById(capabilityId);
    if (!updated) throw new Error('Failed to retrieve unarchived capability');
    return updated;
  }

  /**
   * Deletes a capability safely.
   * If any historical evidence exists, deletion is rejected to preserve immutable audit trails (VULN-002).
   */
  public deleteCapability(capabilityId: string): boolean {
    const countRow = this.raw
      .prepare('SELECT COUNT(*) as c FROM skill_execution_history WHERE capability_id = ?')
      .get(capabilityId) as any;
    const evidenceCount = Number(countRow?.c || 0);

    if (evidenceCount > 0) {
      throw new Error(
        `Cannot delete capability "${capabilityId}" because it contains ${evidenceCount} immutable historical evidence record(s). Archive it instead.`,
      );
    }

    const stmt = this.raw.prepare('DELETE FROM agent_capabilities WHERE capability_id = ?');
    const result = stmt.run(capabilityId);
    return Number(result.changes) > 0;
  }

  /**
   * Records execution or peer-review evidence for an agent capability.
   * Enforces server-side cross-validation (VULN-004, VULN-005), prevents self-review (VULN-005),
   * and guarantees idempotent deduplication (VULN-003).
   */
  public recordExecutionEvidence(params: RecordEvidenceParams): SkillExecutionEvidence {
    return this.db.transaction(() => {
      // Find capability by ID or Key
      let capability = this.getCapabilityById(params.capabilityKeyOrId);
      if (!capability) {
        capability = this.getCapabilityByKey(params.agentId, params.capabilityKeyOrId);
      }
      if (!capability) {
        throw new Error(
          `Capability "${params.capabilityKeyOrId}" for agent "${params.agentId}" not found`,
        );
      }

      if (capability.lifecycleState === 'archived') {
        throw new Error(
          `Cannot record evidence for archived capability "${capability.capabilityId}"`,
        );
      }

      // 1. Relational Cross-Validation by Evidence Source
      if (params.evidenceSource === 'task_execution') {
        if (!params.executionId) {
          throw new Error('Task execution evidence requires a valid executionId');
        }
        if (!params.taskId) {
          throw new Error('Task execution evidence requires a valid taskId');
        }

        const exec = this.raw
          .prepare('SELECT * FROM executions WHERE execution_id = ?')
          .get(params.executionId) as any;

        if (!exec) {
          throw new Error(
            `Invalid execution evidence: Execution "${params.executionId}" not found in executions table`,
          );
        }
        if (exec.task_id !== params.taskId) {
          throw new Error(
            `Invalid execution evidence: Execution "${params.executionId}" belongs to task "${exec.task_id}", not "${params.taskId}"`,
          );
        }
        if (exec.agent_id !== params.agentId) {
          throw new Error(
            `Invalid execution evidence: Execution "${params.executionId}" was performed by agent "${exec.agent_id}", not "${params.agentId}"`,
          );
        }
        if (exec.status !== 'completed') {
          throw new Error(
            `Invalid execution evidence: Execution "${params.executionId}" status is "${exec.status}", must be "completed" to record evidence`,
          );
        }
      } else if (params.evidenceSource === 'peer_review') {
        if (!params.taskId && !params.reviewId) {
          throw new Error('Peer review evidence requires a valid taskId or reviewId');
        }

        let rev: any;
        if (params.reviewId) {
          rev = this.raw.prepare('SELECT * FROM reviews WHERE review_id = ?').get(params.reviewId) as any;
        } else if (params.taskId) {
          rev = this.raw
            .prepare('SELECT * FROM reviews WHERE task_id = ? ORDER BY created_at DESC LIMIT 1')
            .get(params.taskId) as any;
        }

        if (!rev) {
          throw new Error(
            `Invalid peer-review evidence: No review found for task "${params.taskId}" or review "${params.reviewId}"`,
          );
        }

        // Validate author agent
        if (rev.author_agent_id !== params.agentId) {
          throw new Error(
            `Invalid peer-review evidence: Review "${rev.review_id}" evaluates work authored by "${rev.author_agent_id}", not "${params.agentId}"`,
          );
        }

        // Prevent self-review (VULN-005)
        if (rev.reviewer_agent_id === rev.author_agent_id) {
          throw new Error(
            `Invalid peer-review evidence: Self-review detected (reviewer "${rev.reviewer_agent_id}" equals author "${rev.author_agent_id}"). Self-reviews cannot serve as peer evidence`,
          );
        }

        // Validate verdict alignment
        if (params.reviewResult && rev.verdict !== params.reviewResult) {
          throw new Error(
            `Invalid peer-review evidence: Specified reviewResult "${params.reviewResult}" does not match recorded review verdict "${rev.verdict}"`,
          );
        }

        params.reviewId = rev.review_id;
        if (!params.reviewResult) {
          params.reviewResult = rev.verdict as ReviewOutcome;
        }
      } else if (params.evidenceSource === 'operator_attestation') {
        if (!params.createdBy || params.createdBy.trim() === '' || params.createdBy === params.agentId) {
          throw new Error(
            'Operator attestation requires an explicit operator identity in createdBy (cannot self-attest)',
          );
        }
      }

      // 2. Deterministic Idempotency Key (VULN-003)
      const idempotencyKey =
        params.idempotencyKey ||
        `${capability.capabilityId}:${params.taskId || 'none'}:${params.executionId || params.reviewId || 'none'}:${params.evidenceSource}`;

      const existingEvidence = this.raw
        .prepare('SELECT * FROM skill_execution_history WHERE idempotency_key = ?')
        .get(idempotencyKey) as any;

      if (existingEvidence) {
        // Idempotent return without duplicate record insertion or count inflation
        return this.mapEvidenceRow(existingEvidence);
      }

      const historyId = `skh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();
      const createdBy =
        params.createdBy ||
        (params.evidenceSource === 'task_execution'
          ? 'task_dispatcher'
          : params.evidenceSource === 'peer_review'
            ? 'collaboration_manager'
            : 'system');

      const insertStmt = this.raw.prepare(`
        INSERT INTO skill_execution_history (
          history_id, agent_id, capability_id, task_id, execution_id, review_id,
          outcome, review_result, evidence_source, idempotency_key, created_by, observed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insertStmt.run(
        historyId,
        params.agentId,
        capability.capabilityId,
        params.taskId || null,
        params.executionId || null,
        params.reviewId || null,
        params.outcome,
        params.reviewResult || null,
        params.evidenceSource,
        idempotencyKey,
        createdBy,
        now,
      );

      // Recompute evidence count and proficiency for this capability
      this.recalculateProficiency(capability.capabilityId);

      const created = this.getEvidenceById(historyId);
      if (!created) throw new Error('Failed to retrieve recorded evidence');
      return created;
    });
  }

  /**
   * Retrieves single evidence record by historyId.
   */
  public getEvidenceById(historyId: string): SkillExecutionEvidence | null {
    const stmt = this.raw.prepare('SELECT * FROM skill_execution_history WHERE history_id = ?');
    const row = stmt.get(historyId) as any;
    if (!row) return null;
    return this.mapEvidenceRow(row);
  }

  /**
   * Retrieves execution and review history for a given capability.
   */
  public getCapabilityHistory(capabilityId: string, limit = 50): SkillExecutionEvidence[] {
    const stmt = this.raw.prepare(`
      SELECT * FROM skill_execution_history
      WHERE capability_id = ?
      ORDER BY observed_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(capabilityId, limit) as any[];
    return rows.map((r) => this.mapEvidenceRow(r));
  }

  /**
   * Calculates evidence-based proficiency and verification state based on empirical evidence.
   */
  public recalculateProficiency(capabilityId: string): {
    evidenceCount: number;
    evidenceBasedProficiency: ProficiencyLevel;
    verificationState: VerificationState;
  } {
    const history = this.getCapabilityHistory(capabilityId, 200);

    const successfulExecutions = history.filter((h) => h.outcome === 'success');
    const approvedReviews = history.filter((h) => h.reviewResult === 'approved');
    const rejectedReviews = history.filter((h) => h.reviewResult === 'rejected');
    const failedExecutions = history.filter((h) => h.outcome === 'failure');

    const evidenceCount = successfulExecutions.length;

    // Determine verification state
    let verificationState: VerificationState = 'declared';
    if (rejectedReviews.length > approvedReviews.length && rejectedReviews.length > 0) {
      verificationState = 'disputed';
    } else if (approvedReviews.length >= 1 && evidenceCount >= 2) {
      verificationState = 'verified';
    } else if (evidenceCount >= 1) {
      verificationState = 'observed';
    }

    // Determine evidence-based proficiency
    let evidenceBasedProficiency: ProficiencyLevel = 'unrated';
    if (evidenceCount === 0) {
      evidenceBasedProficiency = 'unrated';
    } else if (evidenceCount <= 2) {
      evidenceBasedProficiency = 'beginner';
    } else if (evidenceCount <= 5) {
      evidenceBasedProficiency = 'intermediate';
    } else if (evidenceCount <= 10 && approvedReviews.length >= 2) {
      evidenceBasedProficiency = 'advanced';
    } else if (evidenceCount > 10 && approvedReviews.length >= 5 && failedExecutions.length === 0) {
      evidenceBasedProficiency = 'expert';
    } else if (evidenceCount > 5) {
      evidenceBasedProficiency = 'intermediate';
    }

    const now = new Date().toISOString();
    const updateStmt = this.raw.prepare(`
      UPDATE agent_capabilities
      SET evidence_count = ?, evidence_based_proficiency = ?, verification_state = ?, updated_at = ?
      WHERE capability_id = ?
    `);
    updateStmt.run(evidenceCount, evidenceBasedProficiency, verificationState, now, capabilityId);

    return {
      evidenceCount,
      evidenceBasedProficiency,
      verificationState,
    };
  }

  /**
   * Retrieves overall statistics across the capability registry.
   */
  public getStatistics(): CapabilityStats {
    const totalCaps = (
      this.raw.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get() as any
    ).c;
    const totalHistory = (
      this.raw.prepare('SELECT COUNT(*) as c FROM skill_execution_history;').get() as any
    ).c;

    const lifecycleRows = this.raw
      .prepare('SELECT lifecycle_state, COUNT(*) as c FROM agent_capabilities GROUP BY lifecycle_state;')
      .all() as Array<{ lifecycle_state: string; c: number }>;
    const lifecycles: Record<string, number> = {};
    for (const r of lifecycleRows) {
      lifecycles[r.lifecycle_state] = Number(r.c);
    }

    const stateRows = this.raw
      .prepare('SELECT verification_state, COUNT(*) as c FROM agent_capabilities GROUP BY verification_state;')
      .all() as Array<{ verification_state: string; c: number }>;
    const states: Record<string, number> = {};
    for (const r of stateRows) {
      states[r.verification_state] = Number(r.c);
    }

    const catRows = this.raw
      .prepare('SELECT category, COUNT(*) as c FROM agent_capabilities GROUP BY category;')
      .all() as Array<{ category: string; c: number }>;
    const byCategory: Record<string, number> = {};
    for (const r of catRows) {
      byCategory[r.category] = Number(r.c);
    }

    const agentRows = this.raw
      .prepare('SELECT agent_id, COUNT(*) as c FROM agent_capabilities GROUP BY agent_id;')
      .all() as Array<{ agent_id: string; c: number }>;
    const byAgent: Record<string, number> = {};
    for (const r of agentRows) {
      byAgent[r.agent_id] = Number(r.c);
    }

    return {
      totalCapabilities: Number(totalCaps),
      activeCount: lifecycles.active || 0,
      archivedCount: lifecycles.archived || 0,
      declaredCount: states.declared || 0,
      observedCount: states.observed || 0,
      verifiedCount: states.verified || 0,
      disputedCount: states.disputed || 0,
      byCategory,
      byAgent,
      totalEvidenceRecords: Number(totalHistory),
    };
  }
}
