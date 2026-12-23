/**
 * Task Contract Engine (Phase 10.3.1)
 * Enforces immutable, validated, versioned execution contracts for multi-agent workflows.
 * Prevents scope drift, unapproved file modifications, and prompt distortion.
 */

const crypto = require('crypto');
const path = require('path');
const { validateTargetPath, SecurityError } = require('./security');

const CONTRACT_VERSION = '1.0';

const ORCHESTRATION_GOVERNANCE_PATTERNS = [
  /checkpoints?\.json/i,
  /analyst[-_]verification.*\.json/i,
  /qa[-_]review.*\.json/i,
  /evidence[-_]manifest.*\.json/i,
  /task[-_]plan.*\.json/i,
  /task[-_]contract.*\.json/i
];

function isOrchestrationGovernanceFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  return ORCHESTRATION_GOVERNANCE_PATTERNS.some(p => p.test(filePath));
}

class TaskContractError extends Error {
  constructor(message, code = 'CONTRACT_INVALID') {
    super(`TASK CONTRACT VIOLATION: ${message}`);
    this.name = 'TaskContractError';
    this.code = code;
  }
}

/**
 * Computes a deterministic SHA-256 digest of the contract's immutable content.
 */
function computeContractHash(contractData) {
  const normalized = {
    taskId: contractData.taskId,
    originalRequest: contractData.originalRequest,
    workspaceRoot: contractData.workspaceRoot,
    targetFiles: (contractData.targetFiles || []).slice().sort(),
    allowedModifications: (contractData.allowedModifications || []).slice().sort(),
    allowedDirectories: (contractData.allowedDirectories || []).slice().sort(),
    forbiddenPaths: (contractData.forbiddenPaths || []).slice().sort(),
    acceptanceCriteria: contractData.acceptanceCriteria || [],
    implementationInstructions: contractData.implementationInstructions || '',
    allowedCommands: (contractData.allowedCommands || []).slice().sort(),
    testStrategy: contractData.testStrategy || null,
    requiredArtifacts: (contractData.requiredArtifacts || []).slice().sort(),
    projectProfile: contractData.projectProfile || 'generic-polyglot',
    projectRoot: contractData.projectRoot || null,
    platformConstraints: contractData.platformConstraints || null,
    version: CONTRACT_VERSION
  };

  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

/**
 * Normalizes a file path relative to the workspace root, using forward slashes.
 */
function normalizeRelativePath(workspaceRoot, targetPath) {
  const resolved = path.resolve(workspaceRoot, targetPath);
  let rel = path.relative(workspaceRoot, resolved).replace(/\\/g, '/');
  if (rel === '' || rel === '.') return '.';
  return rel;
}

/**
 * Validates and freezes an execution contract produced by the coordinator / analyst.
 *
 * @param {object} params
 * @param {string} params.taskId
 * @param {string} params.originalRequest
 * @param {string} params.workspaceRoot
 * @param {string|string[]} params.targetFiles
 * @param {string[]} [params.allowedModifications]
 * @param {string[]} [params.forbiddenPaths]
 * @param {string[]} params.acceptanceCriteria
 * @param {string} params.implementationInstructions
 * @param {string[]} [params.allowedCommands]
 * @param {object} [params.testStrategy]
 * @param {string[]} [params.requiredArtifacts]
 * @returns {Readonly<object>} Immutable validated task contract
 */
function createTaskContract(params) {
  if (!params || typeof params !== 'object') {
    throw new TaskContractError('Task contract specification must be a non-null object.');
  }

  const {
    taskId,
    originalRequest,
    workspaceRoot,
    targetFiles: rawTargetFiles,
    taskDescription,
    acceptanceCriteria,
    implementationInstructions,
    allowedModifications: rawAllowed,
    allowedDirectories: rawAllowedDirs,
    projectRoot: rawProjectRoot,
    userIntent: rawUserIntent,
    forbiddenPaths: rawForbidden,
    allowedCommands = [],
    testStrategy = null,
    requiredArtifacts = []
  } = params;

  if (!taskId || typeof taskId !== 'string' || !taskId.trim()) {
    throw new TaskContractError('Field "taskId" is required.');
  }
  if (!originalRequest || typeof originalRequest !== 'string' || !originalRequest.trim()) {
    throw new TaskContractError('Field "originalRequest" is required.');
  }
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) {
    throw new TaskContractError('Field "workspaceRoot" is required.');
  }

  // Normalize target files and separate application deliverables from internal orchestration evidence
  const rawList = Array.isArray(rawTargetFiles)
    ? rawTargetFiles
    : rawTargetFiles ? [rawTargetFiles] : [];

  const appTargetFiles = rawList.filter(tf => !isOrchestrationGovernanceFile(tf));
  const targetFilesList = appTargetFiles.length > 0 ? appTargetFiles : rawList;

  if (targetFilesList.length === 0) {
    throw new TaskContractError('Contract must define at least one target file in "targetFiles".');
  }

  const validatedTargetFiles = [];
  for (const tf of targetFilesList) {
    if (!tf || typeof tf !== 'string' || !tf.trim()) {
      throw new TaskContractError('Target file entries must be non-empty strings.');
    }
    // Verify target file path stays within workspaceRoot
    validateTargetPath(workspaceRoot, tf);
    const rel = normalizeRelativePath(workspaceRoot, tf);
    validatedTargetFiles.push(rel);
  }

  // Acceptance criteria validation
  if (!Array.isArray(acceptanceCriteria) || acceptanceCriteria.length === 0) {
    throw new TaskContractError('Field "acceptanceCriteria" must be a non-empty array.');
  }
  for (let i = 0; i < acceptanceCriteria.length; i++) {
    const c = acceptanceCriteria[i];
    if (typeof c !== 'string' || !c.trim()) {
      throw new TaskContractError(`Acceptance criterion #${i + 1} must be a non-empty string.`);
    }
  }

  if (!implementationInstructions || typeof implementationInstructions !== 'string' || !implementationInstructions.trim()) {
    throw new TaskContractError('Field "implementationInstructions" is required.');
  }

  // Allowed modifications default to the validated target files unless specified
  const allowedModifications = (rawAllowed && Array.isArray(rawAllowed) && rawAllowed.length > 0)
    ? rawAllowed.map((p) => normalizeRelativePath(workspaceRoot, p))
    : [...validatedTargetFiles];

  // Allowed directories (Phase 10.9)
  const allowedDirectories = (rawAllowedDirs && Array.isArray(rawAllowedDirs))
    ? rawAllowedDirs.map((d) => normalizeRelativePath(workspaceRoot, d))
    : [];

  // Forbidden paths default to other existing code files or standard exclusions
  const forbiddenPaths = (rawForbidden && Array.isArray(rawForbidden))
    ? rawForbidden.map((p) => normalizeRelativePath(workspaceRoot, p))
    : [];

  const contractData = {
    taskId,
    originalRequest: originalRequest.trim(),
    workspaceRoot: path.resolve(workspaceRoot),
    projectRoot: rawProjectRoot ? path.resolve(rawProjectRoot) : path.resolve(workspaceRoot),
    userIntent: rawUserIntent || null,
    targetFiles: validatedTargetFiles,
    taskDescription: (taskDescription || originalRequest).trim(),
    allowedModifications,
    allowedDirectories,
    forbiddenPaths,
    acceptanceCriteria: acceptanceCriteria.map((c) => c.trim()),
    implementationInstructions: implementationInstructions.trim(),
    allowedCommands: Array.isArray(allowedCommands) ? allowedCommands : [],
    testStrategy: testStrategy || { autoDetect: true },
    requiredArtifacts: Array.isArray(requiredArtifacts) && requiredArtifacts.length > 0
      ? requiredArtifacts
      : [...validatedTargetFiles],
    projectProfile: params.projectProfile || 'generic-polyglot',
    platformConstraints: params.platformConstraints || null,
    detectedToolchains: Array.isArray(params.detectedToolchains) ? params.detectedToolchains : [],
    contractVersion: CONTRACT_VERSION,
    createdAt: new Date().toISOString()
  };

  const contractHash = computeContractHash(contractData);
  contractData.contractHash = contractHash;

  // Deep freeze for immutability
  return Object.freeze({
    ...contractData,
    targetFiles: Object.freeze([...contractData.targetFiles]),
    allowedModifications: Object.freeze([...contractData.allowedModifications]),
    allowedDirectories: Object.freeze([...contractData.allowedDirectories]),
    userIntent: contractData.userIntent ? Object.freeze({ ...contractData.userIntent }) : null,
    forbiddenPaths: Object.freeze([...contractData.forbiddenPaths]),
    acceptanceCriteria: Object.freeze([...contractData.acceptanceCriteria]),
    allowedCommands: Object.freeze([...contractData.allowedCommands]),
    requiredArtifacts: Object.freeze([...contractData.requiredArtifacts]),
    testStrategy: Object.freeze({ ...contractData.testStrategy }),
    detectedToolchains: Object.freeze([...contractData.detectedToolchains])
  });
}

/**
 * Builds a contract from an analyst plan object and original task request.
 */
function createContractFromPlan(plan, originalRequest, workspaceRoot, options = {}) {
  if (!plan || typeof plan !== 'object') {
    throw new TaskContractError('Analyst plan must be a non-null object.');
  }

  const targetFilesList = Array.isArray(plan.targetFiles) && plan.targetFiles.length > 0
    ? plan.targetFiles
    : plan.targetFile ? [plan.targetFile] : [];

  if (targetFilesList.length === 0) {
    throw new TaskContractError('Analyst plan is missing "targetFiles" or "targetFile".');
  }

  const allowedDirs = Array.isArray(plan.allowedDirectories) && plan.allowedDirectories.length > 0
    ? plan.allowedDirectories
    : (options.allowedDirectories || []);

  return createTaskContract({
    taskId: plan.taskId || options.taskId || `TASK-${Date.now()}`,
    originalRequest,
    workspaceRoot,
    targetFiles: targetFilesList,
    taskDescription: plan.taskDescription || originalRequest,
    acceptanceCriteria: plan.acceptanceCriteria,
    implementationInstructions: plan.implementationInstructions || plan.taskDescription || originalRequest,
    allowedModifications: plan.allowedModifications || targetFilesList,
    allowedDirectories: allowedDirs,
    projectRoot: options.projectRoot || plan.projectRoot || workspaceRoot,
    userIntent: options.userIntent || plan.userIntent || null,
    testStrategy: plan.testStrategy || { autoDetect: true },
    requiredArtifacts: plan.requiredArtifacts || targetFilesList,
    projectProfile: options.projectProfile || plan.projectProfile || 'generic-polyglot',
    platformConstraints: options.platformConstraints || plan.platformConstraints || null,
    detectedToolchains: options.detectedToolchains || plan.detectedToolchains || []
  });
}

module.exports = {
  createTaskContract,
  createContractFromPlan,
  computeContractHash,
  TaskContractError,
  CONTRACT_VERSION,
  isOrchestrationGovernanceFile
};
