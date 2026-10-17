/**
 * OpenAI Codex Preflight & Trust Validation Engine (Phase 10.9.2)
 *
 * Verifies Git repository trust prerequisites and workspace authorization
 * before invoking OpenAI Codex for planning, analysis, or review.
 *
 * Distinguishes:
 * - VALID_GIT_REPO: Workspace is inside a verified, safe Git worktree.
 * - NON_GIT_AUTHORIZED_WORKSPACE: Explicitly authorized ADE workspace without Git.
 *     Uses officially supported `--skip-git-repo-check` CLI option.
 * - UNAUTHORIZED_WORKSPACE: Directory is outside all ADE authorized roots.
 * - UNSAFE_GIT_REPOSITORY: Dubious repository ownership or unsafe permissions.
 * - MISSING_GIT: Git command-line tool is not installed or not in system PATH.
 * - PROVIDER_AUTH_FAILURE: Codex CLI executable is missing or unauthenticated.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { CODEX_EXE } = require('./config');
const { defaultWorkspaceRegistry, SecurityError } = require('./workspace-registry');

const CODEX_PREFLIGHT_STATUS = Object.freeze({
  VALID_GIT_REPO: 'VALID_GIT_REPO',
  NON_GIT_AUTHORIZED_WORKSPACE: 'NON_GIT_AUTHORIZED_WORKSPACE',
  UNAUTHORIZED_WORKSPACE: 'UNAUTHORIZED_WORKSPACE',
  UNSAFE_GIT_REPOSITORY: 'UNSAFE_GIT_REPOSITORY',
  MISSING_GIT: 'MISSING_GIT',
  PROVIDER_AUTH_FAILURE: 'PROVIDER_AUTH_FAILURE'
});

class CodexPreflightError extends Error {
  constructor(status, message, details = {}) {
    super(`Codex Preflight Check Failed [${status}]: ${message}`);
    this.name = 'CodexPreflightError';
    this.status = status;
    this.code = status;
    this.details = details;
  }
}

/**
 * Performs comprehensive preflight check on a workspace directory before invoking Codex CLI.
 *
 * @param {string} workspacePath Candidate workspace directory
 * @param {object} [options]
 * @param {object} [options.registry] WorkspaceRegistry instance override
 * @param {string} [options.executable] Codex CLI executable path override
 * @param {boolean} [options.allowNonGit=true] Whether to permit authorized non-Git workspaces via --skip-git-repo-check
 * @returns {{
 *   ok: boolean,
 *   status: string,
 *   workspacePath: string,
 *   isGit: boolean,
 *   cliOptions: string[],
 *   details: string,
 *   error: string|null,
 *   gitVersion?: string
 * }}
 */
function checkCodexPreflight(workspacePath, options = {}) {
  const resolvedPath = path.resolve(workspacePath);
  const registry = options.registry || defaultWorkspaceRegistry;
  const codexExe = options.executable || CODEX_EXE;
  const allowNonGit = options.allowNonGit !== false;

  const result = {
    ok: true,
    status: CODEX_PREFLIGHT_STATUS.VALID_GIT_REPO,
    workspacePath: resolvedPath,
    isGit: false,
    cliOptions: [],
    details: '',
    error: null
  };

  // 1. Verify ADE Workspace Authorization (Never bypass ADE workspace authorization!)
  try {
    const canonicalWorkspace = registry.validateWorkspace(resolvedPath);
    result.authorization = {
      authorized: true,
      canonicalWorkspace
    };
  } catch (err) {
    result.ok = false;
    result.status = CODEX_PREFLIGHT_STATUS.UNAUTHORIZED_WORKSPACE;
    result.error = `Workspace directory "${resolvedPath}" is not within any ADE authorized workspace root: ${err.message}`;
    return result;
  }

  // 2. Verify Codex Executable & Provider Readiness
  let codexExists = false;
  if (codexExe && fs.existsSync(codexExe)) {
    codexExists = true;
  } else if (codexExe && !codexExe.includes('/') && !codexExe.includes('\\')) {
    try {
      const probeCmd = process.platform === 'win32' ? `where "${codexExe}"` : `which "${codexExe}"`;
      execSync(probeCmd, { stdio: 'ignore' });
      codexExists = true;
    } catch {
      codexExists = false;
    }
  }

  if (!codexExists) {
    result.ok = false;
    result.status = CODEX_PREFLIGHT_STATUS.PROVIDER_AUTH_FAILURE;
    result.error = `OpenAI Codex CLI executable not found on disk or PATH: "${codexExe}". Provider authentication / runtime unavailable.`;
    return result;
  }

  // 3. Verify Git Toolchain Presence
  let gitVersion = '';
  try {
    gitVersion = execSync('git --version', {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8'
    }).trim();
    result.gitVersion = gitVersion;
  } catch (err) {
    result.ok = false;
    result.status = CODEX_PREFLIGHT_STATUS.MISSING_GIT;
    result.error = 'Git command-line executable not found in system PATH. Git is required for repository analysis and change tracking.';
    return result;
  }

  // 4. Inspect Workspace Git Repository State & Trust
  let isInsideWorkTree = false;
  try {
    const gitCheck = execSync('git rev-parse --is-inside-work-tree', {
      cwd: resolvedPath,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8'
    }).trim();
    isInsideWorkTree = gitCheck === 'true';
  } catch (err) {
    const errOutput = (err.stderr || err.stdout || err.message || '').toString();
    if (errOutput.includes('detected dubious ownership')) {
      result.ok = false;
      result.status = CODEX_PREFLIGHT_STATUS.UNSAFE_GIT_REPOSITORY;
      result.error = `Git detected dubious ownership or unsafe repository permissions at "${resolvedPath}". Refusing to execute in untrusted repository.`;
      return result;
    }
    // Not inside a work tree
    isInsideWorkTree = false;
  }

  // Double-check repository safety if git reported inside worktree
  if (isInsideWorkTree) {
    try {
      execSync('git status --porcelain', {
        cwd: resolvedPath,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8'
      });
    } catch (err) {
      const errOutput = (err.stderr || err.stdout || err.message || '').toString();
      if (errOutput.includes('detected dubious ownership')) {
        result.ok = false;
        result.status = CODEX_PREFLIGHT_STATUS.UNSAFE_GIT_REPOSITORY;
        result.error = `Git status failed due to dubious ownership in repository at "${resolvedPath}".`;
        return result;
      }
    }

    result.ok = true;
    result.isGit = true;
    result.isGitRepo = true;
    result.status = CODEX_PREFLIGHT_STATUS.VALID_GIT_REPO;
    result.cliOptions = [];
    result.details = `Valid Git repository verified (${gitVersion}). Standard execution path enabled.`;
    return result;
  }

  // 5. Explicitly Authorized Non-Git Workspace
  // Directory is verified by ADE centralized registry, but is not a Git repo.
  // Support safe and documented execution path using officially supported CLI options: --skip-git-repo-check
  if (!allowNonGit) {
    result.ok = false;
    result.isGit = false;
    result.isGitRepo = false;
    result.status = CODEX_PREFLIGHT_STATUS.NON_GIT_AUTHORIZED_WORKSPACE;
    result.error = `Directory "${resolvedPath}" is not a Git repository, and non-Git execution was disallowed.`;
    return result;
  }

  result.ok = true;
  result.isGit = false;
  result.isGitRepo = false;
  result.status = CODEX_PREFLIGHT_STATUS.NON_GIT_AUTHORIZED_WORKSPACE;
  result.cliOptions = ['--skip-git-repo-check'];
  result.details = `Authorized non-Git workspace. Running Codex CLI with officially supported --skip-git-repo-check option.`;
  return result;
}

module.exports = {
  CODEX_PREFLIGHT_STATUS,
  CODEX_STATUS: CODEX_PREFLIGHT_STATUS,
  CodexPreflightError,
  checkCodexPreflight
};
