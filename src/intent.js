/**
 * User Intent Specification & Integrity Engine (Phase 10.9)
 * Establishes an immutable, top-level specification directly from the user request
 * and validates that analyst plans and downstream contracts faithfully deliver
 * the requested software without devolving into contract-only or specification tasks.
 */

const crypto = require('crypto');
const path = require('path');

const DELIVERABLE_TYPES = Object.freeze({
  APPLICATION: 'APPLICATION',
  SCRIPT: 'SCRIPT',
  DOCUMENTATION: 'DOCUMENTATION',
  CONTRACT_OR_SPEC: 'CONTRACT_OR_SPEC'
});

class InvalidPlanError extends Error {
  constructor(code, reason, details = {}) {
    super(`INVALID_PLAN [${code}]: ${reason}`);
    this.name = 'InvalidPlanError';
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}

/**
 * Extracts key technology stack tokens from raw text.
 * @param {string} text
 * @returns {string[]}
 */
function extractStackTokens(text) {
  const lower = text.toLowerCase();
  const stack = new Set();

  if (lower.includes('fastapi')) { stack.add('fastapi'); stack.add('python'); }
  if (lower.includes('flask')) { stack.add('flask'); stack.add('python'); }
  if (lower.includes('django')) { stack.add('django'); stack.add('python'); }
  if (lower.includes('python') || lower.includes('.py')) stack.add('python');
  if (lower.includes('react')) { stack.add('react'); stack.add('typescript'); }
  if (lower.includes('vue')) { stack.add('vue'); stack.add('typescript'); }
  if (lower.includes('next.js') || lower.includes('nextjs')) { stack.add('nextjs'); stack.add('typescript'); }
  if (lower.includes('typescript') || lower.includes('.ts') || lower.includes('.tsx')) stack.add('typescript');
  if (lower.includes('javascript') || lower.includes('.js') || lower.includes('.jsx')) stack.add('javascript');
  if (lower.includes('sqlite') || lower.includes('sqlite3')) stack.add('sqlite');
  if (lower.includes('postgres') || lower.includes('postgresql')) stack.add('postgresql');
  if (lower.includes('tauri')) { stack.add('tauri'); stack.add('rust'); }
  if (lower.includes('electron')) { stack.add('electron'); stack.add('javascript'); }
  if (lower.includes('flutter')) { stack.add('flutter'); stack.add('dart'); }
  if (lower.includes('android') || lower.includes('kotlin')) { stack.add('android'); stack.add('kotlin'); }
  if (lower.includes('rust') || lower.includes('cargo') || lower.includes('.rs')) stack.add('rust');
  if (lower.includes('go') || lower.includes('golang') || lower.includes('.go')) stack.add('go');
  if (lower.includes('dotnet') || lower.includes('c#') || lower.includes('.net') || lower.includes('.cs')) stack.add('dotnet');
  if (lower.includes('node') || lower.includes('express') || lower.includes('fastify')) stack.add('node');

  return Array.from(stack);
}

/**
 * Extracts product name from prompt.
 * @param {string} prompt
 * @returns {string}
 */
function extractProductName(prompt) {
  // Check for bold product names, e.g. **Personal Finance Tracker** or "aplikasi Personal Finance Tracker"
  const boldMatch = prompt.match(/\*\*([^*]+)\*\*/);
  if (boldMatch && boldMatch[1]) {
    return boldMatch[1].trim();
  }

  const appMatch = prompt.match(/(?:aplikasi|application|project|proyek|build|create|buatkan)\s+(?:a\s+|an\s+)?([A-Za-z0-9\s-]+?)(?:\s+(?:yang|using|dengan|menggunakan|with|in|\n|\.))/i);
  if (appMatch && appMatch[1]) {
    return appMatch[1].trim();
  }

  return 'Software Application';
}

/**
 * Extracts target directory from prompt or product name.
 * @param {string} prompt
 * @param {string} productName
 * @returns {string}
 */
function extractTargetDirectory(prompt, productName) {
  // Check if prompt mentions a directory name explicitly
  const dirMatch = prompt.match(/(?:direktori|folder|directory)\s+([a-zA-Z0-9_-]+)/i);
  if (dirMatch && dirMatch[1] && dirMatch[1] !== 'baru' && dirMatch[1] !== 'proyek') {
    return dirMatch[1];
  }

  // Check if personal-finance-tracker or kebab-case is in prompt
  const kebabMatch = prompt.match(/\b([a-z0-9]+(?:-[a-z0-9]+)+)\b/);
  if (kebabMatch && kebabMatch[1] && !kebabMatch[1].startsWith('http')) {
    return kebabMatch[1];
  }

  // Derive kebab-case from productName
  const slug = productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  return slug || 'app-project';
}

/**
 * Infers target platform from stack tokens and prompt text.
 * @param {string[]} stack
 * @param {string} text
 * @returns {string}
 */
function inferPlatform(stack, text) {
  const lower = text.toLowerCase();
  const hasBackend = stack.includes('fastapi') || stack.includes('flask') || stack.includes('express') || stack.includes('fastify') || stack.includes('django') || stack.includes('node') || lower.includes('backend');
  const hasFrontend = stack.includes('react') || stack.includes('vue') || stack.includes('nextjs') || lower.includes('frontend');

  if (hasBackend && hasFrontend) return 'fullstack';
  if (stack.includes('tauri') || stack.includes('electron') || lower.includes('desktop')) return 'desktop';
  if (stack.includes('android') || stack.includes('flutter') || lower.includes('mobile')) return 'mobile';
  if (hasFrontend || stack.includes('javascript') || stack.includes('typescript')) return 'web';
  if (hasBackend) return 'backend';
  if (stack.includes('rust') || stack.includes('go') || lower.includes('cli')) return 'cli';

  return 'generic';
}

/**
 * Determines whether the user requested an application or a specification.
 * @param {string} text
 * @returns {string} DELIVERABLE_TYPES
 */
function inferDeliverableType(text) {
  const lower = text.toLowerCase();

  if (
    lower.includes('spesifikasi saja') ||
    lower.includes('contract only') ||
    lower.includes('specification only')
  ) {
    return DELIVERABLE_TYPES.CONTRACT_OR_SPEC;
  }

  if (
    lower.includes('documentation') ||
    lower.includes('dokumentasi') ||
    lower.includes('readme.md') ||
    lower.includes('user guide')
  ) {
    return DELIVERABLE_TYPES.DOCUMENTATION;
  }

  if (
    (lower.includes('file .') || lower.includes('script') || lower.includes('skrip') || lower.includes('single file')) &&
    !lower.includes('aplikasi') &&
    !lower.includes('application')
  ) {
    return DELIVERABLE_TYPES.SCRIPT;
  }

  return DELIVERABLE_TYPES.APPLICATION;
}

/**
 * Creates an immutable User Intent Specification from the user prompt.
 *
 * @param {string} prompt
 * @param {string} workspacePath
 * @returns {object} Immutable User Intent Specification
 */
function createUserIntent(prompt, workspaceParam = process.cwd()) {
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('User prompt is required to create User Intent Specification.');
  }

  const rawPrompt = prompt.trim();
  const productName = extractProductName(rawPrompt);
  const requiredStack = extractStackTokens(rawPrompt);
  const targetPlatform = inferPlatform(requiredStack, rawPrompt);
  const deliverableType = inferDeliverableType(rawPrompt);
  const targetDirectory = extractTargetDirectory(rawPrompt, productName);
  const ws = typeof workspaceParam === 'string'
    ? workspaceParam
    : (workspaceParam?.workspace || process.cwd());
  const authorizedWorkspace = path.resolve(ws);

  // Extract mandatory features from numbered lists or bullet points
  const mandatoryFeatures = [];
  const lines = rawPrompt.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    const numberedMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (numberedMatch) {
      mandatoryFeatures.push(numberedMatch[1].trim());
    } else if (bulletMatch) {
      mandatoryFeatures.push(bulletMatch[1].trim());
    }
  }

  const FRAMEWORK_SET = new Set(['fastapi', 'react', 'vue', 'nextjs', 'next', 'flutter', 'tauri', 'electron', 'sqlite', 'postgres', 'fastify', 'express']);
  const LANGUAGE_SET = new Set(['python', 'typescript', 'javascript', 'rust', 'go', 'dotnet', 'kotlin', 'dart', 'c#']);

  const frameworks = requiredStack.filter(s => FRAMEWORK_SET.has(s));
  const languages = requiredStack.filter(s => LANGUAGE_SET.has(s));
  const isMultiFile = deliverableType === DELIVERABLE_TYPES.APPLICATION || frameworks.length >= 2 || (frameworks.includes('react') && frameworks.includes('fastapi'));

  const completionRequirements = [
    'Executable working application source code',
    'Database initialization or schema persistence',
    'Automated verification and test execution proof',
    'No placeholder mockups or specification-only substitutions'
  ];

  const prohibitedOperations = [
    'Modifying ADE Orchestrator source code',
    'Accessing repositories or files outside the authorized workspace sandbox',
    'Public deployment or paid external services',
    'Unapproved Git push or branch merging',
    'Substituting an application deliverable with a contract/specification document'
  ];

  const intentData = {
    intentId: `INTENT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    rawPrompt,
    productName,
    targetPlatform,
    requiredStack,
    frameworks,
    languages,
    isMultiFile,
    deliverableType,
    targetDirectory,
    authorizedWorkspace,
    mandatoryFeatures: mandatoryFeatures.slice(0, 20),
    completionRequirements,
    prohibitedOperations,
    createdAt: new Date().toISOString()
  };

  // Compute deterministic hash
  const hashPayload = [
    intentData.rawPrompt,
    intentData.productName,
    intentData.targetPlatform,
    intentData.requiredStack.sort().join(','),
    intentData.deliverableType,
    intentData.targetDirectory
  ].join('|');

  const intentHash = crypto.createHash('sha256').update(hashPayload).digest('hex');
  intentData.intentHash = intentHash;

  return Object.freeze({
    ...intentData,
    requiredStack: Object.freeze([...intentData.requiredStack]),
    frameworks: Object.freeze([...intentData.frameworks]),
    languages: Object.freeze([...intentData.languages]),
    mandatoryFeatures: Object.freeze([...intentData.mandatoryFeatures]),
    completionRequirements: Object.freeze([...intentData.completionRequirements]),
    prohibitedOperations: Object.freeze([...intentData.prohibitedOperations])
  });
}

/**
 * Validates that an analyst plan adheres strictly to the immutable user intent.
 * Polymorphic: accepts (intent, taskPlan) or (taskPlan, intent).
 *
 * @param {object} arg1
 * @param {object} arg2
 * @returns {{ valid: boolean, code: string, errors: string[], violations: string[] }}
 */
function validatePlanAgainstIntent(arg1, arg2) {
  let intent, taskPlan;
  if (arg1 && (arg1.deliverableType || arg1.intentId)) {
    intent = arg1;
    taskPlan = arg2;
  } else {
    taskPlan = arg1;
    intent = arg2;
  }

  if (!intent) return { valid: true, code: 'VALID', errors: [], violations: [] };
  if (!taskPlan || typeof taskPlan !== 'object') {
    return {
      valid: false,
      code: 'PLAN_EMPTY',
      errors: ['Analyst plan must be a non-null object.'],
      violations: ['Analyst plan must be a non-null object.']
    };
  }

  const violations = [];
  const targetFiles = Array.isArray(taskPlan.targetFiles)
    ? taskPlan.targetFiles
    : (taskPlan.targetFile ? [taskPlan.targetFile] : []);

  // Rule 1: Deliverable Type Integrity (Anti-Contract-Substitution Guard)
  if (intent.deliverableType === DELIVERABLE_TYPES.APPLICATION) {
    const contractDocs = targetFiles.filter(f => {
      const lower = f.toLowerCase();
      return (
        lower.endsWith('implementation-contract.json') ||
        lower.endsWith('contract.json') ||
        lower.endsWith('plan.json') ||
        lower.endsWith('spec.json') ||
        (lower.endsWith('.md') && !lower.endsWith('readme.md'))
      );
    });

    const isOnlyContractDoc = targetFiles.length > 0 && contractDocs.length === targetFiles.length;
    if (isOnlyContractDoc) {
      const reason = `Analyst proposed non-executable document (${contractDocs.join(', ')}) instead of the requested APPLICATION deliverable. When the user requests an application, the plan must target actual application source code (e.g. backend/main.py, frontend/src/App.tsx).`;
      violations.push(reason);
      return {
        valid: false,
        code: 'INVALID_PLAN',
        errors: violations,
        violations
      };
    }
  }

  // Rule 2: Multi-file / Full-stack Directory Confinement
  const allowedDirs = (taskPlan.allowedDirectories && Array.isArray(taskPlan.allowedDirectories) && taskPlan.allowedDirectories.length > 0)
    ? taskPlan.allowedDirectories
    : (intent.targetDirectory ? [intent.targetDirectory] : []);

  if (allowedDirs.length > 0 && targetFiles.length > 0 && intent.targetPlatform === 'fullstack') {
    const escapingFiles = targetFiles.filter(f => {
      const normalized = f.replace(/\\/g, '/');
      const isInsideAllowed = allowedDirs.some(dir => normalized.startsWith(dir + '/') || normalized === dir);
      return !isInsideAllowed;
    });

    if (escapingFiles.length > 0) {
      violations.push(`Files outside designated target directory (${allowedDirs.join(', ')}): ${escapingFiles.join(', ')}`);
    }
  }

  return {
    valid: violations.length === 0,
    code: violations.length === 0 ? 'VALID' : 'INVALID_PLAN',
    errors: violations,
    violations
  };
}

module.exports = {
  DELIVERABLE_TYPES,
  InvalidPlanError,
  createUserIntent,
  validatePlanAgainstIntent
};
