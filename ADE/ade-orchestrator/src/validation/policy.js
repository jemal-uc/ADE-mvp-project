/**
 * Validation Policy & Command Provenance Model (Phase 10.11.3)
 * Tracks command provenance, prevents silent overriding of explicit user commands,
 * handles legacy UI defaults with explicit confirmation, and manages versioned policies.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COMMAND_PROVENANCE = {
  EXPLICIT_USER_COMMAND: 'EXPLICIT_USER_COMMAND',
  INHERITED_UI_DEFAULT: 'INHERITED_UI_DEFAULT',
  GENERATED_AUTOMATICALLY: 'GENERATED_AUTOMATICALLY',
  UNKNOWN_PROVENANCE: 'UNKNOWN_PROVENANCE'
};

const EFFECTIVE_STRATEGIES = {
  HTML_DOCUMENT_VALIDATION: 'html_document_validation',
  NPM_TEST: 'npm_test',
  PYTHON_SYNTAX_CHECK: 'python_syntax_check',
  ADAPTER_VALIDATION: 'adapter_validation',
  CUSTOM_SHELL_COMMAND: 'custom_shell_command'
};

/**
 * Analyzes a task and contract to detect the origin/provenance of its test command.
 *
 * @param {object} task
 * @param {object} [contract]
 * @returns {string} Provenance classification
 */
function detectCommandProvenance(taskOrCmd, contract = null) {
  const task = typeof taskOrCmd === 'object' && taskOrCmd !== null ? taskOrCmd : { testCmd: taskOrCmd };
  const testCmd = (task.testCmd || task.testCommand || (typeof taskOrCmd === 'string' ? taskOrCmd : '')).trim();
  if (!testCmd) return COMMAND_PROVENANCE.GENERATED_AUTOMATICALLY;

  const prompt = (task.prompt || '').toLowerCase();
  const originalRequest = (contract?.originalRequest || '').toLowerCase();
  const cmdLower = testCmd.toLowerCase();

  // 1. Explicit user command: User explicitly requested this test command or tool in prompt or payload
  if (
    task.userSpecifiedTestCmd === true ||
    task.isUserSpecifiedTestCmd === true ||
    task.provenance === COMMAND_PROVENANCE.EXPLICIT_USER_COMMAND ||
    prompt.includes(`"${testCmd}"`) ||
    prompt.includes(`'${testCmd}'`) ||
    prompt.includes(`run ${testCmd}`) ||
    prompt.includes(`execute ${testCmd}`) ||
    prompt.includes(`test with ${testCmd}`) ||
    (cmdLower === 'npm test' && (prompt.includes('npm test') || originalRequest.includes('npm test'))) ||
    (cmdLower !== 'npm test' && prompt.includes(cmdLower))
  ) {
    return COMMAND_PROVENANCE.EXPLICIT_USER_COMMAND;
  }

  // 2. Inherited UI default: Previous NewTaskView form default was 'npm test'
  // When a static HTML project has testCmd === 'npm test' without any prompt mention of npm
  const isHtmlDeliverable =
    contract?.userIntent?.deliverableType === 'STATIC_WEBSITE' ||
    contract?.projectProfile === 'web-static-html' ||
    (contract?.targetFiles && contract.targetFiles.every(f => f.endsWith('.html') || f.endsWith('.css') || f.endsWith('.js')));

  const workspaceRoot = task.workspace || contract?.workspaceRoot;
  const hasPackageJson = workspaceRoot && fs.existsSync(path.join(workspaceRoot, 'package.json'));

  if (cmdLower === 'npm test' && !hasPackageJson) {
    if (isHtmlDeliverable || !prompt.includes('npm')) {
      return COMMAND_PROVENANCE.INHERITED_UI_DEFAULT;
    }
  }

  // 3. Automated generation: Planner or profile selected
  if (task.plan?.testStrategy?.command === testCmd || contract?.testStrategy?.command === testCmd) {
    return COMMAND_PROVENANCE.GENERATED_AUTOMATICALLY;
  }

  // 4. Fallback unknown
  return COMMAND_PROVENANCE.UNKNOWN_PROVENANCE;
}

/**
 * Resolves the effective validation policy for a task, taking into account
 * stored versioned policies, project profile, file presence, and provenance.
 *
 * @param {object} task
 * @param {object} [contract]
 * @param {object} [options]
 * @returns {object} Effective policy resolution
 */
function resolveEffectiveValidationPolicy(task, contract = null, options = {}) {
  const activeContract = contract || task.contract || {};
  const workspaceRoot = task.workspace || activeContract.workspaceRoot || process.cwd();
  const testCmd = (task.testCmd || task.testCommand || '').trim();
  const provenance = detectCommandProvenance(task, activeContract);
  const hasPackageJson = fs.existsSync(path.join(workspaceRoot, 'package.json'));

  // Check if a persisted versioned policy already exists
  let persistedPolicy = null;
  try {
    const { getLatestValidationPolicy } = require('../db');
    if (getLatestValidationPolicy && task.id) {
      persistedPolicy = getLatestValidationPolicy(task.id);
    }
  } catch {}

  if (persistedPolicy) {
    return {
      policyId: persistedPolicy.id,
      version: persistedPolicy.version,
      taskId: task.id,
      originalCommand: persistedPolicy.original_command,
      effectiveStrategy: persistedPolicy.effective_strategy,
      provenance: persistedPolicy.provenance,
      userAuthorized: Boolean(persistedPolicy.user_authorized),
      changeRationale: persistedPolicy.change_rationale,
      isLegacyIncompatible: false,
      warning: null,
      availableOptions: [],
      createdAt: persistedPolicy.created_at
    };
  }

  // Detect static HTML / web profile
  const isHtmlProject =
    activeContract.projectProfile === 'web-static-html' ||
    activeContract.userIntent?.deliverableType === 'STATIC_WEBSITE' ||
    (activeContract.targetFiles && activeContract.targetFiles.some(f => f.endsWith('.html'))) ||
    fs.existsSync(path.join(workspaceRoot, 'index.html'));

  // Check for legacy incompatibility (npm test on non-node project)
  const isLegacyIncompatible = Boolean(
    testCmd.toLowerCase().includes('npm') && !hasPackageJson && isHtmlProject
  );

  let effectiveStrategy = EFFECTIVE_STRATEGIES.CUSTOM_SHELL_COMMAND;
  if (!testCmd && isHtmlProject) {
    effectiveStrategy = EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION;
  } else if (!testCmd && hasPackageJson) {
    effectiveStrategy = EFFECTIVE_STRATEGIES.NPM_TEST;
  } else if (testCmd.toLowerCase() === 'npm test' && hasPackageJson) {
    effectiveStrategy = EFFECTIVE_STRATEGIES.NPM_TEST;
  } else if (isLegacyIncompatible) {
    // If legacy incompatible, effective strategy remains npm_test until user confirms resolution
    effectiveStrategy = EFFECTIVE_STRATEGIES.NPM_TEST;
  }

  const warning = isLegacyIncompatible
    ? 'This task contains npm test, but its project has no package.json.'
    : null;

  const availableOptions = isLegacyIncompatible
    ? [
        {
          id: 'RETAIN_ORIGINAL',
          label: 'Retain original command and investigate environment',
          targetStrategy: EFFECTIVE_STRATEGIES.NPM_TEST,
          targetCommand: testCmd
        },
        {
          id: 'SWITCH_TO_HTML_VALIDATION',
          label: 'Adopt static HTML validation policy (validates document structure, assets & viewport)',
          targetStrategy: EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION,
          targetCommand: ''
        }
      ]
    : [];

  return {
    policyId: null,
    version: 1,
    taskId: task.id,
    originalCommand: testCmd,
    effectiveStrategy,
    provenance,
    userAuthorized: false,
    changeRationale: null,
    isLegacyIncompatible,
    warning,
    availableOptions,
    createdAt: task.createdAt || new Date().toISOString()
  };
}

module.exports = {
  COMMAND_PROVENANCE,
  EFFECTIVE_STRATEGIES,
  detectCommandProvenance,
  resolveEffectiveValidationPolicy
};
