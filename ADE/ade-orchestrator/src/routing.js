/**
 * Capability-Based Agent Routing & Workflow Selection Engine (Phase 10.8)
 * Matches project profiles, required toolchains, and language requirements
 * to verified agent capabilities while enforcing independent QA verification gates.
 */

const { defaultRegistry } = require('./registry');

const WORKFLOW_TYPES = Object.freeze({
  WEB_HEADLESS: 'web_headless_workflow',
  PYTHON_VERIFICATION: 'python_verification_workflow',
  COMPILED_NATIVE: 'compiled_native_workflow',
  MOBILE_SDK: 'mobile_sdk_workflow',
  STANDARD: 'standard_workflow'
});

class CapabilityRouter {
  constructor(registry = defaultRegistry) {
    this.registry = registry;
  }

  /**
   * Determines the optimal execution workflow based on the detected project profile.
   *
   * @param {string} profileId
   * @param {string} platform
   * @returns {string} Workflow type
   */
  selectWorkflow(profileId, platform = null) {
    if (platform === 'web' || profileId.startsWith('web-')) {
      return WORKFLOW_TYPES.WEB_HEADLESS;
    }
    if (profileId === 'python-cli' || profileId === 'python-fastapi') {
      return WORKFLOW_TYPES.PYTHON_VERIFICATION;
    }
    if (profileId === 'rust-cli' || profileId === 'desktop-tauri' || profileId === 'go-microservice' || profileId === 'dotnet-core-api') {
      return WORKFLOW_TYPES.COMPILED_NATIVE;
    }
    if (profileId === 'mobile-android-kotlin' || profileId === 'mobile-flutter') {
      return WORKFLOW_TYPES.MOBILE_SDK;
    }
    return WORKFLOW_TYPES.STANDARD;
  }

  /**
   * Evaluates capability suitability score of an agent for a specific role and profile.
   *
   * @param {object} agent
   * @param {string} role 'analyst' | 'implementer' | 'reviewer' | 'orchestrator'
   * @param {string} profileId
   * @returns {number} Score (higher is better, -1 if incompatible)
   */
  scoreAgentForRole(agent, role, profileId = 'generic-polyglot') {
    if (!agent.supportsRole(role)) return -1;

    const caps = agent.capabilities || [];
    let score = 10;

    if (role === 'analyst') {
      if (!caps.includes('planning')) return -1;
      score += 20;
    } else if (role === 'implementer') {
      const hasCoding = caps.includes('coding') || caps.includes('code-generation') || caps.includes('file-editing');
      if (!hasCoding) return -1;
      score += 20;
      if (caps.includes('syntax-correction')) score += 5;
    } else if (role === 'reviewer') {
      if (!caps.includes('diff-review') && !caps.includes('test-analysis')) return -1;
      score += 20;
    }

    // Language / Profile affinity bonuses
    if (profileId.includes('python') && caps.includes('python-expert')) score += 10;
    if (profileId.includes('web') && caps.includes('web-expert')) score += 10;
    if (profileId.includes('rust') && caps.includes('rust-expert')) score += 10;

    return score;
  }

  /**
   * Resolves or validates role assignments for a task.
   * Enforces that the Analyst and Implementer are distinct agents for independence.
   *
   * @param {object} params
   * @param {string} params.profileId
   * @param {string} [params.platform]
   * @param {object} [params.requestedRoles] Optional roles map from user
   * @returns {object} Final validated roles and selected workflow
   */
  routeTask({ profileId = 'generic-polyglot', platform = null, requestedRoles = null }) {
    const defaultRoles = typeof this.registry.getRoles === 'function' ? this.registry.getRoles() : {};
    const finalRoles = {};
    for (const [role, agentId] of Object.entries(defaultRoles)) {
      if (this.registry.getAgent(agentId)) {
        finalRoles[role] = agentId;
      }
    }
    if (requestedRoles) {
      for (const [role, agentId] of Object.entries(requestedRoles)) {
        if (agentId) {
          finalRoles[role] = agentId;
        }
      }
    }

    // Validate that requested roles are valid
    this.registry.validateRoleAssignments(finalRoles);

    // Independence Enforcement: Ensure Analyst and Implementer are not the same unless explicitly forced
    if (finalRoles.analyst === finalRoles.implementer) {
      // Find an alternate implementer or analyst if possible
      const allAgents = Array.from(this.registry.adapters.values());
      const alternateWorker = allAgents.find(a => a.id !== finalRoles.analyst && a.supportsRole('implementer'));
      if (alternateWorker) {
        finalRoles.implementer = alternateWorker.id;
      }
    }

    const workflow = this.selectWorkflow(profileId, platform);

    return {
      roles: finalRoles,
      workflow,
      routingDetails: {
        orchestrator: finalRoles.orchestrator,
        analyst: finalRoles.analyst,
        implementer: finalRoles.implementer,
        reviewer: finalRoles.reviewer,
        independentReviewGate: finalRoles.analyst !== finalRoles.implementer
      }
    };
  }
}

const defaultCapabilityRouter = new CapabilityRouter();

module.exports = {
  WORKFLOW_TYPES,
  CapabilityRouter,
  defaultCapabilityRouter
};
