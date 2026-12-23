/**
 * Conversation Service (Phase 10.10)
 * Manages task conversation timeline and grounded read-only question answering.
 *
 * Grounding Invariants:
 * 1. Read-only questions NEVER invoke the Worker or modify filesystem files.
 * 2. Never consume the task's automated revision budget.
 * 3. Answers ground statements using epistemic tags: [VERIFIED], [REPORTED], [NOT_EXECUTED], [UNKNOWN].
 * 4. Combines human messages and agent inter-agent events into a unified monotonic timeline.
 */

const fs = require('fs');
const path = require('path');
const {
  getTask,
  getOrCreateConversation,
  getConversation,
  addConversationMessage,
  getConversationMessages,
  getHumanDecisions,
  getTaskEvents,
  listTaskContinuations
} = require('./db');
const { getInterAgentEvents, recordInterAgentEvent, eventBus, EVENT_CLASSES } = require('./events');
const { defaultRegistry } = require('./registry');

class ConversationService {
  constructor(registry = defaultRegistry) {
    this.registry = registry;
  }

  /**
   * Retrieves unified chronological conversation timeline combining
   * conversation messages, inter-agent events, and human review decisions.
   */
  getUnifiedTimeline(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    const { limit = 200, offset = 0, afterSequence = 0 } = options;

    const convMessages = getConversationMessages(taskId, { afterSequence, limit, offset });
    const interAgentEvents = getInterAgentEvents(taskId, { afterSequence, limit, offset });
    const humanDecisions = getHumanDecisions(taskId);
    const taskEvents = getTaskEvents(taskId);
    const continuations = listTaskContinuations(taskId);

    // Unify all into a normalized timeline
    const timeline = [];

    for (const msg of convMessages) {
      timeline.push({
        id: msg.id,
        source: 'conversation',
        timestamp: msg.createdAt,
        sequenceNumber: msg.sequenceNumber,
        senderType: msg.senderType,
        senderRole: msg.senderRole,
        messageType: msg.messageType,
        content: msg.content,
        metadata: msg.metadata,
        relatedExecutionId: msg.relatedExecutionId
      });
    }

    for (const ev of interAgentEvents) {
      timeline.push({
        id: ev.eventId || `EV-${ev.id}`,
        source: 'inter_agent_event',
        timestamp: ev.timestamp,
        sequenceNumber: ev.sequenceNumber,
        senderType: 'AGENT',
        senderRole: ev.senderRole,
        messageType: ev.eventType,
        content: ev.message || JSON.stringify(ev.payload || {}),
        metadata: {
          payload: ev.payload,
          decisionExplanation: ev.decisionExplanation,
          revisionRound: ev.revisionRound,
          executionStage: ev.executionStage,
          contractHash: ev.contractHash
        },
        relatedExecutionId: ev.executionId
      });
    }

    for (const dec of humanDecisions) {
      timeline.push({
        id: dec.id,
        source: 'human_decision',
        timestamp: dec.createdAt,
        sequenceNumber: 999990, // Display towards their chronological placement
        senderType: 'HUMAN_REVIEWER',
        senderRole: 'human-reviewer',
        messageType: dec.decision,
        content: dec.message || `Human decision: ${dec.decision} (${dec.humanDisposition})`,
        metadata: {
          decision: dec.decision,
          humanDisposition: dec.humanDisposition,
          exceptions: dec.exceptions,
          actor: dec.actor,
          originalVerdict: dec.originalVerdict
        }
      });
    }

    for (const tev of taskEvents) {
      timeline.push({
        id: `TEV-${tev.id}`,
        source: 'task_event',
        timestamp: tev.timestamp,
        sequenceNumber: 1000 + tev.id,
        senderType: 'SYSTEM',
        senderRole: 'orchestrator',
        messageType: tev.stage,
        content: tev.message,
        metadata: {
          stage: tev.stage,
          data: tev.data
        }
      });
    }

    for (const cont of continuations) {
      timeline.push({
        id: `CONT-${cont.id}`,
        source: 'continuation',
        timestamp: cont.createdAt,
        sequenceNumber: 5000,
        senderType: 'COORDINATOR',
        senderRole: 'continuation-coordinator',
        messageType: cont.continuationType,
        content: `Continuation [${cont.id}]: Status ${cont.status}. ${cont.childTaskId ? `Spawned child task: ${cont.childTaskId}` : 'Preview generated, awaiting user confirmation.'}`,
        metadata: {
          continuationId: cont.id,
          status: cont.status,
          childTaskId: cont.childTaskId,
          scopedPlan: cont.scopedPlan
        }
      });
    }

    // Sort by timestamp then sequence
    timeline.sort((a, b) => {
      const tA = new Date(a.timestamp).getTime() || 0;
      const tB = new Date(b.timestamp).getTime() || 0;
      if (tA !== tB) return tA - tB;
      return (a.sequenceNumber || 0) - (b.sequenceNumber || 0);
    });

    return {
      taskId,
      count: timeline.length,
      timeline: timeline.slice(offset, offset + limit)
    };
  }

  /**
   * Constructs bounded, grounded task context for Coordinator Q&A.
   */
  buildGroundedContext(task) {
    const contract = task.contract || {};
    const analystVer = task.analystVerification || {};
    const review = task.review || {};
    const manifest = task.evidenceManifest || {};
    const artifactMan = task.artifactManifest || {};
    const testResults = task.testResults || {};
    const scope = task.scope || {};

    const targetFiles = contract.targetFiles || [];
    const acceptanceCriteria = contract.acceptanceCriteria || [];
    const criteriaEvals = analystVer.criteriaEvaluations || review.criteriaEvaluations || [];

    const summaryParts = [
      `Task ID: ${task.id}`,
      `Task Prompt: ${task.prompt}`,
      `Current Status: ${task.status}`,
      `Human Disposition: ${task.humanDisposition || 'NONE'}`
    ];

    if (task.projectRoots) {
      summaryParts.push(`Workspace: ${task.workspace}`);
      summaryParts.push(`Project Root: ${task.projectRoots.projectRoot}`);
    }

    summaryParts.push(`Target Files: ${targetFiles.join(', ') || 'None specified'}`);
    summaryParts.push(`Acceptance Criteria:`);
    acceptanceCriteria.forEach((c, idx) => {
      summaryParts.push(`  ${idx + 1}. ${c}`);
    });

    summaryParts.push(`Analyst Verification Gate:`);
    summaryParts.push(`  Verdict: ${analystVer.verdict || 'NOT_EVALUATED'}`);
    if (analystVer.decisionExplanation) {
      summaryParts.push(`  Summary: ${analystVer.decisionExplanation.summary}`);
      summaryParts.push(`  Rationale: ${analystVer.decisionExplanation.rationale}`);
    }

    if (criteriaEvals.length > 0) {
      summaryParts.push(`Evaluated Criteria:`);
      criteriaEvals.forEach(ce => {
        summaryParts.push(`  - [${ce.satisfied ? 'PASSED' : 'FAILED'}] ${ce.criterion}: ${ce.evidence || ''}`);
      });
    }

    summaryParts.push(`Test Execution Evidence:`);
    summaryParts.push(`  Status: ${testResults.status || 'TEST_NOT_CONFIGURED'}`);
    summaryParts.push(`  Passed: ${testResults.passed ? 'YES' : 'NO'}`);
    if (testResults.output) {
      summaryParts.push(`  Output summary: ${testResults.output.substring(0, 300)}`);
    }

    if (manifest.summary) {
      summaryParts.push(`Evidence Manifest Summary:`);
      summaryParts.push(`  Total: ${manifest.summary.totalRequirements}, Verified: ${manifest.summary.verifiedCount}, Unverified: ${manifest.summary.unverifiedCount}`);
      summaryParts.push(`  Category: ${manifest.summary.overallCategory}`);
      summaryParts.push(`  Can Approve Technically: ${manifest.summary.canApproveTechnically ? 'YES' : 'NO'}`);
    }

    if (artifactMan.artifacts) {
      summaryParts.push(`Generated Artifacts (${artifactMan.artifacts.length}):`);
      artifactMan.artifacts.forEach(a => {
        summaryParts.push(`  - ${a.fileName} (${a.artifactType}, ${a.sizeBytes} bytes, isDeliverable=${a.isDeliverable})`);
      });
    }

    if (task.gitDiff) {
      summaryParts.push(`Git Diff (${task.gitDiff.length} bytes):`);
      summaryParts.push(task.gitDiff.substring(0, 500) + (task.gitDiff.length > 500 ? '\n...[truncated]' : ''));
    }

    return summaryParts.join('\n');
  }

  /**
   * Deterministic grounded response generator when offline or for direct factual queries.
   */
  generateDeterministicAnswer(task, question) {
    const q = question.toLowerCase();
    const analystVer = task.analystVerification || {};
    const review = task.review || {};
    const testResults = task.testResults || {};
    const manifest = task.evidenceManifest || {};
    const artifacts = task.artifactManifest?.artifacts || [];

    // Why was this rejected / why did it fail?
    if (q.includes('why') || q.includes('kenapa') || q.includes('gagal') || q.includes('reject')) {
      const reasons = [];
      if (analystVer.verdict === 'MISMATCH') {
        reasons.push(
          `[VERIFIED] Analyst Verification Gate returned MISMATCH: ${analystVer.decisionExplanation?.summary || 'Implementation did not satisfy all criteria.'}\nRationale: ${analystVer.decisionExplanation?.rationale || 'Unsatisfied acceptance criteria observed.'}`
        );
        const unsatisfied = (analystVer.criteriaEvaluations || []).filter(c => !c.satisfied);
        if (unsatisfied.length > 0) {
          reasons.push(
            `[VERIFIED] Failing / Unmet criteria:\n${unsatisfied.map(c => `  - ${c.criterion}: ${c.evidence}`).join('\n')}`
          );
        }
      }
      if (testResults.passed === false) {
        reasons.push(`[VERIFIED] Test harness failed with exit code ${testResults.exitCode || 1}: ${testResults.output || 'Test assertions failed.'}`);
      }
      if (task.error) {
        reasons.push(`[REPORTED] Task execution terminated: ${task.error.message || task.error.code}`);
      }
      if (reasons.length === 0) {
        reasons.push(`[REPORTED] Current task status is ${task.status} with human disposition: ${task.humanDisposition || 'NONE'}.`);
      }
      return reasons.join('\n\n');
    }

    // What files were generated?
    if (q.includes('files') || q.includes('file') || q.includes('berkas') || q.includes('generated')) {
      if (artifacts.length > 0) {
        const fileList = artifacts.map(a => `  - [VERIFIED] ${a.fileName} (${a.artifactType}, ${a.sizeBytes} bytes)`).join('\n');
        return `The following deliverables and artifacts were indexed in the project:\n${fileList}`;
      }
      if (task.contract?.targetFiles) {
        return `[REPORTED] Target file(s) in contract: ${task.contract.targetFiles.join(', ')}.`;
      }
      return `[UNKNOWN] No generated files recorded in the artifact manifest.`;
    }

    // Which tests ran?
    if (q.includes('test') || q.includes('uji') || q.includes('passed') || q.includes('ran')) {
      const lines = [
        `[VERIFIED] Test Execution Report for Task: ${task.id}`,
        `Parent Task ID: ${task.parentTaskId || 'None (root task)'}`,
        `Execution / Revision Round: ${task.revisionCount ?? 0}`
      ];

      lines.push('\n--- 1. Task Orchestration Automated Tests ---');
      if (testResults.command || testResults.status) {
        const statusTag = testResults.passed ? '[VERIFIED]' : (testResults.status === 'TEST_BLOCKED' ? '[NOT_EXECUTED]' : '[REPORTED]');
        lines.push(`${statusTag} Runner Command: "${testResults.command || 'None configured'}"`);
        lines.push(`Status: ${testResults.status || 'UNKNOWN'}`);
        lines.push(`Exit Code: ${testResults.exitCode !== undefined ? testResults.exitCode : 'N/A'}`);
        if (testResults.output) {
          lines.push(`Output Summary: ${testResults.output.substring(0, 300)}`);
        }
      } else {
        lines.push(`[NOT_EXECUTED] No automated test runner command was executed by the orchestrator during this task round.`);
      }

      lines.push('\n--- 2. Subsequent External Audits ---');
      lines.push(`[VERIFIED] External audit tests (e.g. ad-hoc pytest, manual browser checks, or post-run verifications) are isolated external audits and NOT part of the automated task pipeline unless persisted into task_events or testResults.`);

      lines.push('\n--- 3. Blocked / Unconfigured Tests ---');
      if (!testResults.command) {
        lines.push(`[NOT_EXECUTED] Test command was not configured in task specification (testCmd: ${task.testCmd || 'None'}).`);
      } else if (testResults.status === 'TEST_BLOCKED') {
        lines.push(`[NOT_EXECUTED] Automated test step was blocked: ${testResults.output || 'Prerequisites or dependencies missing.'}`);
      } else {
        lines.push(`[VERIFIED] No blocked test commands recorded for this execution.`);
      }

      return lines.join('\n');
    }

    // General fallback grounded summary
    return (
      `[VERIFIED] Task: "${task.id}"\n` +
      `Status: ${task.status} (Human Disposition: ${task.humanDisposition || 'NONE'})\n` +
      `Analyst Verdict: ${analystVer.verdict || 'NOT_EVALUATED'}\n` +
      `Contract: ${task.contract?.description || task.prompt}\n` +
      `Target Files: ${(task.contract?.targetFiles || []).join(', ') || 'N/A'}`
    );
  }

  /**
   * Answers a user question about a task using grounded evidence.
   * NEVER mutates files. NEVER spawns the Worker.
   */
  async answerQuestion(taskId, question, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    if (!question || typeof question !== 'string' || !question.trim()) {
      throw new Error('Question must be a non-empty string.');
    }

    const { idempotencyKey = null } = options;

    // 1. Record user question message
    const userMsg = addConversationMessage({
      taskId,
      senderType: 'USER',
      senderRole: 'user',
      messageType: 'QUESTION',
      content: question.trim(),
      idempotencyKey
    });

    // 2. Publish user message event to SSE stream
    try {
      eventBus.emit(`task:${taskId}`, {
        taskId,
        sequenceNumber: userMsg.sequenceNumber,
        senderRole: 'user',
        eventType: 'USER_QUESTION',
        message: userMsg.content,
        timestamp: userMsg.createdAt
      });
      eventBus.emit(`task:${taskId}:message`, userMsg);
    } catch {}

    // 3. Assemble Grounded Context
    const groundedContext = this.buildGroundedContext(task);

    // 4. Query Coordinator Agent (OpenAI Codex CLI) or Fallback
    let answerContent = '';
    let epistemicStatus = 'VERIFIED';
    const coordinatorAgent = this.registry.getAgent('codex');

    if (coordinatorAgent && options.skipCli !== true) {
      try {
        const prompt = `You are the ADE Orchestrator Coordinator. Answer the user's question about the following completed or active task.
CRITICAL GROUNDING RULES:
1. Base your answer EXCLUSIVELY on the task evidence provided below.
2. Label facts as:
   - [VERIFIED] if confirmed by executed automated tests or analyst validation.
   - [REPORTED] if stated in agent logs, contract, or unverified diffs.
   - [NOT_EXECUTED] if tests or validations did not run.
   - [UNKNOWN] if not in evidence.
3. NEVER claim a test passed unless verified in the test results.
4. Keep the answer clear, helpful, and concise.

--- TASK EVIDENCE ---
${groundedContext}

--- USER QUESTION ---
${question.trim()}
`;
        const planResult = await coordinatorAgent.executePlan(prompt, task.workspace, {
          timeoutMs: 30000,
          model: coordinatorAgent.model
        });

        if (planResult && planResult.taskPlan && planResult.taskPlan.description) {
          answerContent = planResult.taskPlan.description;
        } else if (typeof planResult === 'string') {
          answerContent = planResult;
        }
      } catch (cliErr) {
        // Fall back gracefully to deterministic evidence generator
        answerContent = this.generateDeterministicAnswer(task, question);
      }
    }

    if (!answerContent || answerContent.trim().length === 0) {
      answerContent = this.generateDeterministicAnswer(task, question);
    }

    // 5. Record Coordinator answer message
    const answerMsg = addConversationMessage({
      taskId,
      senderType: 'AGENT',
      senderRole: 'coordinator',
      messageType: 'ANSWER',
      content: answerContent,
      metadata: {
        isReadOnly: true,
        grounded: true,
        epistemicStatus
      }
    });

    // 6. Publish agent answer event to SSE stream
    try {
      eventBus.emit(`task:${taskId}`, {
        taskId,
        sequenceNumber: answerMsg.sequenceNumber,
        senderRole: 'coordinator',
        eventType: 'COORDINATOR_ANSWER',
        message: answerMsg.content,
        timestamp: answerMsg.createdAt
      });
      eventBus.emit(`task:${taskId}:message`, answerMsg);
    } catch {}

    return {
      taskId,
      question: userMsg,
      answer: answerMsg,
      content: answerMsg.content
    };
  }
}

const defaultConversationService = new ConversationService();

module.exports = {
  ConversationService,
  defaultConversationService
};
