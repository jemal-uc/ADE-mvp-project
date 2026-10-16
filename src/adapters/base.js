/**
 * Base Agent Adapter Contract
 * Defines identity, capabilities, role support, readiness checks, and execution protocol.
 */

class UnsupportedRoleError extends Error {
  constructor(agentId, role, reason) {
    super(`ROLE REJECTED: Agent "${agentId}" cannot perform role "${role}". ${reason}`);
    this.name = 'UnsupportedRoleError';
    this.agentId = agentId;
    this.role = role;
  }
}

class BaseAgentAdapter {
  constructor(options = {}) {
    this.id = options.id || 'unknown';
    this.name = options.name || 'Unknown Agent';
    this.provider = options.provider || 'Generic';
    this.executable = options.executable || '';
    this.model = options.model || 'Unknown';
    this.capabilities = options.capabilities || [];
    this.supportedRoles = options.supportedRoles || [];
    this.description = options.description || '';
  }

  supportsRole(role) {
    return this.supportedRoles.includes(role);
  }

  async checkReadiness() {
    return {
      ready: false,
      reason: 'Readiness check not implemented in base adapter.'
    };
  }

  async executePlan(taskPrompt, workspacePath, options = {}) {
    throw new UnsupportedRoleError(this.id, 'analyst', 'Plan execution is not supported by this agent.');
  }

  async executeWork(taskPlan, workspacePath, validatedTargetFile, options = {}) {
    throw new UnsupportedRoleError(this.id, 'implementer', 'Work execution is not supported by this agent.');
  }

  async executeReview(taskPlan, gitDiff, workspacePath, options = {}) {
    throw new UnsupportedRoleError(this.id, 'reviewer', 'Review execution is not supported by this agent.');
  }

  async executeVerification(params) {
    throw new UnsupportedRoleError(this.id, 'analyst', 'Verification execution is not supported by this agent.');
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      provider: this.provider,
      executable: this.executable,
      model: this.model,
      capabilities: this.capabilities,
      supportedRoles: this.supportedRoles,
      description: this.description
    };
  }
}

module.exports = {
  BaseAgentAdapter,
  UnsupportedRoleError
};
