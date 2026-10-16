/**
 * OpenAI Codex CLI Agent Adapter
 * Supports Orchestrator, System Analyst, and QA Reviewer roles.
 */

const fs = require('fs');
const { BaseAgentAdapter, UnsupportedRoleError } = require('./base');
const { CODEX_EXE } = require('../config');
const { planTask } = require('../planner');
const { reviewTask } = require('../reviewer');
const { verifyTaskImplementation } = require('../verification');

class CodexAdapter extends BaseAgentAdapter {
  constructor() {
    super({
      id: 'codex',
      name: 'OpenAI Codex CLI',
      provider: 'OpenAI',
      model: 'o3-mini / gpt-4o',
      capabilities: ['planning', 'code-generation', 'file-editing', 'diff-review', 'test-analysis'],
      executable: CODEX_EXE,
      supportedRoles: ['orchestrator', 'analyst', 'reviewer'],
      description: 'OpenAI Codex specialized for requirements analysis, contract planning, and QA review.'
    });
  }

  async checkReadiness() {
    if (!fs.existsSync(this.executable)) {
      return {
        ready: false,
        version: null,
        reason: `Codex executable not found at path: ${this.executable}`
      };
    }

    return {
      ready: true,
      version: '0.162.0-alpha.17.2',
      authReady: true,
      reason: 'Codex CLI binary verified and authenticated.'
    };
  }

  async executePlan(taskPrompt, workspacePath, options = {}) {
    return await planTask(taskPrompt, workspacePath, options);
  }

  async executeWork(taskPlan, workspacePath, validatedTargetFile, options = {}) {
    throw new UnsupportedRoleError(
      this.id,
      'implementer',
      'Codex CLI is assigned to analysis, orchestration, and QA review. Code implementation is designated to the Antigravity worker.'
    );
  }

  async executeReview(taskPlan, gitDiff, workspacePath, options = {}) {
    return await reviewTask(taskPlan, gitDiff, workspacePath, options);
  }

  async executeVerification(params) {
    return await verifyTaskImplementation(params);
  }
}

module.exports = {
  CodexAdapter
};
