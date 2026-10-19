'use strict';

/**
 * Phase 10.12 Milestone Coordinator
 * Coordinates milestone decomposition, dependency progression,
 * worker context scoping, and milestone-level validation evidence.
 */

const db = require('../db');
const { MILESTONE_STATES, canTransitionMilestone, createMilestoneDefinition } = require('./model');

class MilestoneCoordinator {
  /**
   * Decomposes a planned task and its contract into milestone records.
   * Small single-goal tasks cleanly receive a single milestone.
   * Multi-stage tasks receive distinct sequential/dependent milestones.
   */
  static decomposeTaskIntoMilestones(task, plan, contract) {
    if (!task || !task.id) {
      throw new Error('Task is required for milestone decomposition.');
    }

    // Check if existing milestones exist
    const existing = db.listTaskMilestones(task.id);
    if (existing && existing.length > 0) {
      return existing;
    }

    const rawMilestones = plan?.milestones || contract?.milestones;
    const createdMilestones = [];

    if (Array.isArray(rawMilestones) && rawMilestones.length > 0) {
      // Multi-milestone workflow
      let prevId = null;
      for (let i = 0; i < rawMilestones.length; i++) {
        const item = rawMilestones[i];
        const msId = item.id || `MS-${task.id}-${i + 1}`;
        const seq = item.sequenceOrder || (i + 1);
        const deps = item.dependencies && Array.isArray(item.dependencies)
          ? item.dependencies
          : (prevId ? [prevId] : []);

        const deliverables = item.requiredDeliverables || item.targetFiles || (item.targetFile ? [item.targetFile] : []);
        const allowed = item.allowedFiles || deliverables || contract?.allowedModifications || [];
        const criteria = item.acceptanceCriteria || [];

        const def = createMilestoneDefinition({
          id: msId,
          taskId: task.id,
          sequenceOrder: seq,
          dependencies: deps,
          objective: item.objective || item.taskDescription || item.title || `Milestone ${seq}`,
          requiredDeliverables: deliverables,
          allowedFiles: allowed,
          acceptanceCriteria: criteria,
          executionBudget: item.executionBudget || {},
          status: i === 0 ? MILESTONE_STATES.READY : MILESTONE_STATES.PENDING
        });

        const created = db.createTaskMilestone(def);
        createdMilestones.push(created);
        prevId = msId;
      }
    } else {
      // Single milestone workflow (e.g. single HTML landing page, bug fix)
      const targetFiles = contract?.targetFiles || (plan?.targetFile ? [plan.targetFile] : []);
      const allowed = contract?.allowedModifications || targetFiles;
      const criteria = contract?.acceptanceCriteria || plan?.acceptanceCriteria || [];

      const def = createMilestoneDefinition({
        id: `MS-${task.id}-1`,
        taskId: task.id,
        sequenceOrder: 1,
        dependencies: [],
        objective: plan?.taskDescription || task.prompt || 'Execute Task Deliverables',
        requiredDeliverables: targetFiles,
        allowedFiles: allowed,
        acceptanceCriteria: criteria,
        executionBudget: {
          timeoutMs: task.durationMs || 180000
        },
        status: MILESTONE_STATES.READY
      });

      const created = db.createTaskMilestone(def);
      createdMilestones.push(created);
    }

    // Set active milestone on task
    if (createdMilestones.length > 0) {
      db.upsertTask({
        id: task.id,
        activeMilestoneId: createdMilestones[0].id
      });
    }

    return createdMilestones;
  }

  /**
   * Resolves the next milestone ready for execution.
   * Returns null if all milestones are PASSED or SKIPPED.
   */
  static resolveNextMilestone(taskId) {
    const milestones = db.listTaskMilestones(taskId);
    if (!milestones || milestones.length === 0) return null;

    const passedIds = new Set(
      milestones.filter(m => m.status === MILESTONE_STATES.PASSED || m.status === MILESTONE_STATES.SKIPPED).map(m => m.id)
    );

    for (const m of milestones) {
      if (m.status === MILESTONE_STATES.PASSED || m.status === MILESTONE_STATES.SKIPPED) {
        continue;
      }

      // Check dependencies
      const depsSatisfied = (m.dependencies || []).every(depId => passedIds.has(depId));
      if (!depsSatisfied) {
        if (m.status !== MILESTONE_STATES.BLOCKED) {
          db.updateTaskMilestone(m.id, { status: MILESTONE_STATES.BLOCKED });
        }
        continue;
      }

      // Dependencies satisfied: transition to READY if PENDING or BLOCKED
      if (m.status === MILESTONE_STATES.PENDING || m.status === MILESTONE_STATES.BLOCKED) {
        db.updateTaskMilestone(m.id, { status: MILESTONE_STATES.READY });
        m.status = MILESTONE_STATES.READY;
      }

      // Found the active ready milestone
      db.upsertTask({
        id: taskId,
        activeMilestoneId: m.id
      });
      return m;
    }

    return null; // All milestones finished
  }

  /**
   * Builds an isolated, scoped worker context for the current milestone.
   */
  static buildScopedWorkerContext(task, milestone, contract, allMilestones = []) {
    const milestonesList = task?.id ? db.listTaskMilestones(task.id) : allMilestones;
    const previousPassed = milestonesList.filter(
      m => m.status === MILESTONE_STATES.PASSED && m.id !== milestone.id
    );

    let contextSummary = '';
    if (previousPassed.length > 0) {
      contextSummary = '\n\nPREVIOUS COMPLETED MILESTONES (DO NOT REDO OR OVERWRITE):\n' +
        previousPassed.map(p => `- ${p.objective} (Deliverables: ${p.requiredDeliverables.join(', ')})`).join('\n');
    }

    const deliverablesText = milestone.requiredDeliverables.length > 0
      ? `\nREQUIRED TARGET DELIVERABLES FOR THIS MILESTONE:\n${milestone.requiredDeliverables.map(d => `- ${d}`).join('\n')}`
      : '';

    const allowedFilesText = milestone.allowedFiles.length > 0
      ? `\nALLOWED FILES TO MODIFY (CONFINEMENT):\n${milestone.allowedFiles.map(a => `- ${a}`).join('\n')}`
      : '';

    const criteriaText = milestone.acceptanceCriteria.length > 0
      ? `\nACCEPTANCE CRITERIA FOR THIS MILESTONE:\n${milestone.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
      : '';

    const scopedPrompt = `### ACTIVE MILESTONE [${milestone.sequenceOrder}]: ${milestone.objective}

${contract?.implementationInstructions || task.prompt}
${deliverablesText}
${allowedFilesText}
${criteriaText}
${contextSummary}

CRITICAL RULES:
- Work ONLY on the deliverables and criteria assigned to this milestone.
- Do NOT modify files outside the allowed modifications list.
- Conclude immediately once the files for this milestone have been created or updated.`;

    return {
      milestoneId: milestone.id,
      sequenceOrder: milestone.sequenceOrder,
      scopedPrompt,
      targetFiles: milestone.requiredDeliverables,
      allowedFiles: milestone.allowedFiles,
      acceptanceCriteria: milestone.acceptanceCriteria,
      budget: milestone.executionBudget
    };
  }

  /**
   * Updates milestone status to RUNNING.
   */
  static markMilestoneRunning(milestoneId) {
    return db.updateTaskMilestone(milestoneId, {
      status: MILESTONE_STATES.RUNNING,
      startedAt: new Date().toISOString()
    });
  }

  /**
   * Updates milestone status to VERIFYING.
   */
  static markMilestoneVerifying(milestoneId) {
    return db.updateTaskMilestone(milestoneId, {
      status: MILESTONE_STATES.VERIFYING
    });
  }

  /**
   * Records successful verification of a milestone.
   */
  static markMilestonePassed(milestoneId, validationRun = null, checkpointId = null) {
    return db.updateTaskMilestone(milestoneId, {
      status: MILESTONE_STATES.PASSED,
      validationEvidence: validationRun,
      checkpointId: checkpointId || null,
      completedAt: new Date().toISOString()
    });
  }

  /**
   * Records failure of a milestone.
   */
  static markMilestoneFailed(milestoneId, failureReason = null, currentAttemptCount = 0) {
    return db.updateTaskMilestone(milestoneId, {
      status: MILESTONE_STATES.FAILED,
      failureReason,
      attemptCount: currentAttemptCount + 1
    });
  }

  /**
   * Resets a failed milestone to READY for autonomous or manual retry.
   */
  static resetMilestoneForRetry(milestoneId) {
    return db.updateTaskMilestone(milestoneId, {
      status: MILESTONE_STATES.READY,
      failureReason: null
    });
  }
}

module.exports = MilestoneCoordinator;
