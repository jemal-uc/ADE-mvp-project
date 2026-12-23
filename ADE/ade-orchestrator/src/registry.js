/**
 * Dynamic Agent Registry Module
 * Manages registered agent adapters, role assignments, readiness audits, and capability validation.
 * Supports both native CLI adapters (Codex, Antigravity) and dynamic API-based agent adapters.
 */

const fs = require('fs');
const { CodexAdapter } = require('./adapters/codex');
const { AntigravityAdapter } = require('./adapters/antigravity');
const { ApiAgentAdapter } = require('./adapters/api-agent');
const { UnsupportedRoleError } = require('./adapters/base');
const {
  getDb,
  getAgentRoles,
  setAgentRole,
  getDbAgent,
  listDbAgents,
  getProvider
} = require('./db');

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

  unregister(id) {
    this.adapters.delete(id);
  }

  getAgent(id) {
    if (this.adapters.has(id)) {
      return this.adapters.get(id);
    }

    if (this.adapters.size === 0) {
      return null;
    }

    // Try loading custom agent from database
    try {
      const dbAgent = getDbAgent(id);
      if (dbAgent && !dbAgent.isBuiltin) {
        const provider = getProvider(dbAgent.provider_id);
        const adapter = new ApiAgentAdapter({
          ...dbAgent,
          provider
        });
        this.adapters.set(id, adapter);
        return adapter;
      }
    } catch {}

    return null;
  }

  async listAgents() {
    const list = [];
    const currentRoles = this.getRoles();
    let db = null;
    try {
      db = getDb();
    } catch {}

    // 1. Gather all adapters (built-in + any dynamically loaded)
    const combinedAgents = new Map(this.adapters);

    // 2. Discover custom non-builtin agents from SQLite database only if registry not explicitly emptied
    if (this.adapters.size > 0) {
      try {
        const dbAgents = listDbAgents();
        for (const dba of dbAgents) {
          if (!dba.isBuiltin && !combinedAgents.has(dba.id)) {
            const provider = getProvider(dba.provider_id);
            const apiAdapter = new ApiAgentAdapter({
              ...dba,
              provider
            });
            combinedAgents.set(dba.id, apiAdapter);
          }
        }
      } catch {}
    }

    for (const adapter of combinedAgents.values()) {
      let readiness = { ready: false, reason: 'Uninitialized' };
      let executableExists = false;

      try {
        readiness = await adapter.checkReadiness();
        executableExists = adapter.executable ? fs.existsSync(adapter.executable) : true;
      } catch (err) {
        readiness = { ready: false, reason: err.message };
      }

      // Determine roles currently assigned to this agent
      const assignedRoles = Object.entries(currentRoles)
        .filter(([_, agentId]) => agentId === adapter.id)
        .map(([role]) => role);

      // Retrieve last task execution result for this agent if available
      let lastExecution = null;
      if (db) {
        try {
          const row = db.prepare(`
            SELECT id, status, completed_at, duration_ms
            FROM tasks
            WHERE roles_json LIKE ?
            ORDER BY created_at DESC
            LIMIT 1
          `).get(`%${adapter.id}%`);
          if (row) {
            lastExecution = {
              taskId: row.id,
              status: row.status,
              completedAt: row.completed_at,
              durationMs: row.duration_ms
            };
          }
        } catch {}
      }

      list.push({
        ...adapter.toJSON(),
        cliPath: adapter.executable || null,
        providerId: adapter.providerId || null,
        executableExists,
        ready: Boolean(readiness && readiness.ready),
        version: readiness && readiness.version ? readiness.version : null,
        authReady: Boolean(readiness && readiness.authReady),
        readiness,
        assignedRoles,
        lastExecution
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

    if (role === 'implementer') {
      const caps = adapter.capabilities || [];
      const hasCoding = caps.includes('coding') || caps.includes('file-editing') || caps.includes('tool-execution') || adapter.hasCodingTools;
      if (!hasCoding) {
        throw new UnsupportedRoleError(
          agentId,
          'implementer',
          `SECURITY GUARD: Agent "${adapter.name}" lacks verified coding or tool execution capabilities and cannot be assigned to the implementer role.`
        );
      }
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
      if (role === 'implementer') {
        const caps = adapter.capabilities || [];
        const hasCoding = caps.includes('coding') || caps.includes('file-editing') || caps.includes('tool-execution') || adapter.hasCodingTools;
        if (!hasCoding) {
          throw new UnsupportedRoleError(
            agentId,
            'implementer',
            `SECURITY GUARD: Agent "${adapter.name}" lacks verified coding or tool execution capabilities and cannot be assigned to the implementer role.`
          );
        }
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
