'use strict';

/**
 * Phase 10.12 Milestone Coordinator
 * Coordinates milestone decomposition, dependency progression,
 * worker context scoping, and milestone-level validation evidence.
 */

const fs = require('fs');
const path = require('path');
const db = require('../db');
const { MILESTONE_STATES, canTransitionMilestone, createMilestoneDefinition } = require('./model');
const { isOrchestrationGovernanceFile } = require('../contract');

/**
 * Extracts structured milestones from natural language implementation instructions if present.
 */
function extractMilestonesFromInstructions(instructions, contract, taskId) {
  if (!instructions || typeof instructions !== 'string') return [];

  const regex = /(?:^|\n)(?:M(\d+)|Milestone\s*(\d+))[\s:—–-]+([^\n]+)([\s\S]*?)(?=(?:\n(?:M\d+|Milestone\s*\d+)[\s:—–-])|$)/gi;
  const sections = [];
  let match;
  while ((match = regex.exec(instructions)) !== null) {
    const seq = parseInt(match[1] || match[2], 10);
    const title = (match[3] || '').trim();
    const body = (match[4] || '').trim();
    sections.push({ seq, title, body });
  }

  if (sections.length < 2) return [];

  // Filter application deliverables from contract
  const allTargetFiles = (contract?.targetFiles || []).filter(f => !isOrchestrationGovernanceFile(f));
  const created = [];
  let prevId = null;

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const msId = `MS-${taskId}-${s.seq || (i + 1)}`;
    const deps = prevId ? [prevId] : [];

    // Associate target files mentioned in section text
    const fullSectionText = `${s.title} ${s.body}`.toLowerCase();
    let relevantDeliverables = allTargetFiles.filter(tf => {
      const base = path.basename(tf).toLowerCase();
      return fullSectionText.includes(base) || fullSectionText.includes(tf.toLowerCase());
    });

    // If no specific file matched or this is an application milestone, distribute or share
    if (relevantDeliverables.length === 0) {
      relevantDeliverables = i === 0 ? allTargetFiles : (created[0]?.requiredDeliverables || allTargetFiles);
    }

    // Filter acceptance criteria
    const criteria = (contract?.acceptanceCriteria || []).filter(c => {
      const lower = c.toLowerCase();
      return !isOrchestrationGovernanceFile(c) && (
        fullSectionText.includes(lower.substring(0, 20)) ||
        relevantDeliverables.some(tf => lower.includes(path.basename(tf).toLowerCase()))
      );
    });

    const milestoneDef = {
      id: msId,
      taskId,
      sequenceOrder: s.seq || (i + 1),
      dependencies: deps,
      objective: s.title || `Milestone ${s.seq || (i + 1)}`,
      instructionBody: s.body,
      requiredDeliverables: relevantDeliverables,
      allowedFiles: contract?.allowedModifications ? contract.allowedModifications.filter(f => !isOrchestrationGovernanceFile(f)) : relevantDeliverables,
      acceptanceCriteria: criteria.length > 0 ? criteria : contract?.acceptanceCriteria || [],
      executionBudget: {},
      status: i === 0 ? MILESTONE_STATES.READY : MILESTONE_STATES.PENDING
    };

    created.push(milestoneDef);
    prevId = msId;
  }

  return created;
}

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
      // Multi-milestone workflow from structured plan
      // Map raw milestone IDs to task-scoped unique IDs to prevent cross-task collisions
      const idMap = new Map();
      for (let i = 0; i < rawMilestones.length; i++) {
        const item = rawMilestones[i];
        const rawId = item.id || `MS-${i + 1}`;
        const scopedId = (item.id && item.id.includes(task.id))
          ? item.id
          : `MS-${task.id}-${item.sequenceOrder || (i + 1)}`;
        idMap.set(rawId, scopedId);
      }

      let prevId = null;
      for (let i = 0; i < rawMilestones.length; i++) {
        const item = rawMilestones[i];
        const seq = item.sequenceOrder || (i + 1);
        const rawId = item.id || `MS-${seq}`;
        const msId = idMap.get(rawId) || `MS-${task.id}-${seq}`;

        let deps = [];
        if (item.dependencies && Array.isArray(item.dependencies) && item.dependencies.length > 0) {
          deps = item.dependencies.map(d => idMap.get(d) || d);
        } else if (prevId) {
          deps = [prevId];
        }

        const rawDeliverables = item.requiredDeliverables || item.targetFiles || (item.targetFile ? [item.targetFile] : []);
        const deliverables = rawDeliverables.filter(f => !isOrchestrationGovernanceFile(f));
        const allowed = (item.allowedFiles || deliverables || contract?.allowedModifications || []).filter(f => !isOrchestrationGovernanceFile(f));
        const criteria = (item.acceptanceCriteria || []).filter(c => !isOrchestrationGovernanceFile(c));

        const def = createMilestoneDefinition({
          id: msId,
          taskId: task.id,
          sequenceOrder: seq,
          dependencies: deps,
          objective: item.objective || item.taskDescription || item.title || `Milestone ${seq}`,
          requiredDeliverables: deliverables.length > 0 ? deliverables : (contract?.targetFiles || []).filter(f => !isOrchestrationGovernanceFile(f)),
          allowedFiles: allowed.length > 0 ? allowed : deliverables,
          acceptanceCriteria: criteria.length > 0 ? criteria : contract?.acceptanceCriteria || [],
          executionBudget: item.executionBudget || {},
          status: i === 0 ? MILESTONE_STATES.READY : MILESTONE_STATES.PENDING
        });

        const created = db.createTaskMilestone(def);
        createdMilestones.push(created);
        prevId = msId;
      }
    } else {
      // Check if implementation instructions contain distinct milestones
      const instructions = plan?.implementationInstructions || contract?.implementationInstructions || '';
      const parsedMilestones = extractMilestonesFromInstructions(instructions, contract, task.id);

      if (parsedMilestones.length > 1) {
        for (const item of parsedMilestones) {
          const def = createMilestoneDefinition(item);
          const created = db.createTaskMilestone(def);
          createdMilestones.push(created);
        }
      } else {
        // Single milestone workflow (e.g. single HTML landing page, bug fix)
        const rawTargetFiles = contract?.targetFiles || (plan?.targetFile ? [plan.targetFile] : []);
        const targetFiles = rawTargetFiles.filter(f => !isOrchestrationGovernanceFile(f));
        const allowed = (contract?.allowedModifications || targetFiles).filter(f => !isOrchestrationGovernanceFile(f));
        const criteria = (contract?.acceptanceCriteria || plan?.acceptanceCriteria || []).filter(c => !isOrchestrationGovernanceFile(c));

        const def = createMilestoneDefinition({
          id: `MS-${task.id}-1`,
          taskId: task.id,
          sequenceOrder: 1,
          dependencies: [],
          objective: plan?.taskDescription || task.prompt || 'Execute Task Deliverables',
          requiredDeliverables: targetFiles.length > 0 ? targetFiles : rawTargetFiles,
          allowedFiles: allowed.length > 0 ? allowed : targetFiles,
          acceptanceCriteria: criteria,
          executionBudget: {
            timeoutMs: task.durationMs || 180000
          },
          status: MILESTONE_STATES.READY
        });

        const created = db.createTaskMilestone(def);
        createdMilestones.push(created);
      }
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

    const missingDeliverables = (milestone.requiredDeliverables || []).filter(
      d => task?.workspace && !fs.existsSync(path.resolve(task.workspace, d))
    );

    let initializationNotice = '';
    if (missingDeliverables.length > 0) {
      initializationNotice = `\n\nWORKSPACE INITIALIZATION NOTICE:\nThe following target deliverable(s) do NOT exist on disk yet:\n${missingDeliverables.map(d => `- ${d}`).join('\n')}\nDirectly CREATE these required file(s) with their complete implementation using your file creation tool.\nDo NOT attempt to read, view, or check non-existent files before creating them.`;
    }

    const milestoneInstructions = milestone.instructionBody
      ? `MILESTONE INSTRUCTIONS:\n${milestone.instructionBody}`
      : (contract?.implementationInstructions || task.prompt);

    const scopedPrompt = `### ACTIVE MILESTONE [${milestone.sequenceOrder}]: ${milestone.objective}

${milestoneInstructions}
${deliverablesText}
${allowedFilesText}
${criteriaText}
${contextSummary}
${initializationNotice}

CRITICAL RULES:
- Work ONLY on the deliverables and criteria assigned to this milestone.
- Directly implement files using file creation/edit tools. Do NOT run shell commands or test runners in terminal.
- Do NOT create or edit internal orchestrator files (checkpoints.json, analyst-verification.json, qa-review.json, evidence-manifest.json). ADE Orchestrator automatically tracks verification and checkpoints.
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

  /**
   * Verifies that the required deliverables for a milestone exist on disk and are non-empty.
   */
  static verifyMilestoneDeliverables(milestone, workspaceRoot) {
    if (!milestone || !workspaceRoot) {
      return { passed: false, missingFiles: [], existingFiles: [], error: 'Invalid milestone or workspaceRoot' };
    }
    const required = milestone.requiredDeliverables || [];
    if (required.length === 0) {
      return { passed: true, missingFiles: [], existingFiles: [], details: 'No required deliverables specified for milestone.' };
    }

    const missingFiles = [];
    const existingFiles = [];
    for (const relPath of required) {
      const fullPath = path.resolve(workspaceRoot, relPath);
      if (!fs.existsSync(fullPath)) {
        missingFiles.push(relPath);
      } else {
        try {
          const stats = fs.statSync(fullPath);
          if (stats.size === 0) {
            missingFiles.push(`${relPath} (0 bytes)`);
          } else {
            existingFiles.push(relPath);
          }
        } catch {
          missingFiles.push(relPath);
        }
      }
    }

    const passed = missingFiles.length === 0;
    return {
      passed,
      missingFiles,
      existingFiles,
      error: passed ? null : `Required deliverables missing or empty on disk: ${missingFiles.join(', ')}`
    };
  }

  /**
   * Retrieves all milestones for a given task ID.
   */
  static getTaskMilestones(taskId) {
    return db.listTaskMilestones(taskId);
  }

  /**
   * Updates milestone progress in SQLite.
   */
  static updateMilestoneProgress(milestoneId, updates) {
    return db.updateTaskMilestone(milestoneId, updates);
  }
}

MilestoneCoordinator.MILESTONE_STATES = MILESTONE_STATES;

module.exports = MilestoneCoordinator;
