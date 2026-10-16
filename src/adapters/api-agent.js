/**
 * API Agent Adapter Module
 * Connects standard REST/API LLM models (OpenAI, Gemini, Anthropic, Local) into the orchestration framework.
 * Supports Orchestrator, System Analyst, and QA Reviewer roles.
 * Rejects implementation worker role if tool-execution capabilities are absent.
 */

const { BaseAgentAdapter, UnsupportedRoleError } = require('./base');
const { completeChat, testConnection } = require('../providers/client');
const { extractJSON } = require('../process');
const { validateTargetPath } = require('../security');

class ApiAgentAdapter extends BaseAgentAdapter {
  constructor(options = {}) {
    const roleCaps = options.role_capabilities
      ? (typeof options.role_capabilities === 'string' ? JSON.parse(options.role_capabilities) : options.role_capabilities)
      : ['analyst', 'reviewer'];

    const caps = options.capabilities
      ? (typeof options.capabilities === 'string' ? JSON.parse(options.capabilities) : options.capabilities)
      : ['planning', 'analysis', 'review'];

    super({
      id: options.id || options.agent_id || 'api_agent',
      name: options.name || 'API LLM Agent',
      provider: options.provider ? (options.provider.name || options.provider.provider_type) : (options.provider_type || 'API'),
      model: options.model || options.model_id || 'default',
      capabilities: caps,
      supportedRoles: roleCaps,
      description: options.description || 'API-connected language model adapter for analysis and QA review.'
    });

    this.providerObj = options.provider || null;
    this.providerId = options.provider_id || (options.provider ? options.provider.id : null);
    this.hasCodingTools = caps.includes('coding') || caps.includes('tool-execution');
  }

  setProvider(provider) {
    this.providerObj = provider;
    this.providerId = provider.id;
  }

  async checkReadiness() {
    if (!this.providerObj) {
      return {
        ready: false,
        reason: `Provider record "${this.providerId}" not found for agent ${this.id}.`
      };
    }

    try {
      const result = await testConnection(this.providerObj);
      return {
        ready: result.success,
        model: this.model,
        version: this.model,
        authReady: result.success,
        reason: result.message,
        latencyMs: result.latencyMs
      };
    } catch (err) {
      return {
        ready: false,
        model: this.model,
        authReady: false,
        reason: `Readiness check failed: ${err.message}`
      };
    }
  }

  async executePlan(taskPrompt, workspacePath, options = {}) {
    if (!this.supportsRole('analyst')) {
      throw new UnsupportedRoleError(this.id, 'analyst', 'This API agent is not configured for the analyst role.');
    }

    const systemPrompt = `You are a Senior System Analyst and Software Architect.
Your task is to analyze software requirements and create an exact, structured task contract.
Return ONLY a valid JSON object matching this schema:
{
  "taskId": "TASK-${Date.now()}",
  "targetFile": "relative/path/to/target/file.js",
  "taskDescription": "Precise description of the task",
  "acceptanceCriteria": [
    "Specific verifiable criterion 1",
    "Specific verifiable criterion 2"
  ],
  "implementationInstructions": "Step-by-step guidance for the implementation worker"
}`;

    const userPrompt = `Workspace: ${workspacePath}\nTask Requirements: ${taskPrompt}`;

    const result = await completeChat({
      provider: this.providerObj,
      modelId: this.model,
      systemPrompt,
      userPrompt,
      temperature: 0.2
    });

    const parsedPlan = extractJSON(result.content);
    if (!parsedPlan.targetFile || !parsedPlan.acceptanceCriteria) {
      throw new Error('API agent returned malformed task contract: missing targetFile or acceptanceCriteria.');
    }

    const validatedTargetFile = validateTargetPath(workspacePath, parsedPlan.targetFile);

    return {
      taskPlan: parsedPlan,
      validatedTargetFile,
      rawResult: {
        stdout: result.content,
        stderr: '',
        code: 0,
        durationMs: result.durationMs
      }
    };
  }

  async executeWork(taskPlan, workspacePath, validatedTargetFile, options = {}) {
    if (!this.hasCodingTools || !this.supportsRole('implementer')) {
      throw new UnsupportedRoleError(
        this.id,
        'implementer',
        'API agent does not have coding tool execution support. Implementation role requires a tool-capable CLI worker (e.g., Antigravity CLI).'
      );
    }
    throw new UnsupportedRoleError(this.id, 'implementer', 'Work execution not implemented for pure API agent without sandbox tool harnesses.');
  }

  async executeReview(taskPlan, gitDiff, workspacePath, options = {}) {
    if (!this.supportsRole('reviewer')) {
      throw new UnsupportedRoleError(this.id, 'reviewer', 'This API agent is not configured for the reviewer role.');
    }

    const systemPrompt = `You are the Reviewer / Quality Assurance agent.
Evaluate the Git diff against the specified acceptance criteria.
Return ONLY a valid JSON object adhering to this schema:
{
  "taskId": "${taskPlan.taskId}",
  "reviewStatus": "PASSED" or "FAILED",
  "criteriaEvaluations": [
    {
      "criterion": "Criterion description",
      "met": true or false,
      "evidence": "Concrete explanation referencing code changes"
    }
  ],
  "qaVerdict": "High-level summary of QA verdict",
  "comments": [
    "Specific QA observation or feedback"
  ]
}`;

    const userPrompt = `Task ID: ${taskPlan.taskId}\nTask Description: ${taskPlan.taskDescription}\nCriteria:\n${JSON.stringify(taskPlan.acceptanceCriteria, null, 2)}\n\nGit Diff:\n${gitDiff || '(NO DIFF)'}\n${options.testEvidence ? `\nAutomated Test Evidence:\n${JSON.stringify(options.testEvidence, null, 2)}` : ''}`;

    const result = await completeChat({
      provider: this.providerObj,
      modelId: this.model,
      systemPrompt,
      userPrompt,
      temperature: 0.1
    });

    const parsedReview = extractJSON(result.content);
    parsedReview.isApproved = (parsedReview.reviewStatus === 'PASSED');

    return {
      review: parsedReview,
      rawResult: {
        stdout: result.content,
        stderr: '',
        code: 0,
        durationMs: result.durationMs
      }
    };
  }
}

module.exports = {
  ApiAgentAdapter
};
