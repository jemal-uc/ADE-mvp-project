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
  CONTRACT_OR_SPEC: 'CONTRACT_OR_SPEC',
  STATIC_WEBSITE: 'STATIC_WEBSITE'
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
 * Normalizes and converts a product or project name into a safe, valid filesystem slug.
 * Safely handles Unicode diacritics, spaces, punctuation, and Windows reserved device names.
 *
 * @param {string} name
 * @returns {string} Safe directory slug
 */
function slugifyProjectName(name) {
  if (!name || typeof name !== 'string') return 'app-project';

  // 1. Normalize Unicode (decomposes combined characters like é -> e + accent)
  let slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

  // 2. Convert to lower case, replace invalid path characters with hyphens
  slug = slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '');

  // 3. Prevent Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
  const WINDOWS_RESERVED = new Set([
    'con', 'prn', 'aux', 'nul',
    'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
    'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
  ]);

  if (WINDOWS_RESERVED.has(slug)) {
    slug = `${slug}-app`;
  }

  // 4. Bound length
  if (slug.length > 50) {
    slug = slug.slice(0, 50).replace(/-+$/, '');
  }

  return slug || 'app-project';
}

/**
 * Common descriptive adjectives and adverbs (English & Indonesian)
 * that must NEVER be used as project directory names.
 */
const DESCRIPTIVE_ADJECTIVES_BLOCKLIST = new Set([
  // Indonesian compound adjectives/adverbs
  'benar-benar', 'sama-sama', 'hati-hati', 'pura-pura', 'kadang-kadang',
  'tiba-tiba', 'terus-menerus', 'terang-terangan', 'baik-baik', 'sehari-hari',
  'kira-kira', 'pelan-pelan', 'cepat-cepat', 'mudah-mudahan',
  'baru', 'proyek', 'project', 'folder', 'directory', 'direktori',
  // English hyphenated/compound adjectives & generic terms
  'real-world', 'end-to-end', 'full-stack', 'state-of-the-art', 'user-friendly',
  'cross-platform', 'long-running', 'high-level', 'low-level', 'built-in',
  'app', 'src', 'source', 'test', 'tests', 'temp', 'tmp', 'dist', 'build',
  'continue', 'continuation', 'lanjut', 'lanjutkan'
]);

/**
 * Extracts key technology stack tokens from raw text using strict token-boundary matching.
 * Prevents accidental substring false-positives (e.g. "kategori" matching "go").
 *
 * @param {string} text
 * @returns {string[]}
 */
function extractStackTokens(text) {
  const stack = new Set();

  // Python & Python frameworks
  if (/\b(?:python|python3)\b|\.py\b/i.test(text)) stack.add('python');
  if (/\bfastapi\b/i.test(text)) { stack.add('fastapi'); stack.add('python'); }
  if (/\bflask\b/i.test(text)) { stack.add('flask'); stack.add('python'); }
  if (/\bdjango\b/i.test(text)) { stack.add('django'); stack.add('python'); }

  // TypeScript & JavaScript
  if (/\btypescript\b|\.tsx?\b/i.test(text)) stack.add('typescript');
  if (/\bjavascript\b|\.jsx?\b(?!\.json)/i.test(text)) stack.add('javascript');

  // React, Vue, Next.js
  if (/\breact(?:\.js)?\b/i.test(text)) stack.add('react');
  if (/\bvue(?:\.js)?\b/i.test(text)) stack.add('vue');
  if (/\bnext(?:\.js|js)?\b/i.test(text)) stack.add('nextjs');

  // Databases
  if (/\bsqlite(?:3)?\b|\.sqlite3?\b/i.test(text)) stack.add('sqlite');
  if (/\bpostgres(?:ql)?\b|\bpsql\b/i.test(text)) stack.add('postgresql');

  // Desktop & Mobile
  if (/\btauri\b/i.test(text)) { stack.add('tauri'); stack.add('rust'); }
  if (/\belectron(?:\.js)?\b/i.test(text)) { stack.add('electron'); stack.add('javascript'); }
  if (/\bflutter\b/i.test(text)) { stack.add('flutter'); stack.add('dart'); }
  if (/\bkotlin\b/i.test(text)) { stack.add('kotlin'); stack.add('android'); }
  if (/\bandroid\b/i.test(text)) stack.add('android');

  // Rust
  if (/\brust\b|\bcargo\b|\.rs\b/i.test(text)) stack.add('rust');

  // Go (Strict context-aware boundary rules)
  // Must match 'golang', 'go language', 'bahasa go', 'in go', 'with go', 'menggunakan go',
  // or a tech list like 'go, python' or 'go / react', never inside words like 'kategori', 'django', 'algo'
  const isExplicitGo = (
    /\bgolang\b/i.test(text) ||
    /\bgo\s+(?:language|lang|backend|server|microservice|service|api|app|aplikasi|1\.\d+)\b/i.test(text) ||
    /(?:using|dengan|menggunakan|in|with)\s+go\b/i.test(text) ||
    /\b(?:python|rust|c\+\+|java|c#|typescript)\s*(?:,|dan|and|\/)\s*go\b/i.test(text) ||
    /\bgo\s*(?:,|dan|and|\/)\s*(?:python|rust|c\+\+|java|c#|typescript)\b/i.test(text)
  );
  if (isExplicitGo) stack.add('go');

  // .NET / C#
  if (/\bdotnet\b|\bc#\b|\b\.net\b|\baspnet\b/i.test(text)) stack.add('dotnet');

  // Node & Node frameworks
  if (/\bnode(?:\.js)?\b/i.test(text)) stack.add('node');
  if (/\bexpress(?:\.js)?\b/i.test(text)) { stack.add('express'); stack.add('node'); }
  if (/\bfastify\b/i.test(text)) { stack.add('fastify'); stack.add('node'); }

  // HTML & CSS / Static Web (handles typos like 'standlone html')
  if (
    /\b(?:html|html5)\b|\.html?\b/i.test(text) ||
    /\bstand?a?lone\s+html\b/i.test(text) ||
    /\blanding\s+page\b/i.test(text) ||
    /\bstatic\s+(?:website|site|web|html)\b/i.test(text) ||
    /\bhalaman\s+(?:web\s+)?statis\b/i.test(text)
  ) {
    stack.add('html');
  }
  if (/\b(?:css|css3)\b|\.css\b/i.test(text)) {
    stack.add('css');
  }

  return Array.from(stack);
}

/**
 * Extracts product name from explicit naming in the prompt.
 *
 * @param {string} prompt
 * @returns {string}
 */
function extractProductName(prompt) {
  // 1. Explicit label pattern: e.g. "Product Name: Personal Finance Tracker" or "Project: Personal Finance Tracker"
  const labelMatch = prompt.match(/(?:product\s*name|project\s*name|nama\s*(?:aplikasi|proyek))\s*[:=]\s*[`'"]?([A-Za-z0-9][A-Za-z0-9\s-]{2,50}?)[`'"]?(?:\n|\.|$)/i);
  if (labelMatch && labelMatch[1]) {
    return labelMatch[1].trim();
  }

  // 2. Action verb pattern: e.g. "Buat sebuah aplikasi **Personal Finance Tracker** yang modern..."
  const actionMatch = prompt.match(/(?:buat|buatkan|build|create|develop|rancang|aplikasi|application|project|proyek)\s+(?:sebuah\s+|a\s+|an\s+)?(?:\*\*)?([A-Za-z0-9][A-Za-z0-9\s-]{2,50}?)(?:\*\*)?(?:\s+(?:yang|using|dengan|menggunakan|with|in|for|untuk|,|\.|\n))/i);
  if (actionMatch && actionMatch[1]) {
    const candidate = actionMatch[1].trim();
    if (!DESCRIPTIVE_ADJECTIVES_BLOCKLIST.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  // 3. Bold product naming, excluding headers and workflow labels
  const boldMatches = Array.from(prompt.matchAll(/\*\*([^*]+)\*\*/g));
  const EXCLUDED_BOLD_PHRASES = [
    'requirements', 'validation', 'deliverables', 'constraints', 'workflow',
    'orchestrator', 'analyst', 'worker', 'qa', 'review', 'collaboration',
    'functional', 'technical', 'expected', 'multi-agent', 'execution'
  ];

  for (const match of boldMatches) {
    const raw = match[1].trim();
    const lower = raw.toLowerCase();
    // Exclude section titles, long sentences, or workflow chains containing arrows
    if (raw.includes('→') || raw.includes(':') || raw.split(/\s+/).length > 6 || raw.split(/\s+/).length < 2) {
      continue;
    }
    if (EXCLUDED_BOLD_PHRASES.some(ex => lower.includes(ex))) {
      continue;
    }
    if (lower.startsWith('python') || lower.startsWith('react') || lower.startsWith('menggunakan') || lower.startsWith('sebagai')) {
      continue;
    }
    // Verified Title-Case or uppercase product name candidate (e.g. "Personal Finance Tracker")
    return raw;
  }

  return 'Software Application';
}

/**
 * Extracts target directory from explicit prompt directives or generates a safe folder slug
 * from the verified product name. Never derives directory names from descriptive adjectives.
 *
 * @param {string} prompt
 * @param {string} productName
 * @returns {string} Safe directory name
 */
function extractTargetDirectory(prompt, productName) {
  // 1. Check if prompt explicitly requests a named target directory (e.g. `direktori: my-app` or `target folder: my-app`)
  const explicitDirMatch = prompt.match(/(?:direktori|folder|directory|target\s+dir(?:ectory)?)\s*[:=]\s*[`'"]?([a-zA-Z0-9_\-\.]{2,50})[`'"]?/i);
  if (explicitDirMatch && explicitDirMatch[1]) {
    const candidate = explicitDirMatch[1].trim().toLowerCase();
    if (!DESCRIPTIVE_ADJECTIVES_BLOCKLIST.has(candidate)) {
      return slugifyProjectName(candidate);
    }
  }

  // 2. If a specific product was requested (and not the generic fallback), derive slug
  if (productName && productName !== 'Software Application') {
    const slug = slugifyProjectName(productName);
    if (!DESCRIPTIVE_ADJECTIVES_BLOCKLIST.has(slug) && slug !== 'continue' && slug !== 'continuation') {
      return slug;
    }
  }

  return null;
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

  // Standalone HTML / Static Web
  if (stack.includes('html') || lower.includes('landing page') || /\bstand?a?lone\s+html\b/i.test(text)) {
    return 'web';
  }

  // Do not treat "mobile view / mobile viewport / responsive on mobile" as mobile platform if no mobile framework is in stack
  const isResponsiveWeb = (
    lower.includes('viewport') ||
    lower.includes('responsive') ||
    lower.includes('layout') ||
    lower.includes('css') ||
    lower.includes('style') ||
    lower.includes('overflow') ||
    lower.includes('mobile screen') ||
    lower.includes('mobile view')
  ) && !stack.includes('android') && !stack.includes('flutter') && !stack.includes('react native') && !lower.includes('apk');

  if (!isResponsiveWeb && (stack.includes('android') || stack.includes('flutter') || lower.includes('mobile app') || (lower.includes('mobile') && !hasFrontend && !hasBackend))) {
    return 'mobile';
  }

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

  // Standalone HTML / Static Website (handles typos like 'standlone html')
  if (
    /\bstand?a?lone\s+html\b/i.test(text) ||
    /\bstatic\s+(?:website|site|web|html)\b/i.test(text) ||
    /\bhalaman\s+(?:web\s+)?statis\b/i.test(text) ||
    /\bhtml\s+(?:murni|statis|baru|landing)\b/i.test(text) ||
    (/\blanding\s+page\b/i.test(text) && !lower.includes('react') && !lower.includes('next') && !lower.includes('vue') && !lower.includes('fastapi') && !lower.includes('django'))
  ) {
    return DELIVERABLE_TYPES.STATIC_WEBSITE;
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
 * Computes a deterministic SHA-256 hash for an intent payload.
 * @param {object} intentData
 * @returns {string} Hex sha256 digest
 */
function computeIntentHash(intentData) {
  const hashPayload = [
    intentData.rawPrompt || '',
    intentData.productName || '',
    intentData.targetPlatform || '',
    (intentData.requiredStack || []).slice().sort().join(','),
    intentData.deliverableType || '',
    intentData.targetDirectory || ''
  ].join('|');

  return crypto.createHash('sha256').update(hashPayload).digest('hex');
}

/**
 * Creates an immutable User Intent Specification from the user prompt.
 *
 * @param {string} prompt
 * @param {string} workspaceParam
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
  const LANGUAGE_SET = new Set(['python', 'typescript', 'javascript', 'rust', 'go', 'dotnet', 'kotlin', 'dart', 'c#', 'html', 'css']);

  const frameworks = requiredStack.filter(s => FRAMEWORK_SET.has(s));
  const languages = requiredStack.filter(s => LANGUAGE_SET.has(s));
  const isMultiFile = (deliverableType === DELIVERABLE_TYPES.APPLICATION && deliverableType !== DELIVERABLE_TYPES.STATIC_WEBSITE) || frameworks.length >= 2 || (frameworks.includes('react') && frameworks.includes('fastapi'));

  const completionRequirements = deliverableType === DELIVERABLE_TYPES.STATIC_WEBSITE
    ? [
        'Executable working HTML5 structure with index.html',
        'Modern responsive CSS layout and styling without broken assets',
        'Browser-native execution with zero mandatory backend or database',
        'No placeholder mockups or specification-only substitutions'
      ]
    : [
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
    primaryLanguage: languages[0] || (deliverableType === DELIVERABLE_TYPES.STATIC_WEBSITE ? 'html' : 'polyglot'),
    requiresDatabase: (deliverableType !== DELIVERABLE_TYPES.STATIC_WEBSITE) && (requiredStack.includes('sqlite') || requiredStack.includes('postgres') || frameworks.includes('fastapi') || frameworks.includes('express')),
    requiresBackend: (deliverableType !== DELIVERABLE_TYPES.STATIC_WEBSITE) && (targetPlatform === 'fullstack' || frameworks.includes('fastapi') || frameworks.includes('express') || frameworks.includes('fastify')),
    requiresAuth: requiredStack.includes('auth') || requiredStack.includes('login') || rawPrompt.toLowerCase().includes('login'),
    hasExternalFiles: false,
    mandatoryFeatures: mandatoryFeatures.slice(0, 20),
    completionRequirements,
    prohibitedOperations,
    createdAt: new Date().toISOString()
  };

  // Compute deterministic hash
  const intentHash = computeIntentHash(intentData);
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
  classifyIntent: createUserIntent,
  validatePlanAgainstIntent,
  extractProductName,
  extractTargetDirectory,
  slugifyProjectName,
  extractStackTokens,
  computeIntentHash,
  inferPlatform
};
