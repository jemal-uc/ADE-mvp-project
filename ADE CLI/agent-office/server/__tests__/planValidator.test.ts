import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MissionPlan, MissionSubtask } from '../../shared/missionPlan.js';
import { CapabilityRepository } from '../src/capabilityRepository.js';
import { AppDatabase } from '../src/db/database.js';
import { AgentRepository } from '../src/db/repositories.js';
import { PlanValidator } from '../src/orchestration/PlanValidator.js';

describe('Phase 6B.2.1: Deterministic PlanValidator & MissionPlan Contract', () => {
  let db: AppDatabase;
  let capabilityRepo: CapabilityRepository;
  let agentRepo: AgentRepository;
  let validator: PlanValidator;

  beforeEach(() => {
    db = new AppDatabase({ inMemory: true });
    capabilityRepo = new CapabilityRepository(db);
    agentRepo = new AgentRepository(db);
    validator = new PlanValidator(
      {
        maxSubtasks: 50,
        maxDelegationDepth: 5,
        maxParallelSubtasks: 8,
      },
      capabilityRepo,
      agentRepo,
    );
  });

  afterEach(() => {
    db.close();
  });

  const createValidSubtask = (
    id: string,
    deps: string[] = [],
    duration = 10,
    preferredAgent = 'Athena',
  ): MissionSubtask => ({
    subtaskId: id,
    title: `Title for ${id}`,
    objective: `Objective for ${id}`,
    description: `Description for ${id}`,
    preferredAgentId: preferredAgent,
    requiredCapabilities: ['academic_research'],
    estimatedDurationSec: duration,
    dependencies: deps,
    approvalRequired: false,
    retryPolicy: { maxRetries: 2, backoffMs: 1000 },
    riskLevel: 'low',
    verificationCriteria: ['Result file exists', 'Assertions pass'],
  });

  const createBasePlan = (subtasks: MissionSubtask[]): MissionPlan => ({
    planId: 'plan-test-001',
    schemaVersion: 1,
    missionTitle: 'Autonomous Architecture Audit',
    objective: 'Audit and validate multi-agent orchestration architecture',
    constraints: ['max_concurrency_3', 'timeout_300s'],
    workspace: 'C:/Users/berto/Downloads/Portofolio/ADE CLI',
    requestedCapabilities: ['mission_planning', 'academic_research'],
    subtasks,
    approvalRequirements: ['production_write'],
    expectedDeliverables: ['AUDIT_REPORT.md'],
    planningMetadata: {
      plannerAgentId: 'Atlas Supreme',
      plannerModel: 'gemini-2.5-pro',
      plannedAt: new Date().toISOString(),
      planVersion: 1,
    },
  });

  describe('1. Valid DAG Topologies & Analysis', () => {
    it('validates a linear DAG and computes topological stages and critical path', () => {
      const subtasks = [
        createValidSubtask('T1', [], 15),
        createValidSubtask('T2', ['T1'], 25),
        createValidSubtask('T3', ['T2'], 10),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.graphAnalysis).toBeDefined();

      const ga = result.graphAnalysis!;
      expect(ga.isAcyclic).toBe(true);
      expect(ga.topologicalOrder).toEqual(['T1', 'T2', 'T3']);
      expect(ga.stages).toHaveLength(3);
      expect(ga.stages[0].subtaskIds).toEqual(['T1']);
      expect(ga.stages[1].subtaskIds).toEqual(['T2']);
      expect(ga.stages[2].subtaskIds).toEqual(['T3']);

      // Critical path for linear chain is entire chain: 15 + 25 + 10 = 50
      expect(ga.criticalPath.path).toEqual(['T1', 'T2', 'T3']);
      expect(ga.criticalPath.totalDurationSec).toBe(50);
      expect(ga.maxConcurrency).toBe(1);
    });

    it('validates an embarrassingly parallel DAG with all tasks in Stage 0', () => {
      const subtasks = [
        createValidSubtask('P1', [], 10, 'Goose'),
        createValidSubtask('P2', [], 30, 'Apollo'),
        createValidSubtask('P3', [], 20, 'Athena'),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);

      const ga = result.graphAnalysis!;
      expect(ga.isAcyclic).toBe(true);
      expect(ga.stages).toHaveLength(1);
      expect(ga.stages[0].subtaskIds).toEqual(['P1', 'P2', 'P3']);
      expect(ga.maxConcurrency).toBe(3);

      // Critical path is single task with longest duration (P2: 30s)
      expect(ga.criticalPath.path).toEqual(['P2']);
      expect(ga.criticalPath.totalDurationSec).toBe(30);
    });

    it('validates a diamond DAG and calculates stage grouping and longest branch critical path', () => {
      // Diamond:
      //       T_ROOT (10s)
      //      /            \
      //  T_LEFT (20s)     T_RIGHT (45s)
      //      \            /
      //       T_JOIN (15s)
      const subtasks = [
        createValidSubtask('T_ROOT', [], 10),
        createValidSubtask('T_LEFT', ['T_ROOT'], 20),
        createValidSubtask('T_RIGHT', ['T_ROOT'], 45),
        createValidSubtask('T_JOIN', ['T_LEFT', 'T_RIGHT'], 15),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);

      const ga = result.graphAnalysis!;
      expect(ga.isAcyclic).toBe(true);
      expect(ga.topologicalOrder).toEqual(['T_ROOT', 'T_LEFT', 'T_RIGHT', 'T_JOIN']);
      expect(ga.stages).toHaveLength(3);
      expect(ga.stages[0].subtaskIds).toEqual(['T_ROOT']);
      expect(ga.stages[1].subtaskIds).toEqual(['T_LEFT', 'T_RIGHT']);
      expect(ga.stages[2].subtaskIds).toEqual(['T_JOIN']);

      // Critical path through right branch: 10 + 45 + 15 = 70s
      expect(ga.criticalPath.path).toEqual(['T_ROOT', 'T_RIGHT', 'T_JOIN']);
      expect(ga.criticalPath.totalDurationSec).toBe(70);
    });

    it('enforces deterministic tie-breaking for parallel subtasks in topological ordering', () => {
      const subtasks = [
        createValidSubtask('Z_TASK', []),
        createValidSubtask('M_TASK', []),
        createValidSubtask('A_TASK', []),
      ];
      const plan = createBasePlan(subtasks);

      const result1 = validator.validate(plan);
      const result2 = validator.validate(plan);

      expect(result1.graphAnalysis?.topologicalOrder).toEqual(['A_TASK', 'M_TASK', 'Z_TASK']);
      expect(result2.graphAnalysis?.topologicalOrder).toEqual(result1.graphAnalysis?.topologicalOrder);
    });
  });

  describe('2. Acyclicity & Dependency Error Detection', () => {
    it('detects a direct 2-node circular dependency (A -> B -> A)', () => {
      const subtasks = [
        createValidSubtask('A', ['B']),
        createValidSubtask('B', ['A']),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const cycleError = result.errors.find((e) => e.code === 'CYCLIC_DEPENDENCY');
      expect(cycleError).toBeDefined();
      expect(cycleError?.message).toContain('Circular dependency detected');
      expect(cycleError?.details?.cyclePath).toBeDefined();
    });

    it('detects a multi-node 3-task cycle (T1 -> T2 -> T3 -> T1)', () => {
      const subtasks = [
        createValidSubtask('T1', ['T3']),
        createValidSubtask('T2', ['T1']),
        createValidSubtask('T3', ['T2']),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const cycleError = result.errors.find((e) => e.code === 'CYCLIC_DEPENDENCY');
      expect(cycleError).toBeDefined();
      expect(cycleError?.message).toContain('Circular dependency detected');
    });

    it('rejects self-dependent subtasks (A -> A)', () => {
      const subtasks = [
        createValidSubtask('A', ['A']),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const selfDepError = result.errors.find((e) => e.code === 'SELF_DEPENDENCY');
      expect(selfDepError).toBeDefined();
      expect(selfDepError?.subtaskId).toBe('A');
      expect(selfDepError?.message).toContain('cannot depend on itself');
    });

    it('rejects references to non-existent dependency IDs', () => {
      const subtasks = [
        createValidSubtask('A', ['GHOST_TASK_999']),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const missingError = result.errors.find((e) => e.code === 'INVALID_DEPENDENCY_REF');
      expect(missingError).toBeDefined();
      expect(missingError?.details?.missingDependencyId).toBe('GHOST_TASK_999');
    });

    it('rejects duplicate subtaskId declarations', () => {
      const subtasks = [
        createValidSubtask('DUPLICATE_ID', []),
        createValidSubtask('DUPLICATE_ID', []),
      ];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const dupError = result.errors.find((e) => e.code === 'DUPLICATE_SUBTASK_ID');
      expect(dupError).toBeDefined();
      expect(dupError?.subtaskId).toBe('DUPLICATE_ID');
    });
  });

  describe('3. Structural Constraints & Limits', () => {
    it('rejects empty subtasks array by default', () => {
      const plan = createBasePlan([]);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const emptyError = result.errors.find((e) => e.code === 'EMPTY_SUBTASKS');
      expect(emptyError).toBeDefined();
    });

    it('enforces maximum subtask count limit', () => {
      const strictValidator = new PlanValidator({ maxSubtasks: 3 });
      const subtasks = [
        createValidSubtask('S1'),
        createValidSubtask('S2'),
        createValidSubtask('S3'),
        createValidSubtask('S4'),
      ];
      const plan = createBasePlan(subtasks);

      const result = strictValidator.validate(plan);

      expect(result.isValid).toBe(false);
      const countError = result.errors.find((e) => e.code === 'EXCESSIVE_SUBTASKS');
      expect(countError).toBeDefined();
      expect(countError?.details?.count).toBe(4);
      expect(countError?.details?.max).toBe(3);
    });

    it('enforces maximum delegation depth limit', () => {
      const shallowValidator = new PlanValidator({ maxDelegationDepth: 2 });
      // Chain of depth 3: L0 -> L1 -> L2 -> L3
      const subtasks = [
        createValidSubtask('L0', []),
        createValidSubtask('L1', ['L0']),
        createValidSubtask('L2', ['L1']),
        createValidSubtask('L3', ['L2']),
      ];
      const plan = createBasePlan(subtasks);

      const result = shallowValidator.validate(plan);

      expect(result.isValid).toBe(false);
      const depthError = result.errors.find((e) => e.code === 'EXCESSIVE_DEPTH');
      expect(depthError).toBeDefined();
      expect(depthError?.details?.depth).toBe(3);
      expect(depthError?.details?.max).toBe(2);
    });

    it('emits high concurrency warning when stage exceeds maxParallelSubtasks', () => {
      const concurrencyValidator = new PlanValidator({ maxParallelSubtasks: 2 });
      const subtasks = [
        createValidSubtask('C1'),
        createValidSubtask('C2'),
        createValidSubtask('C3'),
      ];
      const plan = createBasePlan(subtasks);

      const result = concurrencyValidator.validate(plan);

      expect(result.isValid).toBe(true);
      expect(result.warnings.some((w) => w.code === 'HIGH_PARALLEL_CONCURRENCY')).toBe(true);
    });
  });

  describe('4. Capability & Agent Cross-Validation', () => {
    it('accepts known capabilities and canonical logical agents', () => {
      const subtasks = [
        createValidSubtask('T_RESEARCH', [], 10, 'Athena'),
        createValidSubtask('T_CODE', ['T_RESEARCH'], 15, 'Goose'),
      ];
      subtasks[0].requiredCapabilities = ['academic_research', 'literature_analysis'];
      subtasks[1].requiredCapabilities = ['software_development', 'implementation'];

      const plan = createBasePlan(subtasks);
      plan.requestedCapabilities = ['academic_research', 'software_development'];

      const result = validator.validate(plan);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects unknown capability keys in requestedCapabilities', () => {
      const subtasks = [createValidSubtask('T1')];
      const plan = createBasePlan(subtasks);
      plan.requestedCapabilities = ['telepathic_communication_v9'];

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const capError = result.errors.find((e) => e.code === 'UNKNOWN_CAPABILITY');
      expect(capError).toBeDefined();
      expect(capError?.details?.capabilityKey).toBe('telepathic_communication_v9');
    });

    it('rejects unknown capability keys in subtask requiredCapabilities', () => {
      const subtasks = [createValidSubtask('T1')];
      subtasks[0].requiredCapabilities = ['unreal_engine_quantum_shader'];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const capError = result.errors.find((e) => e.code === 'UNKNOWN_CAPABILITY');
      expect(capError).toBeDefined();
      expect(capError?.subtaskId).toBe('T1');
    });

    it('rejects unknown logical agent references', () => {
      const subtasks = [createValidSubtask('T1', [], 10, 'FictionalAgent_99')];
      const plan = createBasePlan(subtasks);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const agentError = result.errors.find((e) => e.code === 'UNKNOWN_AGENT');
      expect(agentError).toBeDefined();
      expect(agentError?.subtaskId).toBe('T1');
      expect(agentError?.details?.agentId).toBe('FictionalAgent_99');
    });
  });

  describe('5. Schema Violations & Malformed Payloads', () => {
    it('rejects null and non-object payloads', () => {
      expect(validator.validate(null).isValid).toBe(false);
      expect(validator.validate('not an object').isValid).toBe(false);
      expect(validator.validate([]).isValid).toBe(false);
    });

    it('rejects plans with missing required root fields', () => {
      const invalidPlan = {
        planId: '',
        schemaVersion: 0,
        missionTitle: '',
        objective: '',
        workspace: '',
      };
      const result = validator.validate(invalidPlan);

      expect(result.isValid).toBe(false);
      const fields = result.errors.map((e) => e.field);
      expect(fields).toContain('planId');
      expect(fields).toContain('schemaVersion');
      expect(fields).toContain('missionTitle');
      expect(fields).toContain('objective');
      expect(fields).toContain('workspace');
    });

    it('rejects invalid or non-positive estimatedDurationSec', () => {
      const subtask = createValidSubtask('T1');
      subtask.estimatedDurationSec = -5;
      const plan = createBasePlan([subtask]);

      const result = validator.validate(plan);

      expect(result.isValid).toBe(false);
      const durationError = result.errors.find((e) => e.code === 'INVALID_DURATION');
      expect(durationError).toBeDefined();
      expect(durationError?.subtaskId).toBe('T1');
    });
  });
});
