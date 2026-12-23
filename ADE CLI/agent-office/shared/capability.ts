/**
 * ADE Headquarters Capability & Skill Registry Contract (Phase 6B.1.2)
 *
 * Defines shared interfaces, proficiency levels, verification states,
 * lifecycle management, and evidence provenance models for multi-agent capabilities.
 */

export type ProficiencyLevel =
  | 'unrated'
  | 'beginner'
  | 'intermediate'
  | 'advanced'
  | 'expert';

export type VerificationState =
  | 'declared'
  | 'observed'
  | 'verified'
  | 'disputed';

export type LifecycleState =
  | 'active'
  | 'archived'
  | 'deprecated';

export type EvidenceSource =
  | 'task_execution'
  | 'peer_review'
  | 'operator_attestation';

export type ExecutionOutcome =
  | 'success'
  | 'failure'
  | 'partial';

export type ReviewOutcome =
  | 'approved'
  | 'changes_requested'
  | 'rejected'
  | 'none';

export interface AgentCapability {
  capabilityId: string;
  agentId: string;
  capabilityKey: string;
  capabilityName: string;
  category: string;
  description: string;
  declaredProficiency: ProficiencyLevel;
  evidenceBasedProficiency: ProficiencyLevel;
  verificationState: VerificationState;
  lifecycleState: LifecycleState;
  archivedAt?: string;
  archiveReason?: string;
  evidenceCount: number;
  version: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SkillExecutionEvidence {
  historyId: string;
  agentId: string;
  capabilityId: string;
  taskId?: string;
  executionId?: string;
  reviewId?: string;
  outcome: ExecutionOutcome;
  reviewResult?: ReviewOutcome;
  evidenceSource: EvidenceSource;
  idempotencyKey?: string;
  createdBy?: string;
  observedAt: string;
  createdAt?: string;
}

export interface CreateCapabilityDto {
  agentId: string;
  capabilityKey: string;
  capabilityName: string;
  category: string;
  description?: string;
  declaredProficiency?: ProficiencyLevel;
  metadata?: Record<string, unknown>;
}

export interface UpdateCapabilityDto {
  capabilityName?: string;
  category?: string;
  description?: string;
  declaredProficiency?: ProficiencyLevel;
  lifecycleState?: LifecycleState;
  metadata?: Record<string, unknown>;
}

export interface ArchiveCapabilityDto {
  reason?: string;
  operatorIdentity?: string;
}

export interface OperatorAttestationDto {
  agentId: string;
  capabilityKeyOrId: string;
  reason: string;
  operatorIdentity: string;
  attestationId?: string;
}

export interface CapabilityStats {
  totalCapabilities: number;
  activeCount: number;
  archivedCount: number;
  declaredCount: number;
  observedCount: number;
  verifiedCount: number;
  disputedCount: number;
  byCategory: Record<string, number>;
  byAgent: Record<string, number>;
  totalEvidenceRecords: number;
}
