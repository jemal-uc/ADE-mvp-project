/**
 * Project Root Isolation & Directory Confinement Module (Phase 10.9)
 * Separates ADE workspace root, task-specific project root, and validation output.
 * Ensures project intelligence and validation inspect the isolated task directory,
 * preventing contamination from pre-existing or unrelated parent workspace files.
 */

const fs = require('fs');
const path = require('path');
const { validateTargetPath, SecurityError } = require('./security');

/**
 * Resolves distinct directories for a task execution.
 *
 * @param {string} workspaceRoot Main ADE workspace sandbox
 * @param {object} [intent] Optional UserIntentSpecification
 * @param {object} [options]
 * @returns {object} Isolated path mapping
 */
function resolveProjectRoots(workspaceRoot, intentOrPrompt = null, options = {}) {
  const resolvedWorkspace = path.resolve(workspaceRoot);

  let intent = null;
  if (typeof intentOrPrompt === 'string') {
    const { createUserIntent } = require('./intent');
    intent = createUserIntent(intentOrPrompt, resolvedWorkspace);
  } else if (intentOrPrompt && typeof intentOrPrompt === 'object') {
    intent = intentOrPrompt;
  }

  let targetDirName = options.projectDirectory || options.targetDirectory || null;
  if (!targetDirName && intent && intent.targetDirectory) {
    targetDirName = intent.targetDirectory;
  }

  // If a specific project directory is identified, project root is nested inside workspaceRoot
  const projectRoot = targetDirName
    ? path.join(resolvedWorkspace, targetDirName)
    : resolvedWorkspace;

  // Validate that projectRoot stays inside workspaceRoot
  validateTargetPath(resolvedWorkspace, projectRoot);

  const validationDir = path.join(projectRoot, '.validation');

  return {
    workspaceRoot: resolvedWorkspace,
    projectRoot,
    targetDirName,
    relativeProjectDir: targetDirName,
    validationDir,
    isIsolatedSubdirectory: projectRoot !== resolvedWorkspace
  };
}

/**
 * Prepares the task project root directory on disk, ensuring it exists and is clean.
 *
 * @param {string} projectRoot
 * @returns {{ initialized: boolean, preExistingFileCount: number }}
 */
function prepareProjectDirectory(projectRoot) {
  if (!fs.existsSync(projectRoot)) {
    fs.mkdirSync(projectRoot, { recursive: true });
    return { initialized: true, preExistingFileCount: 0 };
  }

  let fileCount = 0;
  try {
    const entries = fs.readdirSync(projectRoot);
    fileCount = entries.filter(e => !e.startsWith('.')).length;
  } catch {}

  return { initialized: false, preExistingFileCount: fileCount };
}

/**
 * Checks whether a given relative or absolute path resides strictly within the projectRoot.
 *
 * @param {string} projectRoot
 * @param {string} targetPath
 * @returns {boolean}
 */
function isPathInsideProject(projectRoot, targetPath) {
  const resolvedTarget = path.resolve(projectRoot, targetPath);
  const rel = path.relative(projectRoot, resolvedTarget);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

module.exports = {
  resolveProjectRoots,
  prepareProjectDirectory,
  isPathInsideProject
};
