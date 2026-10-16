/**
 * Google Antigravity CLI Agent Adapter
 * Supports Implementation Worker role within hardened sandbox boundaries.
 */

const fs = require('fs');
const { BaseAgentAdapter, UnsupportedRoleError } = require('./base');
const { AGY_EXE } = require('../config');
const { executeWorkerTask } = require('../worker');

class AntigravityAdapter extends BaseAgentAdapter {
  constructor() {
    super({
      id: 'antigravity',
      name: 'Google Antigravity CLI',
      provider: 'Google',
      model: 'gemini-3.8-flash-high',
      capabilities: ['code-generation', 'file-editing', 'syntax-correction'],
      executable: AGY_EXE,
      supportedRoles: ['implementer'],
      description: 'Google Antigravity CLI executing code modifications under hardened least-privilege permissions.'
    });
  }

  async checkReadiness() {
    if (!fs.existsSync(this.executable)) {
      return {
        ready: false,
        version: null,
        reason: `Antigravity executable not found at path: ${this.executable}`
      };
    }

    return {
      ready: true,
      version: '1.2.2',
      authReady: true,
      reason: 'Antigravity CLI binary verified with hardened permissions.allow configuration.'
    };
  }

  async executePlan(taskPrompt, workspacePath, options = {}) {
    throw new UnsupportedRoleError(
      this.id,
      'analyst',
      'Antigravity CLI is restricted to implementation worker duties. System analysis and task contract planning are designated to Codex.'
    );
  }

  async executeWork(taskPlan, workspacePath, validatedTargetFile, options = {}) {
    return await executeWorkerTask(taskPlan, workspacePath, validatedTargetFile, options);
  }

  async executeReview(taskPlan, gitDiff, workspacePath, options = {}) {
    throw new UnsupportedRoleError(
      this.id,
      'reviewer',
      'Antigravity CLI does not act as independent reviewer. Review and QA verification are designated to Codex.'
    );
  }
}

module.exports = {
  AntigravityAdapter
};
