/**
 * ADE Headquarters Deterministic Plan Validator (Phase 6B.2.1)
 *
 * Enforces strict JSON Schema validation, subtask identifier uniqueness,
 * reference integrity, DAG acyclicity via Kahn's algorithm, topological
 * execution staging, parallel grouping, critical path analysis, capability key
 * verification, and agent reference checks without LLM dependency.
 */

import type {
  CriticalPathInfo,
  GraphAnalysisResult,
  MissionPlan,
  MissionSubtask,
  PlanValidationResult,
  PlanValidatorOptions,
  SubtaskRiskLevel,
  TopologicalStage,
  ValidationError,
  ValidationWarning,
} from '../../../shared/missionPlan.js';
import type { CapabilityRepository } from '../capabilityRepository.js';
import type { AgentRepository } from '../db/repositories.js';

const VALID_RISK_LEVELS: ReadonlySet<SubtaskRiskLevel> = new Set([
  'low',
  'medium',
  'high',
  'critical',
]);

export const DEFAULT_PLAN_VALIDATOR_OPTIONS: Required<PlanValidatorOptions> = {
  maxSubtasks: 50,
  maxDagDepth: 5,
  maxDelegationDepth: 5,
  maxParallelSubtasks: 8,
  allowEmptySubtasks: false,
  validateCapabilities: true,
  validateAgents: true,
};

export class PlanValidator {
  private readonly options: Required<PlanValidatorOptions>;

  constructor(
    options?: PlanValidatorOptions,
    private readonly capabilityRepo?: CapabilityRepository,
    private readonly agentRepo?: AgentRepository,
  ) {
    const depthLimit = options?.maxDagDepth ?? options?.maxDelegationDepth ?? 5;
    this.options = {
      ...DEFAULT_PLAN_VALIDATOR_OPTIONS,
      ...options,
      maxDagDepth: depthLimit,
      maxDelegationDepth: depthLimit,
    };
  }

  /**
   * Deterministically validates an arbitrary mission plan payload.
   */
  public validate(planInput: unknown | MissionPlan): PlanValidationResult {
    const errors: ValidationError[] = [];
    const warnings: ValidationWarning[] = [];
    const now = new Date().toISOString();

    // 1. Root structure validation
    if (!planInput || typeof planInput !== 'object' || Array.isArray(planInput)) {
      return {
        isValid: false,
        planId: 'unknown',
        errors: [
          {
            code: 'SCHEMA_ERROR',
            message: 'Mission plan must be a non-null object',
            field: 'root',
          },
        ],
        warnings: [],
        validatedAt: now,
      };
    }

    const raw = planInput as Record<string, any>;
    const planId = typeof raw.planId === 'string' && raw.planId.trim() ? raw.planId.trim() : '';

    if (!planId) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "planId" is required and must be a non-empty string',
        field: 'planId',
      });
    }

    if (typeof raw.schemaVersion !== 'number' || raw.schemaVersion < 1) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "schemaVersion" must be a positive integer',
        field: 'schemaVersion',
      });
    }

    if (typeof raw.missionTitle !== 'string' || !raw.missionTitle.trim()) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "missionTitle" is required and must be a non-empty string',
        field: 'missionTitle',
      });
    }

    if (typeof raw.objective !== 'string' || !raw.objective.trim()) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "objective" is required and must be a non-empty string',
        field: 'objective',
      });
    }

    if (typeof raw.workspace !== 'string' || !raw.workspace.trim()) {
      errors.push({
        code: 'INVALID_WORKSPACE',
        message: 'Field "workspace" is required and must specify a non-empty workspace path',
        field: 'workspace',
      });
    }

    if (!Array.isArray(raw.requestedCapabilities)) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "requestedCapabilities" must be an array of capability keys',
        field: 'requestedCapabilities',
      });
    }

    if (!Array.isArray(raw.subtasks)) {
      errors.push({
        code: 'SCHEMA_ERROR',
        message: 'Field "subtasks" must be an array of subtask objects',
        field: 'subtasks',
      });
      return {
        isValid: false,
        planId: planId || 'unknown',
        errors,
        warnings,
        validatedAt: now,
      };
    }

    // 2. Subtask count checks
    const subtaskCount = raw.subtasks.length;
    if (subtaskCount === 0 && !this.options.allowEmptySubtasks) {
      errors.push({
        code: 'EMPTY_SUBTASKS',
        message: 'Mission plan must contain at least one subtask',
        field: 'subtasks',
      });
    }

    if (subtaskCount > this.options.maxSubtasks) {
      errors.push({
        code: 'EXCESSIVE_SUBTASKS',
        message: `Subtask count (${subtaskCount}) exceeds maximum allowed (${this.options.maxSubtasks})`,
        field: 'subtasks',
        details: { count: subtaskCount, max: this.options.maxSubtasks },
      });
    }

    // 3. Subtask Schema & Uniqueness Validation
    const subtaskIds = new Set<string>();
    const validSubtasks: MissionSubtask[] = [];

    for (let i = 0; i < raw.subtasks.length; i++) {
      const st = raw.subtasks[i];
      const prefix = `subtasks[${i}]`;

      if (!st || typeof st !== 'object' || Array.isArray(st)) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix} must be a valid object`,
          field: prefix,
        });
        continue;
      }

      const subtaskId = typeof st.subtaskId === 'string' && st.subtaskId.trim() ? st.subtaskId.trim() : '';
      if (!subtaskId) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.subtaskId is required and must be a non-empty string`,
          field: `${prefix}.subtaskId`,
        });
      } else if (subtaskIds.has(subtaskId)) {
        errors.push({
          code: 'DUPLICATE_SUBTASK_ID',
          message: `Duplicate subtaskId "${subtaskId}" encountered in plan`,
          subtaskId,
          field: `${prefix}.subtaskId`,
        });
      } else {
        subtaskIds.add(subtaskId);
      }

      if (typeof st.title !== 'string' || !st.title.trim()) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.title is required and must be a non-empty string`,
          subtaskId,
          field: `${prefix}.title`,
        });
      }

      if (typeof st.objective !== 'string' || !st.objective.trim()) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.objective is required and must be a non-empty string`,
          subtaskId,
          field: `${prefix}.objective`,
        });
      }

      if (typeof st.description !== 'string') {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.description must be a string`,
          subtaskId,
          field: `${prefix}.description`,
        });
      }

      if (!Array.isArray(st.requiredCapabilities)) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.requiredCapabilities must be an array of strings`,
          subtaskId,
          field: `${prefix}.requiredCapabilities`,
        });
      }

      if (typeof st.estimatedDurationSec !== 'number' || !Number.isFinite(st.estimatedDurationSec) || st.estimatedDurationSec <= 0) {
        errors.push({
          code: 'INVALID_DURATION',
          message: `${prefix}.estimatedDurationSec must be a positive finite number`,
          subtaskId,
          field: `${prefix}.estimatedDurationSec`,
        });
      }

      if (!Array.isArray(st.dependencies)) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.dependencies must be an array of subtaskId strings`,
          subtaskId,
          field: `${prefix}.dependencies`,
        });
      }

      if (typeof st.approvalRequired !== 'boolean') {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.approvalRequired must be a boolean`,
          subtaskId,
          field: `${prefix}.approvalRequired`,
        });
      }

      if (!st.retryPolicy || typeof st.retryPolicy !== 'object') {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.retryPolicy must be an object with maxRetries and backoffMs`,
          subtaskId,
          field: `${prefix}.retryPolicy`,
        });
      } else {
        if (typeof st.retryPolicy.maxRetries !== 'number' || st.retryPolicy.maxRetries < 0) {
          errors.push({
            code: 'SCHEMA_ERROR',
            message: `${prefix}.retryPolicy.maxRetries must be a non-negative integer`,
            subtaskId,
            field: `${prefix}.retryPolicy.maxRetries`,
          });
        }
        if (typeof st.retryPolicy.backoffMs !== 'number' || st.retryPolicy.backoffMs < 0) {
          errors.push({
            code: 'SCHEMA_ERROR',
            message: `${prefix}.retryPolicy.backoffMs must be a non-negative integer`,
            subtaskId,
            field: `${prefix}.retryPolicy.backoffMs`,
          });
        }
      }

      if (!VALID_RISK_LEVELS.has(st.riskLevel)) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.riskLevel must be one of: 'low', 'medium', 'high', 'critical'`,
          subtaskId,
          field: `${prefix}.riskLevel`,
        });
      }

      if (!Array.isArray(st.verificationCriteria)) {
        errors.push({
          code: 'SCHEMA_ERROR',
          message: `${prefix}.verificationCriteria must be an array of strings`,
          subtaskId,
          field: `${prefix}.verificationCriteria`,
        });
      }

      if (subtaskId && typeof st.title === 'string' && Array.isArray(st.dependencies)) {
        validSubtasks.push({
          subtaskId,
          title: st.title,
          objective: st.objective || '',
          description: typeof st.description === 'string' ? st.description : '',
          preferredAgentId: typeof st.preferredAgentId === 'string' && st.preferredAgentId.trim() ? st.preferredAgentId.trim() : undefined,
          requiredCapabilities: Array.isArray(st.requiredCapabilities) ? st.requiredCapabilities : [],
          estimatedDurationSec: typeof st.estimatedDurationSec === 'number' && st.estimatedDurationSec > 0 ? st.estimatedDurationSec : 1,
          dependencies: st.dependencies,
          approvalRequired: Boolean(st.approvalRequired),
          retryPolicy: {
            maxRetries: st.retryPolicy?.maxRetries ?? 2,
            backoffMs: st.retryPolicy?.backoffMs ?? 1000,
          },
          riskLevel: VALID_RISK_LEVELS.has(st.riskLevel) ? st.riskLevel : 'low',
          verificationCriteria: Array.isArray(st.verificationCriteria) ? st.verificationCriteria : [],
          expectedArtifacts: Array.isArray(st.expectedArtifacts) ? st.expectedArtifacts : undefined,
        });
      }
    }

    // 4. Dependency Reference & Self-Dependency Validation
    for (const st of validSubtasks) {
      for (const depId of st.dependencies) {
        if (typeof depId !== 'string' || !depId.trim()) {
          errors.push({
            code: 'SCHEMA_ERROR',
            message: `Subtask "${st.subtaskId}" contains empty or non-string dependency reference`,
            subtaskId: st.subtaskId,
            field: 'dependencies',
          });
          continue;
        }

        if (depId === st.subtaskId) {
          errors.push({
            code: 'SELF_DEPENDENCY',
            message: `Subtask "${st.subtaskId}" cannot depend on itself`,
            subtaskId: st.subtaskId,
            field: 'dependencies',
          });
        } else if (!subtaskIds.has(depId)) {
          errors.push({
            code: 'INVALID_DEPENDENCY_REF',
            message: `Subtask "${st.subtaskId}" references non-existent dependency "${depId}"`,
            subtaskId: st.subtaskId,
            field: 'dependencies',
            details: { missingDependencyId: depId },
          });
        }
      }
    }

    // 5. Capability Validation against CapabilityRepository (if enabled & repo provided)
    if (this.options.validateCapabilities && this.capabilityRepo) {
      try {
        const knownCapabilities = new Set(
          this.capabilityRepo
            .listCapabilities({ lifecycleState: 'active' })
            .map((c) => c.capabilityKey),
        );

        // Check top-level requestedCapabilities
        if (Array.isArray(raw.requestedCapabilities)) {
          for (const capKey of raw.requestedCapabilities) {
            if (typeof capKey === 'string' && capKey.trim() && !knownCapabilities.has(capKey.trim())) {
              errors.push({
                code: 'UNKNOWN_CAPABILITY',
                message: `Requested capability "${capKey}" is not registered in the Active Capability Registry`,
                field: 'requestedCapabilities',
                details: { capabilityKey: capKey },
              });
            }
          }
        }

        // Check subtask requiredCapabilities
        for (const st of validSubtasks) {
          for (const capKey of st.requiredCapabilities) {
            if (typeof capKey === 'string' && capKey.trim() && !knownCapabilities.has(capKey.trim())) {
              errors.push({
                code: 'UNKNOWN_CAPABILITY',
                message: `Subtask "${st.subtaskId}" requires unknown capability "${capKey}"`,
                subtaskId: st.subtaskId,
                field: 'requiredCapabilities',
                details: { capabilityKey: capKey },
              });
            }
          }
        }
      } catch (err: any) {
        warnings.push({
          code: 'CAPABILITY_CHECK_FAILED',
          message: `Could not verify capabilities against repository: ${err.message}`,
        });
      }
    }

    // 6. Logical Agent Validation against AgentRepository (if enabled & repo provided)
    if (this.options.validateAgents && this.agentRepo) {
      try {
        const knownAgents = new Set(this.agentRepo.listAgents().map((a) => a.agentId));

        for (const st of validSubtasks) {
          if (st.preferredAgentId && !knownAgents.has(st.preferredAgentId)) {
            errors.push({
              code: 'UNKNOWN_AGENT',
              message: `Subtask "${st.subtaskId}" specifies unknown preferred agent "${st.preferredAgentId}"`,
              subtaskId: st.subtaskId,
              field: 'preferredAgentId',
              details: { agentId: st.preferredAgentId },
            });
          }
        }
      } catch (err: any) {
        warnings.push({
          code: 'AGENT_CHECK_FAILED',
          message: `Could not verify agents against repository: ${err.message}`,
        });
      }
    }

    // 7. Graph Analysis via Kahn's Algorithm (Topological Sort, Acyclicity, Stages, Critical Path)
    let graphAnalysis: GraphAnalysisResult | undefined;

    // Only run graph analysis if subtask ID uniqueness and reference integrity passed
    const hasReferenceErrors = errors.some(
      (e) =>
        e.code === 'DUPLICATE_SUBTASK_ID' ||
        e.code === 'INVALID_DEPENDENCY_REF' ||
        e.code === 'SELF_DEPENDENCY',
    );

    if (!hasReferenceErrors && validSubtasks.length > 0) {
      const analysis = this.analyzeGraph(validSubtasks);
      graphAnalysis = analysis;

      if (!analysis.isAcyclic) {
        // Construct detailed diagnostic cycle string
        const cycleDetails = this.findCyclePath(validSubtasks);
        errors.push({
          code: 'CYCLIC_DEPENDENCY',
          message: `Circular dependency detected in mission DAG: ${cycleDetails.join(' -> ')}`,
          field: 'dependencies',
          details: { cyclePath: cycleDetails },
        });
      } else {
        // Enforce max delegation / DAG dependency depth
        const maxDepth = Math.max(0, ...Object.values(analysis.subtaskDepths));
        const effectiveMaxDepth = this.options.maxDagDepth;
        if (maxDepth > effectiveMaxDepth) {
          errors.push({
            code: 'EXCESSIVE_DEPTH',
            message: `Mission DAG maximum depth (${maxDepth}) exceeds limit (${effectiveMaxDepth})`,
            field: 'subtasks',
            details: { depth: maxDepth, max: effectiveMaxDepth },
          });
        }

        // Check parallel concurrency limits
        if (analysis.maxConcurrency > this.options.maxParallelSubtasks) {
          warnings.push({
            code: 'HIGH_PARALLEL_CONCURRENCY',
            message: `Stage concurrency (${analysis.maxConcurrency}) exceeds suggested limit (${this.options.maxParallelSubtasks}). Dispatcher will queue execution batches.`,
          });
        }
      }
    }

    return {
      isValid: errors.length === 0,
      planId: planId || 'unknown',
      errors,
      warnings,
      graphAnalysis,
      validatedAt: now,
    };
  }

  /**
   * Deterministic Graph Analysis using Kahn's Algorithm.
   * Produces topological order, execution stages (parallel groups), and critical path.
   */
  public analyzeGraph(subtasks: MissionSubtask[]): GraphAnalysisResult {
    const subtaskMap = new Map<string, MissionSubtask>();
    const inDegrees: Record<string, number> = {};
    const outDegrees: Record<string, number> = {};
    const adjacencyList = new Map<string, string[]>(); // u -> list of v where u is dependency of v

    for (const st of subtasks) {
      subtaskMap.set(st.subtaskId, st);
      inDegrees[st.subtaskId] = 0;
      outDegrees[st.subtaskId] = 0;
      adjacencyList.set(st.subtaskId, []);
    }

    // Build directed edges: dependency -> dependent subtask
    for (const st of subtasks) {
      for (const depId of st.dependencies) {
        if (subtaskMap.has(depId)) {
          adjacencyList.get(depId)!.push(st.subtaskId);
          inDegrees[st.subtaskId] = (inDegrees[st.subtaskId] || 0) + 1;
          outDegrees[depId] = (outDegrees[depId] || 0) + 1;
        }
      }
    }

    // Kahn's Algorithm queue with in-degree 0
    const queue: string[] = [];
    const subtaskDepths: Record<string, number> = {};

    for (const st of subtasks) {
      if (inDegrees[st.subtaskId] === 0) {
        queue.push(st.subtaskId);
        subtaskDepths[st.subtaskId] = 0;
      }
    }

    const topologicalOrder: string[] = [];
    const currentInDegrees = { ...inDegrees };

    while (queue.length > 0) {
      // Deterministic tie-breaking: sort queue alphabetically by subtaskId
      queue.sort();
      const currentId = queue.shift()!;
      topologicalOrder.push(currentId);
      const currentDepth = subtaskDepths[currentId] || 0;

      const successors = adjacencyList.get(currentId) || [];
      for (const succId of successors) {
        currentInDegrees[succId]--;
        subtaskDepths[succId] = Math.max(subtaskDepths[succId] || 0, currentDepth + 1);

        if (currentInDegrees[succId] === 0) {
          queue.push(succId);
        }
      }
    }

    const isAcyclic = topologicalOrder.length === subtasks.length;

    // Group subtasks into topological stages / parallel execution groups
    const stageMap = new Map<number, string[]>();
    for (const st of subtasks) {
      const depth = subtaskDepths[st.subtaskId] ?? 0;
      if (!stageMap.has(depth)) {
        stageMap.set(depth, []);
      }
      stageMap.get(depth)!.push(st.subtaskId);
    }

    const sortedStageKeys = Array.from(stageMap.keys()).sort((a, b) => a - b);
    const stages: TopologicalStage[] = sortedStageKeys.map((stageNum) => {
      const ids = stageMap.get(stageNum)!.sort();
      const maxStageDuration = Math.max(
        0,
        ...ids.map((id) => subtaskMap.get(id)?.estimatedDurationSec || 0),
      );
      return {
        stage: stageNum,
        subtaskIds: ids,
        estimatedStageDurationSec: maxStageDuration,
      };
    });

    const parallelGroups = stages.map((s) => s.subtaskIds);
    const maxConcurrency = Math.max(0, ...stages.map((s) => s.subtaskIds.length));

    // Calculate Critical Path
    const criticalPath = isAcyclic
      ? this.computeCriticalPath(subtasks, subtaskMap, topologicalOrder)
      : { path: [], totalDurationSec: 0 };

    return {
      isAcyclic,
      topologicalOrder: isAcyclic ? topologicalOrder : [],
      stages: isAcyclic ? stages : [],
      parallelGroups: isAcyclic ? parallelGroups : [],
      maxConcurrency: isAcyclic ? maxConcurrency : 0,
      criticalPath,
      subtaskDepths,
      subtaskInDegrees: inDegrees,
      subtaskOutDegrees: outDegrees,
    };
  }

  /**
   * Computes the critical path (longest path by duration) through the acyclic DAG.
   */
  private computeCriticalPath(
    subtasks: MissionSubtask[],
    subtaskMap: Map<string, MissionSubtask>,
    topologicalOrder: string[],
  ): CriticalPathInfo {
    if (subtasks.length === 0) {
      return { path: [], totalDurationSec: 0 };
    }

    const earliestFinish: Record<string, number> = {};
    const bestPredecessor: Record<string, string | null> = {};

    for (const id of topologicalOrder) {
      const st = subtaskMap.get(id);
      const duration = st ? st.estimatedDurationSec : 0;
      const deps = st ? st.dependencies.filter((d) => subtaskMap.has(d)) : [];

      if (deps.length === 0) {
        earliestFinish[id] = duration;
        bestPredecessor[id] = null;
      } else {
        let maxDepFinish = -1;
        let bestPred: string | null = null;

        for (const depId of deps) {
          const finish = earliestFinish[depId] ?? 0;
          if (finish > maxDepFinish) {
            maxDepFinish = finish;
            bestPred = depId;
          }
        }

        earliestFinish[id] = maxDepFinish + duration;
        bestPredecessor[id] = bestPred;
      }
    }

    // Find the terminal node with the highest finish time
    let maxOverallFinish = -1;
    let endNode: string | null = null;

    for (const id of topologicalOrder) {
      if (earliestFinish[id] > maxOverallFinish) {
        maxOverallFinish = earliestFinish[id];
        endNode = id;
      }
    }

    // Trace back the critical path
    const path: string[] = [];
    let curr: string | null = endNode;
    while (curr) {
      path.unshift(curr);
      curr = bestPredecessor[curr] ?? null;
    }

    return {
      path,
      totalDurationSec: Math.max(0, maxOverallFinish),
    };
  }

  /**
   * Finds the participating cycle path for clear diagnostics when Kahn's algorithm fails.
   */
  private findCyclePath(subtasks: MissionSubtask[]): string[] {
    const adj = new Map<string, string[]>();
    for (const st of subtasks) {
      adj.set(st.subtaskId, []);
    }
    for (const st of subtasks) {
      for (const dep of st.dependencies) {
        if (adj.has(dep)) {
          adj.get(dep)!.push(st.subtaskId);
        }
      }
    }

    // Color: 0 = unvisited, 1 = visiting (on stack), 2 = visited
    const color = new Map<string, number>();
    const parent = new Map<string, string | null>();

    for (const st of subtasks) {
      color.set(st.subtaskId, 0);
      parent.set(st.subtaskId, null);
    }

    let cycleStart: string | null = null;
    let cycleEnd: string | null = null;

    const dfs = (u: string): boolean => {
      color.set(u, 1);
      const neighbors = (adj.get(u) || []).slice().sort();

      for (const v of neighbors) {
        if (color.get(v) === 1) {
          cycleStart = v;
          cycleEnd = u;
          return true;
        }
        if (color.get(v) === 0) {
          parent.set(v, u);
          if (dfs(v)) return true;
        }
      }

      color.set(u, 2);
      return false;
    };

    const sortedIds = subtasks.map((s) => s.subtaskId).sort();
    for (const id of sortedIds) {
      if (color.get(id) === 0) {
        if (dfs(id)) break;
      }
    }

    if (cycleStart && cycleEnd) {
      const cycle: string[] = [cycleStart];
      let cur: string | null = cycleEnd;
      const visited = new Set<string>();

      while (cur && cur !== cycleStart && !visited.has(cur)) {
        visited.add(cur);
        cycle.push(cur);
        cur = parent.get(cur) ?? null;
      }

      cycle.push(cycleStart);
      cycle.reverse();
      return cycle;
    }

    // Fallback if DFS didn't isolate a simple cycle
    return subtasks.map((s) => s.subtaskId);
  }
}
