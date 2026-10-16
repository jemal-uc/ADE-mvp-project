/**
 * Dynamic Agent Registry Module
 * Manages registered agent adapters, role assignments, readiness audits, and capability validation.
 */

const { CodexAdapter } = require('./adapters/codex');
const { AntigravityAdapter } = require('./adapters/antigravity');
const { UnsupportedRoleError } = require('./adapters/base');
const { getAgentRoles, setAgentRole } = require('./db');

const VALID_ROLES = ['orchestrator', 'analyst', 'implementer', 'reviewer'];

class AgentRegistry {
  constructor() {
    this.adapters = new Map();
    this.register(new CodexAdapter());
    this.register(new AntigravityAdapter());
  }

  register(adapter) {
    this.adapters.set(adapter.id, adapter);
  }

  getAgent(id) {
    return this.adapters.get(id) || null;
  }

  async listAgents() {
    const list = [];
    for (const adapter of this.adapters.values()) {
      const readiness = await adapter.checkReadiness();
      list.push({
        ...adapter.toJSON(),
        readiness
      });
    }
    return list;
  }

  getRoles() {
    return getAgentRoles();
  }

  async setRole(role, agentId) {
    if (!VALID_ROLES.includes(role)) {
      throw new Error(`INVALID ROLE: "${role}" is not a recognized orchestration role. Valid roles: ${VALID_ROLES.join(', ')}`);
    }

    const adapter = this.getAgent(agentId);
    if (!adapter) {
      throw new Error(`UNKNOWN AGENT: Agent "${agentId}" is not registered in the dynamic registry.`);
    }

    if (!adapter.supportsRole(role)) {
      throw new UnsupportedRoleError(
        agentId,
        role,
        `Agent "${adapter.name}" does not support role "${role}". Supported roles: ${adapter.supportedRoles.join(', ')}.`
      );
    }

    setAgentRole(role, agentId);
    return this.getRoles();
  }

  validateRoleAssignments(rolesMap) {
    for (const [role, agentId] of Object.entries(rolesMap)) {
      if (!VALID_ROLES.includes(role)) {
        throw new Error(`Invalid role "${role}".`);
      }
      const adapter = this.getAgent(agentId);
      if (!adapter) {
        throw new Error(`Unknown agent "${agentId}" for role "${role}".`);
      }
      if (!adapter.supportsRole(role)) {
        throw new UnsupportedRoleError(
          agentId,
          role,
          `Agent "${adapter.name}" does not support role "${role}". Supported: ${adapter.supportedRoles.join(', ')}.`
        );
      }
    }
  }
}

// Singleton registry instance
const defaultRegistry = new AgentRegistry();

module.exports = {
  AgentRegistry,
  defaultRegistry,
  VALID_ROLES
};
