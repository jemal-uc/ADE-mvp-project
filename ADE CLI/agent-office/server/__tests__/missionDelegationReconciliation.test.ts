import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MissionPlan, MissionSubtask } from '../../shared/missionPlan.js';
import { validateTask } from '../../shared/task.js';
import { AppDatabase } from '../src/db/database.js';
import { TaskRepository } from '../src/db/repositories.js';
import { TaskManager } from '../src/taskManager.js';

describe('Phase 6B.2.1.2: Mission DAG Delegation Policy Reconciliation', () => {
  let db: AppDatabase;
  let taskRepo: TaskRepository;
  let taskManager: TaskManager;
  let testStorageDir: string;

  beforeEach(() => {
    testStorageDir = path.join(os.tmpdir(), `ade-mission-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(testStorageDir, { recursive: true });

    db = new AppDatabase({ inMemory: true });
    taskRepo = new TaskRepository(db);
    taskManager = new TaskManager({
      storageDir: testStorageDir,
      db,
      taskRepo,
    });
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

  // Helper to create valid subtasks for MissionPlan
  const createSubtask = (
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
    verificationCriteria: ['Result file exists'],
  });

  // Helper to generate a valid base MissionPlan
  const createPlan = (planId: string, subtasks: MissionSubtask[]): MissionPlan => ({
    planId,
    schemaVersion: 1,
    missionTitle: `Mission ${planId}`,
    objective: 'Execute multi-stage architectural verification',
    constraints: ['max_concurrency_5'],
    workspace: 'C:/Users/berto/Downloads/Portofolio/ADE CLI',
    requestedCapabilities: ['academic_research'],
    subtasks,
    approvalRequirements: [],
    expectedDeliverables: ['AUDIT.md'],
    planningMetadata: {
      plannerAgentId: 'Atlas Supreme',
      plannerModel: 'gemini-2.5-pro',
      plannedAt: new Date().toISOString(),
      planVersion: 1,
    },
  });

  describe('1. Legacy Compatibility (Tests 1-4)', () => {
    it('1. existing non-mission task creation still works with standard defaults', () => {
      const task = taskManager.createTask({
        title: 'Normal Maintenance Task',
        description: 'Routine system verification',
        priority: 'normal',
      });

      expect(task).toBeDefined();
      expect(task.taskId).toMatch(/^task-/);
      expect(task.isMission).toBeFalsy();
      expect(task.delegationDepth).toBe(0);
      expect(task.subtaskIds).toEqual([]);
    });

    it('2. legacy 10-child limit is still strictly enforced on standard tasks', () => {
      const parent = taskManager.createTask({
        title: 'Legacy Parent Task',
        description: 'Parent holding children',
      });

      // Create 10 children (up to limit)
      for (let i = 1; i <= 10; i++) {
        taskManager.createSubtask(parent.taskId, {
          title: `Legacy Child ${i}`,
          description: `Child subtask ${i}`,
        });
      }

      const updatedParent = taskManager.getTask(parent.taskId)!;
      expect(updatedParent.subtaskIds).toHaveLength(10);

      // Attempting 11th child MUST throw
      expect(() => {
        taskManager.createSubtask(parent.taskId, {
          title: 'Illegal 11th Child',
          description: 'Should be rejected',
        });
      }).toThrow(/Child task limit reached: parent ".*" already has 10 subtasks/);
    });

    it('3. legacy depth-3 limit is still strictly enforced on hierarchical delegation', () => {
      const root = taskManager.createTask({ title: 'Root Level 0' });
      const child1 = taskManager.createSubtask(root.taskId, { title: 'Child Level 1' });
      const child2 = taskManager.createSubtask(child1.taskId, { title: 'Child Level 2' });
      const child3 = taskManager.createSubtask(child2.taskId, { title: 'Child Level 3' });

      expect(root.delegationDepth).toBe(0);
      expect(child1.delegationDepth).toBe(1);
      expect(child2.delegationDepth).toBe(2);
      expect(child3.delegationDepth).toBe(3);

      // Attempting to create child under depth 3 MUST throw
      expect(() => {
        taskManager.createSubtask(child3.taskId, { title: 'Illegal Level 4' });
      }).toThrow(/Delegation depth limit reached: maximum allowed depth is 3/);
    });

    it('4. existing task validation and lifecycle behaviors remain unchanged', () => {
      const task = taskManager.createTask({
        title: 'Test Lifecycle',
        status: 'draft',
      });

      const updated = taskManager.updateTask(task.taskId, {
        status: 'queued',
        resultSummary: 'Moved to queue',
      });

      expect(updated.status).toBe('queued');
      expect(validateTask(updated).valid).toBe(true);
    });
  });

  describe('2. Mission Creation & Scale (Tests 5-9)', () => {
    it('5. mission with 1 subtask succeeds and maps root to ready state', () => {
      const root = taskManager.createTask({ title: 'Single Subtask Mission Root', isMission: true });
      const plan = createPlan('plan-single', [createSubtask('st-1')]);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks).toHaveLength(1);
      expect(result.dependencyCount).toBe(0);
      expect(result.stagesCount).toBe(1);

      const updatedRoot = taskManager.getTask(root.taskId)!;
      expect(updatedRoot.isMission).toBe(true);
      expect(updatedRoot.dagState).toBe('ready');
      expect(updatedRoot.subtaskIds).toEqual([result.subtasks[0].taskId]);

      const subtask = result.subtasks[0];
      expect(subtask.parentTaskId).toBe(root.taskId);
      expect(subtask.delegationDepth).toBe(1); // Flat child delegation
      expect(subtask.dagStage).toBe(0);
      expect(subtask.topologicalDepth).toBe(0);
    });

    it('6. mission with 10 subtasks succeeds', () => {
      const root = taskManager.createTask({ title: '10-Subtask Mission Root', isMission: true });
      const subtasks = Array.from({ length: 10 }, (_, i) => createSubtask(`st-${i + 1}`));
      const plan = createPlan('plan-10', subtasks);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks).toHaveLength(10);
      const updatedRoot = taskManager.getTask(root.taskId)!;
      expect(updatedRoot.subtaskIds).toHaveLength(10);
    });

    it('7. mission with 11 subtasks succeeds (BREAKS BLOCKER F-001)', () => {
      const root = taskManager.createTask({ title: '11-Subtask Mission Root', isMission: true });
      // 11 parallel subtasks
      const subtasks = Array.from({ length: 11 }, (_, i) => createSubtask(`st-${i + 1}`));
      const plan = createPlan('plan-11', subtasks);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks).toHaveLength(11);
      const updatedRoot = taskManager.getTask(root.taskId)!;
      expect(updatedRoot.subtaskIds).toHaveLength(11);

      // Verify all subtasks are direct children of root with delegationDepth = 1
      for (const st of result.subtasks) {
        expect(st.parentTaskId).toBe(root.taskId);
        expect(st.delegationDepth).toBe(1);
      }
    });

    it('8. mission with maximum 50 subtasks succeeds', () => {
      const root = taskManager.createTask({ title: '50-Subtask Mission Root', isMission: true });
      const subtasks = Array.from({ length: 50 }, (_, i) => createSubtask(`st-${i + 1}`));
      const plan = createPlan('plan-50', subtasks);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks).toHaveLength(50);
      const updatedRoot = taskManager.getTask(root.taskId)!;
      expect(updatedRoot.subtaskIds).toHaveLength(50);
    });

    it('9. mission with 51 subtasks is rejected by PlanValidator capacity ceiling', () => {
      const root = taskManager.createTask({ title: '51-Subtask Mission Root', isMission: true });
      const subtasks = Array.from({ length: 51 }, (_, i) => createSubtask(`st-${i + 1}`));
      const plan = createPlan('plan-51', subtasks);

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
        });
      }).toThrow(/Subtask count \(51\) exceeds maximum allowed \(50\)/);

      // Verify root was not mutated
      const unchangedRoot = taskManager.getTask(root.taskId)!;
      expect(unchangedRoot.subtaskIds).toEqual([]);
    });
  });

  describe('3. DAG Depth, Acyclicity & Validation Rigor (Tests 10-14)', () => {
    it('10. mission with valid DAG dependency depth 5 succeeds', () => {
      // Linear chain of depth 5: S0 -> S1 -> S2 -> S3 -> S4 -> S5 (topological depths 0, 1, 2, 3, 4, 5)
      const subtasks = [
        createSubtask('S0', []),
        createSubtask('S1', ['S0']),
        createSubtask('S2', ['S1']),
        createSubtask('S3', ['S2']),
        createSubtask('S4', ['S3']),
        createSubtask('S5', ['S4']),
      ];
      const root = taskManager.createTask({ title: 'Depth-5 Mission Root', isMission: true });
      const plan = createPlan('plan-depth-5', subtasks);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks).toHaveLength(6);
      expect(result.stagesCount).toBe(6);

      // Check that subtasks have delegationDepth = 1, but topologicalDepth = 0..5
      const s0 = result.subtasks.find((s) => s.taskId.endsWith('-S0'))!;
      const s5 = result.subtasks.find((s) => s.taskId.endsWith('-S5'))!;
      expect(s0.delegationDepth).toBe(1);
      expect(s0.topologicalDepth).toBe(0);
      expect(s0.dagStage).toBe(0);

      expect(s5.delegationDepth).toBe(1);
      expect(s5.topologicalDepth).toBe(5);
      expect(s5.dagStage).toBe(5);
    });

    it('11. mission with DAG dependency depth 6 is rejected', () => {
      // Chain of depth 6: S0 -> S1 -> S2 -> S3 -> S4 -> S5 -> S6
      const subtasks = [
        createSubtask('S0', []),
        createSubtask('S1', ['S0']),
        createSubtask('S2', ['S1']),
        createSubtask('S3', ['S2']),
        createSubtask('S4', ['S3']),
        createSubtask('S5', ['S4']),
        createSubtask('S6', ['S5']),
      ];
      const root = taskManager.createTask({ title: 'Depth-6 Mission Root', isMission: true });
      const plan = createPlan('plan-depth-6', subtasks);

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
        });
      }).toThrow(/Mission DAG maximum depth \(6\) exceeds limit \(5\)/);
    });

    it('12. mission with dependency cycle is rejected', () => {
      const subtasks = [
        createSubtask('CA', ['CB']),
        createSubtask('CB', ['CA']),
      ];
      const root = taskManager.createTask({ title: 'Cycle Root', isMission: true });
      const plan = createPlan('plan-cycle', subtasks);

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
        });
      }).toThrow(/Circular dependency detected/);
    });

    it('13. mission with nonexistent dependency reference is rejected', () => {
      const subtasks = [
        createSubtask('T1', ['GHOST_SUBTASK']),
      ];
      const root = taskManager.createTask({ title: 'Ghost Dep Root', isMission: true });
      const plan = createPlan('plan-ghost', subtasks);

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
        });
      }).toThrow(/references non-existent dependency "GHOST_SUBTASK"/);
    });

    it('14. duplicate subtask IDs in mission plan are rejected', () => {
      const subtasks = [
        createSubtask('DUP_ID', []),
        createSubtask('DUP_ID', []),
      ];
      const root = taskManager.createTask({ title: 'Duplicate Root', isMission: true });
      const plan = createPlan('plan-dup', subtasks);

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
        });
      }).toThrow(/Duplicate subtaskId "DUP_ID" encountered/);
    });
  });

  describe('4. Privilege Boundary & Transactional Atomicity (Tests 15-18)', () => {
    it('15. invalid or unbound mission root is rejected', () => {
      const plan = createPlan('plan-orphan', [createSubtask('s1')]);

      // Non-existent root
      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: 'task-non-existent-999',
          plan,
        });
      }).toThrow(/Mission root task not found: task-non-existent-999/);

      // Terminal root cannot accept subtasks
      const completedRoot = taskManager.createTask({
        title: 'Completed Root',
        status: 'completed',
        isMission: true,
      });

      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: completedRoot.taskId,
          plan,
        });
      }).toThrow(/Cannot attach mission subtasks to terminal task/);
    });

    it('16. forged client mission metadata cannot bypass legacy limits on standard createSubtask', () => {
      // A client tries to create a task claiming isMission: true via standard createSubtask
      const parent = taskManager.createTask({
        title: 'Standard Parent',
        isMission: true, // Forged client metadata
      });

      for (let i = 1; i <= 10; i++) {
        taskManager.createSubtask(parent.taskId, { title: `Sub ${i}` });
      }

      // Standard createSubtask MUST still enforce MAX_CHILD_TASKS = 10
      expect(() => {
        taskManager.createSubtask(parent.taskId, { title: 'Sub 11 via standard method' });
      }).toThrow(/Child task limit reached: parent ".*" already has 10 subtasks/);
    });

    it('17. failed subtask insertion rolls back all in-memory and database records', () => {
      const root = taskManager.createTask({ title: 'Rollback Test Root', isMission: true });
      const initialTaskCount = taskManager.listTasks().length;

      const subtasks = [
        createSubtask('valid-1'),
        createSubtask('valid-2'),
      ];
      const plan = createPlan('plan-fail-subtask', subtasks);

      // We inject an override on valid-2 that violates title requirement
      expect(() => {
        taskManager.createMissionSubtasks({
          missionTaskId: root.taskId,
          plan,
          subtaskOverrides: {
            'valid-2': { title: '' }, // Causes validation failure
          },
        });
      }).toThrow(/Subtask "valid-2" validation failed/);

      // Verify in-memory task map rolled back completely
      expect(taskManager.listTasks().length).toBe(initialTaskCount);
      expect(taskManager.getTask(root.taskId)!.subtaskIds).toEqual([]);

      // Verify SQLite database has zero child tasks inserted
      const dbTasks = taskRepo.listTasks().filter((t) => t.parentTaskId === root.taskId);
      expect(dbTasks).toHaveLength(0);
    });

    it('18. failed dependency insertion rolls back all mission records atomically', () => {
      const root = taskManager.createTask({ title: 'Dep Rollback Root', isMission: true });
      const initialTaskCount = taskManager.listTasks().length;

      const subtasks = [
        createSubtask('st-a'),
        createSubtask('st-b', ['st-a']),
      ];
      const plan = createPlan('plan-dep-rollback', subtasks);

      // We temporarily corrupt the DB prepare to simulate a disk/FK failure on dependency insertion
      const rawDb = db.getRawDb();
      const originalPrepare = rawDb.prepare.bind(rawDb);

      (rawDb as any).prepare = (sql: string) => {
        if (sql.includes('INSERT OR IGNORE INTO task_dependencies')) {
          throw new Error('SIMULATED_SQLITE_DEPENDENCY_WRITE_FAILURE');
        }
        return originalPrepare(sql);
      };

      try {
        expect(() => {
          taskManager.createMissionSubtasks({
            missionTaskId: root.taskId,
            plan,
          });
        }).toThrow(/SIMULATED_SQLITE_DEPENDENCY_WRITE_FAILURE/);
      } finally {
        (rawDb as any).prepare = originalPrepare;
      }

      // Verify full rollback: in-memory tasks unchanged
      expect(taskManager.listTasks().length).toBe(initialTaskCount);
      expect(taskManager.getTask(root.taskId)!.subtaskIds).toEqual([]);

      // Verify SQLite tasks: zero child tasks persisted
      const dbTasks = taskRepo.listTasks().filter((t) => t.parentTaskId === root.taskId);
      expect(dbTasks).toHaveLength(0);
    });
  });

  describe('5. Cross-System Compatibility & Persistence (Tests 19-22)', () => {
    it('19. existing TaskRepository queries correctly retrieve mission subtasks and dependencies', () => {
      const root = taskManager.createTask({ title: 'Repo Query Mission', isMission: true });
      const subtasks = [
        createSubtask('Q1', []),
        createSubtask('Q2', ['Q1']),
      ];
      const plan = createPlan('plan-repo-query', subtasks);

      taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      // Query via TaskRepository directly
      const repoRoot = taskRepo.getTask(root.taskId)!;
      expect(repoRoot).toBeDefined();
      expect(repoRoot.isMission).toBe(true);
      expect(repoRoot.planId).toBe('plan-repo-query');
      expect(repoRoot.subtaskIds).toHaveLength(2);

      const allTasks = taskRepo.listTasks();
      const q1 = allTasks.find((t) => t.taskId.endsWith('-Q1'))!;
      const q2 = allTasks.find((t) => t.taskId.endsWith('-Q2'))!;

      expect(q1).toBeDefined();
      expect(q2).toBeDefined();
      expect(q2.dependencyTaskIds).toContain(q1.taskId);
    });

    it('20. task listing and mission metadata remain consistent across storage reload', () => {
      const root = taskManager.createTask({ title: 'Reload Mission', isMission: true });
      const subtasks = [
        createSubtask('R1', []),
        createSubtask('R2', ['R1']),
        createSubtask('R3', ['R2']),
      ];
      const plan = createPlan('plan-reload', subtasks);

      taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      // Create a fresh TaskManager instance pointing to the same storageDir and db
      const reloadedManager = new TaskManager({
        storageDir: testStorageDir,
        db,
        taskRepo,
      });

      const reloadedRoot = reloadedManager.getTask(root.taskId)!;
      expect(reloadedRoot).toBeDefined();
      expect(reloadedRoot.isMission).toBe(true);
      expect(reloadedRoot.subtaskIds).toHaveLength(3);

      const reloadedSubtasks = reloadedManager.listTasks({ parentTaskId: root.taskId });
      expect(reloadedSubtasks).toHaveLength(3);
    });

    it('21. capability key validation continues to work via CapabilityRepository', () => {
      const root = taskManager.createTask({ title: 'Capability Mission', isMission: true });
      const subtask = createSubtask('C1');
      subtask.requiredCapabilities = ['software_development']; // Known capability
      const plan = createPlan('plan-cap', [subtask]);

      const result = taskManager.createMissionSubtasks({
        missionTaskId: root.taskId,
        plan,
      });

      expect(result.subtasks[0].requiredCapabilities).toEqual(['software_development']);
    });

    it('22. existing approval and governance records remain untouched during mission creation', () => {
      // Create a task with pending approval
      const approvalTask = taskManager.createTask({
        title: 'Guarded Task',
        requiresApproval: true,
      });
      const initialApprovals = taskManager.listApprovals();
      expect(initialApprovals.length).toBeGreaterThanOrEqual(1);

      // Create a mission alongside it
      const root = taskManager.createTask({ title: 'Parallel Mission Root', isMission: true });
      const plan = createPlan('plan-governance', [createSubtask('G1')]);
      taskManager.createMissionSubtasks({ missionTaskId: root.taskId, plan });

      // Verify original approval record was not modified or corrupted
      const currentApprovals = taskManager.listApprovals();
      expect(currentApprovals.length).toBe(initialApprovals.length);
      const found = taskManager.getApproval(approvalTask.approvalId!);
      expect(found).toBeDefined();
      expect(found?.status).toBe('pending');
    });
  });
});
