/**
 * Security Guard & Path Boundary Enforcement Module
 * Enforces least-privilege sandbox containment, anti-traversal, junction detection, and secret redaction.
 */

const fs = require('fs');
const path = require('path');
const { ALLOWED_SANDBOX_ROOT } = require('./config');
const { defaultWorkspaceRegistry, WorkspaceRegistry, isPathContained } = require('./workspace-registry');

class SecurityError extends Error {
  constructor(message, code = 'SECURITY_VIOLATION') {
    super(message);
    this.name = 'SecurityError';
    this.code = code;
  }
}

/**
 * Validates that a workspace path is strictly contained within at least one authorized workspace root.
 * Resolves NTFS junctions, directory symlinks, traversal dots, and case differences.
 * Uses centralized Workspace Registry (Phase 10.9.1).
 *
 * @param {string} workspacePath
 * @returns {string} canonical physical workspace path
 */
function validateWorkspace(workspacePath) {
  return defaultWorkspaceRegistry.validateWorkspace(workspacePath);
}

/**
 * Validates that a target file path resolves strictly within the validated workspace.
 * Prevents traversal via '..', absolute path injection, or reparse point bypass.
 * @param {string} workspacePath Validated workspace path
 * @param {string} targetFile Relative or absolute path to target file
 * @returns {string} Canonical target file path
 */
function validateTargetPath(workspacePath, targetFile) {
  if (!targetFile || typeof targetFile !== 'string') {
    throw new SecurityError('Target file must be a non-empty string.', 'INVALID_TARGET_FILE');
  }

  const resolved = path.isAbsolute(targetFile)
    ? path.resolve(targetFile)
    : path.resolve(workspacePath, targetFile);

  const normWorkspace = path.normalize(workspacePath).toLowerCase();
  const normTarget = path.normalize(resolved).toLowerCase();

  if (!normTarget.startsWith(normWorkspace + path.sep) && normTarget !== normWorkspace) {
    throw new SecurityError(
      `SECURITY BOUNDARY VIOLATION: Target file "${targetFile}" resolves to "${resolved}" which escapes workspace "${workspacePath}".`,
      'PATH_TRAVERSAL_DETECTED'
    );
  }

  // If the target file exists, verify its realpath as well (prevents symlinked file bypass)
  if (fs.existsSync(resolved)) {
    const realTarget = fs.realpathSync.native(resolved);
    const normRealTarget = path.normalize(realTarget).toLowerCase();
    if (!normRealTarget.startsWith(normWorkspace + path.sep) && normRealTarget !== normWorkspace) {
      throw new SecurityError(
        `SECURITY BOUNDARY VIOLATION: Target file "${targetFile}" symlinks to realpath "${realTarget}" outside workspace "${workspacePath}".`,
        'SYMLINK_TRAVERSAL_DETECTED'
      );
    }
    return realTarget;
  }

  return resolved;
}

/**
 * Redacts secrets, tokens, authorization headers, cookies, and keys from strings or objects.
 * @param {string|any} input
 * @returns {string|any}
 */
function redactSecrets(input) {
  if (typeof input !== 'string') {
    if (typeof input === 'object' && input !== null) {
      try {
        const jsonStr = JSON.stringify(input);
        return JSON.parse(redactSecrets(jsonStr));
      } catch {
        return input;
      }
    }
    return input;
  }

  let text = input;

  // 1. Bearer tokens
  text = text.replace(/Bearer\s+[A-Za-z0-9_\-\.~+/]+=*/gi, 'Bearer [REDACTED]');

  // 2. Common API token formats (OpenAI, Anthropic, Gemini, GitHub)
  text = text.replace(/sk-[A-Za-z0-9_\-]{16,}/g, 'sk-[REDACTED]');
  text = text.replace(/ghp_[A-Za-z0-9]{16,}/g, 'ghp_[REDACTED]');
  text = text.replace(/AIza[0-9A-Za-z-_]{35}/g, 'AIza[REDACTED]');
  text = text.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');

  // 3. Authorization header
  text = text.replace(/Authorization:\s*(Basic|Bearer)\s+[^\r\n]+/gi, 'Authorization: [REDACTED]');

  // 4. Cookie header
  text = text.replace(/Cookie:\s*[^\r\n]+/gi, 'Cookie: [REDACTED]');

  // 5. Generic credential key-value patterns
  text = text.replace(/(password|passwd|auth_token|api_key|client_secret|private_key)\s*[:=]\s*["']?([^\s"',;]+)["']?/gi, '$1=[REDACTED]');

  return text;
}

/**
 * Validates Git command safety. Strictly prohibits push or remote modifications.
 * @param {string[]} gitArgs
 */
function validateGitSafety(gitArgs) {
  const forbiddenPatterns = ['push', 'remote', 'credential-helper', 'fetch', 'pull'];
  for (const arg of gitArgs) {
    const lower = arg.toLowerCase().trim();
    for (const forbidden of forbiddenPatterns) {
      if (lower === forbidden || lower.startsWith(`${forbidden} `) || lower.startsWith(`--${forbidden}`)) {
        throw new SecurityError(
          `GIT OPERATION FORBIDDEN: Operation "${arg}" violates local-only git safety policy. Automated pushes or remote syncs are blocked.`,
          'FORBIDDEN_GIT_OPERATION'
        );
      }
    }
  }
}

module.exports = {
  SecurityError,
  validateWorkspace,
  validateTargetPath,
  redactSecrets,
  validateGitSafety,
  defaultWorkspaceRegistry,
  WorkspaceRegistry,
  isPathContained
};
