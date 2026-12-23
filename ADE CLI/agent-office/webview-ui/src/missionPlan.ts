/**
 * Webview Mission Plan Contract Exports (Phase 6B.2.1)
 *
 * Keeps strict type alignment with shared/missionPlan.ts for UI components,
 * visual DAG renderer, and Mission Command Center.
 */

export const MISSION_PLAN_SCHEMA_VERSION = 1;

export type SubtaskRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface SubtaskRetryPolicy {
  maxRetries: number;
  backoffMs: number;
}

export interface PlanningMetadata {
  plannerAgentId: string;
  plannerModel: string;
  plannedAt: string;
  planVersion: number;
  estimatedTotalDurationSec?: number;
  estimatedTotalTokens?: number;
  criticalPathDurationSec?: number;
  decompositionRationale?: string;
  [key: string]: unknown;
}

export interface MissionSubtask {
  subtaskId: string;
  title: string;
  objective: string;
  description: string;
  preferredAgentId?: string;
  requiredCapabilities: string[];
  estimatedDurationSec: number;
  dependencies: string[];
  approvalRequired: boolean;
  retryPolicy: SubtaskRetryPolicy;
  riskLevel: SubtaskRiskLevel;
  verificationCriteria: string[];
  expectedArtifacts?: string[];
}

export interface MissionPlanDependencyEdge {
  from: string;
  to: string;
  type?: 'blocks' | 'informs' | 'optional';
}

export interface MissionPlan {
  planId: string;
  schemaVersion: number;
  missionTitle: string;
  objective: string;
  constraints: string[];
  workspace: string;
  requestedCapabilities: string[];
  subtasks: MissionSubtask[];
  dependencies?: MissionPlanDependencyEdge[];
  approvalRequirements: string[];
  expectedDeliverables: string[];
  planningMetadata: PlanningMetadata;
}

export interface ValidationError {
  code:
    | 'SCHEMA_ERROR'
    | 'DUPLICATE_SUBTASK_ID'
    | 'CYCLIC_DEPENDENCY'
    | 'INVALID_DEPENDENCY_REF'
    | 'SELF_DEPENDENCY'
    | 'UNKNOWN_CAPABILITY'
    | 'UNKNOWN_AGENT'
    | 'EXCESSIVE_SUBTASKS'
    | 'EXCESSIVE_DEPTH'
    | 'INVALID_WORKSPACE'
    | 'INVALID_DURATION'
    | 'EMPTY_SUBTASKS';
  message: string;
  subtaskId?: string;
  field?: string;
  details?: Record<string, unknown>;
}

export interface ValidationWarning {
  code: string;
  message: string;
  subtaskId?: string;
}

export interface TopologicalStage {
  stage: number;
  subtaskIds: string[];
  estimatedStageDurationSec: number;
}

export interface CriticalPathInfo {
  path: string[];
  totalDurationSec: number;
}

export interface GraphAnalysisResult {
  isAcyclic: boolean;
  topologicalOrder: string[];
  stages: TopologicalStage[];
  parallelGroups: string[][];
  maxConcurrency: number;
  criticalPath: CriticalPathInfo;
  subtaskDepths: Record<string, number>;
  subtaskInDegrees: Record<string, number>;
  subtaskOutDegrees: Record<string, number>;
}

export interface PlanValidationResult {
  isValid: boolean;
  planId: string;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  graphAnalysis?: GraphAnalysisResult;
  validatedAt: string;
}
