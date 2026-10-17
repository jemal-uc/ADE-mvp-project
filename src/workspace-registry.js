/**
 * Centralized Authorized Workspace Root Registry (Phase 10.9.1)
 * Enforces multi-root workspace authorization, canonical Windows path containment,
 * anti-traversal, NTFS junction defense, and directory permission validation.
 */

const fs = require('fs');
const path = require('path');
const { ALLOWED_SANDBOX_ROOT } = require('./config');
const dbModule = require('./db');

class SecurityError extends Error {
  constructor(message, code = 'SECURITY_VIOLATION') {
    super(message);
    this.name = 'SecurityError';
    this.code = code;
  }
}

/**
 * Checks whether a candidate path is strictly contained within or equal to an authorized root path.
 * Enforces segment-delimiter boundaries, drive matching, and case-insensitive Windows comparisons.
 * Never uses a naive startsWith comparison.
 *
 * @param {string} candidatePath Canonical candidate path
 * @param {string} rootPath Canonical root path
 * @returns {boolean}
 */
function isPathContained(candidatePath, rootPath) {
  if (!candidatePath || !rootPath) return false;

  const normCandidate = path.normalize(candidatePath).toLowerCase();
  const normRoot = path.normalize(rootPath).toLowerCase();

  // 1. Drive matching
  const candidateRoot = path.parse(normCandidate).root;
  const rootRoot = path.parse(normRoot).root;
  if (candidateRoot !== rootRoot) {
    return false;
  }

  // 2. Exact match
  if (normCandidate === normRoot) {
    return true;
  }

  // 3. Parent traversal check via relative
  const rel = path.relative(normRoot, normCandidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return false;
  }

  // 4. Strict segment-boundary delimiter check (blocks sibling attacks like C:\sandbox_evil vs C:\sandbox)
  const rootWithSep = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normCandidate.startsWith(rootWithSep);
}

/**
 * Probes whether a path targets a protected system directory or unrestricted drive/profile root.
 * @param {string} canonicalPath
 * @returns {{ isBlocked: boolean, reason?: string }}
 */
function checkProtectedSystemPath(canonicalPath) {
  const norm = path.normalize(canonicalPath).toLowerCase();
  const parsed = path.parse(norm);

  // 1. Entire drive root (e.g. C:\ or D:\)
  if (norm === parsed.root.toLowerCase() || norm === parsed.root.toLowerCase().replace(/\\$/, '')) {
    return {
      isBlocked: true,
      reason: `Cannot authorize entire drive root "${canonicalPath}". Authorization must target a dedicated workspace folder.`
    };
  }

  // 2. Windows system directories
  const sysRoot = (process.env.SystemRoot || 'C:\\Windows').toLowerCase();
  if (norm === sysRoot || norm.startsWith(sysRoot + path.sep)) {
    return {
      isBlocked: true,
      reason: `Cannot authorize Windows operating system directory "${canonicalPath}".`
    };
  }

  // 3. Program Files directories
  const progFiles = (process.env.ProgramFiles || 'C:\\Program Files').toLowerCase();
  if (norm === progFiles || norm.startsWith(progFiles + path.sep)) {
    return {
      isBlocked: true,
      reason: `Cannot authorize Program Files directory "${canonicalPath}".`
    };
  }

  const progFilesX86 = (process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase();
  if (norm === progFilesX86 || norm.startsWith(progFilesX86 + path.sep)) {
    return {
      isBlocked: true,
      reason: `Cannot authorize 32-bit Program Files directory "${canonicalPath}".`
    };
  }

  const progData = (process.env.ProgramData || 'C:\\ProgramData').toLowerCase();
  if (norm === progData || norm.startsWith(progData + path.sep)) {
    return {
      isBlocked: true,
      reason: `Cannot authorize ProgramData directory "${canonicalPath}".`
    };
  }

  // 4. User profile root directly (e.g. C:\Users\berto directly without a subfolder)
  const userProfile = (process.env.USERPROFILE || '').toLowerCase();
  if (userProfile && norm === userProfile) {
    return {
      isBlocked: true,
      reason: `Cannot authorize user home directory "${canonicalPath}" directly. Select a specific subfolder (e.g. Projects, Workspace, or Downloads).`
    };
  }

  const usersDir = path.dirname(userProfile || 'C:\\Users\\default').toLowerCase();
  if (norm === usersDir) {
    return {
      isBlocked: true,
      reason: `Cannot authorize multi-user root directory "${canonicalPath}".`
    };
  }

  return { isBlocked: false };
}

/**
 * Checks directory existence and tests read and write access by writing a temporary probe file.
 * @param {string} dirPath
 * @returns {{ accessible: boolean, isWritable: boolean, error?: string, code?: string }}
 */
function probeDirectoryAccess(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return {
      accessible: false,
      isWritable: false,
      error: `Directory does not exist: "${dirPath}".`,
      code: 'DIRECTORY_NOT_FOUND'
    };
  }

  try {
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      return {
        accessible: false,
        isWritable: false,
        error: `Path is a file, not a directory: "${dirPath}".`,
        code: 'NOT_A_DIRECTORY'
      };
    }
  } catch (err) {
    return {
      accessible: false,
      isWritable: false,
      error: `Failed to inspect directory: ${err.message}`,
      code: 'INSPECT_ERROR'
    };
  }

  // Probe write permissions
  const probeFile = path.join(dirPath, `.ade-probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  try {
    fs.writeFileSync(probeFile, 'ade-probe', 'utf8');
    fs.unlinkSync(probeFile);
    return { accessible: true, isWritable: true };
  } catch (err) {
    try { if (fs.existsSync(probeFile)) fs.unlinkSync(probeFile); } catch {}
    return {
      accessible: true,
      isWritable: false,
      error: `Directory is read-only or permission is denied: ${err.message}`,
      code: 'PERMISSION_DENIED'
    };
  }
}

class WorkspaceRegistry {
  constructor(options = {}) {
    this._useDb = options.useDb !== false;
    this._inMemoryRoots = new Map();
    // Default fallback in-memory root for standalone non-DB test contexts
    const defaultCanonical = path.resolve(ALLOWED_SANDBOX_ROOT);
    this._inMemoryRoots.set('ROOT-DEFAULT-SANDBOX', {
      id: 'ROOT-DEFAULT-SANDBOX',
      name: 'Default Sandbox',
      canonicalPath: defaultCanonical,
      status: 'ACTIVE',
      isDefault: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  }

  /**
   * Lists all authorized workspace roots from SQLite (or in-memory fallback).
   * @param {boolean} includeRevoked
   * @returns {Array<object>}
   */
  listRoots(includeRevoked = false) {
    if (this._useDb) {
      try {
        if (typeof dbModule.listAuthorizedRoots === 'function') {
          const roots = dbModule.listAuthorizedRoots(includeRevoked);
          if (roots && roots.length > 0) return roots;
        }
      } catch {}
    }

    const list = Array.from(this._inMemoryRoots.values());
    return includeRevoked ? list : list.filter(r => r.status === 'ACTIVE');
  }

  /**
   * Retrieves an authorized root by ID.
   * @param {string} id
   * @returns {object|null}
   */
  getRootById(id) {
    if (this._useDb) {
      try {
        if (typeof dbModule.getAuthorizedRootById === 'function') {
          const root = dbModule.getAuthorizedRootById(id);
          if (root) return root;
        }
      } catch {}
    }
    return this._inMemoryRoots.get(id) || null;
  }

  /**
   * Retrieves an authorized root by its exact canonical path.
   * @param {string} canonicalPath
   * @returns {object|null}
   */
  getRootByPath(canonicalPath) {
    if (this._useDb) {
      try {
        if (typeof dbModule.getAuthorizedRootByPath === 'function') {
          const root = dbModule.getAuthorizedRootByPath(canonicalPath);
          if (root) return root;
        }
      } catch {}
    }

    const norm = path.normalize(canonicalPath).toLowerCase();
    for (const r of this._inMemoryRoots.values()) {
      if (path.normalize(r.canonicalPath).toLowerCase() === norm) {
        return r;
      }
    }
    return null;
  }

  /**
   * Returns the designated default workspace root.
   * @returns {object|null}
   */
  getDefaultRoot() {
    const roots = this.listRoots(false);
    return roots.find(r => r.isDefault) || roots[0] || null;
  }

  /**
   * Designates a root as default.
   * @param {string} id
   * @returns {object}
   */
  setDefaultRoot(id) {
    const root = this.getRootById(id);
    if (!root) {
      throw new SecurityError(`Authorized root with ID "${id}" does not exist.`, 'ROOT_NOT_FOUND');
    }
    if (root.status !== 'ACTIVE') {
      throw new SecurityError(`Cannot set inactive or revoked root "${id}" as default.`, 'ROOT_NOT_ACTIVE');
    }

    if (this._useDb) {
      try {
        if (typeof dbModule.setDefaultAuthorizedRoot === 'function') {
          return dbModule.setDefaultAuthorizedRoot(id);
        }
      } catch {}
    }

    for (const r of this._inMemoryRoots.values()) {
      r.isDefault = (r.id === id);
    }
    return this.getRootById(id);
  }

  /**
   * Authorizes a new workspace root after strict validation.
   *
   * @param {object} params
   * @param {string} params.path Target directory path
   * @param {string} [params.name] Display name
   * @param {boolean} [params.isDefault] Whether to set as default root
   * @returns {object} Authorized root record
   */
  addRoot({ path: inputPath, name, isDefault = false }) {
    if (!inputPath || typeof inputPath !== 'string' || !inputPath.trim()) {
      throw new SecurityError('Workspace root directory path must be a non-empty string.', 'INVALID_WORKSPACE_PATH');
    }

    const resolved = path.resolve(inputPath.trim());

    // 1. Verify existence
    if (!fs.existsSync(resolved)) {
      throw new SecurityError(`Workspace root directory does not exist: "${resolved}".`, 'DIRECTORY_NOT_FOUND');
    }

    // 2. Verify is directory
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new SecurityError(`Workspace root path must be a directory, not a file: "${resolved}".`, 'NOT_A_DIRECTORY');
    }

    // 3. Resolve canonical physical realpath (resolves NTFS junctions/symlinks)
    let canonicalPath;
    try {
      canonicalPath = fs.realpathSync.native(resolved);
    } catch (err) {
      throw new SecurityError(`Failed to resolve canonical path for "${resolved}": ${err.message}`, 'REALPATH_ERROR');
    }

    // 4. Blacklist protected system paths (C:\, System32, Program Files, User Profile directly)
    const protectedCheck = checkProtectedSystemPath(canonicalPath);
    if (protectedCheck.isBlocked) {
      throw new SecurityError(`SECURITY VIOLATION: ${protectedCheck.reason}`, 'PROTECTED_SYSTEM_DIRECTORY');
    }

    // 5. Test read and write permissions
    const probe = probeDirectoryAccess(canonicalPath);
    if (!probe.isWritable) {
      throw new SecurityError(`Directory write test failed: ${probe.error}`, probe.code || 'PERMISSION_DENIED');
    }

    // 6. Check existing root authorization
    const existing = this.getRootByPath(canonicalPath);
    if (existing) {
      if (existing.status === 'ACTIVE') {
        if (isDefault && !existing.isDefault) {
          this.setDefaultRoot(existing.id);
        }
        return this.getRootById(existing.id);
      } else {
        // Re-activate revoked root
        if (this._useDb) {
          try {
            if (typeof dbModule.updateAuthorizedRoot === 'function') {
              return dbModule.updateAuthorizedRoot(existing.id, {
                status: 'ACTIVE',
                isDefault: Boolean(isDefault),
                name: name || existing.name
              });
            }
          } catch {}
        }
      }
    }

    const displayName = (name && name.trim()) || path.basename(canonicalPath) || canonicalPath;
    const rootId = `ROOT-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    if (this._useDb) {
      try {
        if (typeof dbModule.insertAuthorizedRoot === 'function') {
          return dbModule.insertAuthorizedRoot({
            id: rootId,
            name: displayName,
            canonicalPath,
            status: 'ACTIVE',
            isDefault: Boolean(isDefault)
          });
        }
      } catch {}
    }

    const record = {
      id: rootId,
      name: displayName,
      canonicalPath,
      status: 'ACTIVE',
      isDefault: Boolean(isDefault),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (isDefault) {
      for (const r of this._inMemoryRoots.values()) r.isDefault = false;
    }
    this._inMemoryRoots.set(rootId, record);
    return record;
  }

  /**
   * Revokes / removes an authorized workspace root.
   * Protects active tasks from having their root removed.
   *
   * @param {string} id Root ID to revoke
   * @returns {boolean}
   */
  removeRoot(id) {
    const root = this.getRootById(id);
    if (!root) {
      throw new SecurityError(`Workspace root "${id}" not found.`, 'ROOT_NOT_FOUND');
    }

    // Protect the primary sandbox root from being revoked
    if (id === 'ROOT-DEFAULT-SANDBOX') {
      throw new SecurityError(
        'The Default Sandbox root is protected and cannot be revoked.',
        'CANNOT_REVOKE_DEFAULT_SANDBOX'
      );
    }

    // Prevent removing the only remaining authorized root
    const activeRoots = this.listRoots(false);
    if (activeRoots.length <= 1 && activeRoots[0].id === id) {
      throw new SecurityError(
        'Cannot remove the only remaining authorized workspace root. Authorize another root first.',
        'CANNOT_REMOVE_ONLY_ROOT'
      );
    }

    // Prevent removing a root with currently active tasks running within it
    if (this._useDb) {
      try {
        if (typeof dbModule.hasActiveTasksInPath === 'function') {
          const hasActive = dbModule.hasActiveTasksInPath(root.canonicalPath);
          if (hasActive) {
            throw new SecurityError(
              `Cannot remove workspace root "${root.name}" (${root.canonicalPath}) while tasks are actively executing within it. Cancel or complete active tasks first.`,
              'ACTIVE_TASKS_IN_ROOT'
            );
          }
        }
      } catch (err) {
        if (err instanceof SecurityError) throw err;
      }

      try {
        if (typeof dbModule.deleteAuthorizedRoot === 'function') {
          const deleted = dbModule.deleteAuthorizedRoot(id);
          if (deleted && root.isDefault) {
            // If default was removed, promote the next active root as default
            const remaining = this.listRoots(false);
            if (remaining.length > 0) {
              this.setDefaultRoot(remaining[0].id);
            }
          }
          return deleted;
        }
      } catch {}
    }

    this._inMemoryRoots.delete(id);
    return true;
  }

  /**
   * Centralized workspace validator used across the entire orchestration engine and API.
   * Validates that workspacePath exists, resolves NTFS junctions, and is strictly contained
   * within at least ONE active authorized workspace root.
   *
   * @param {string} workspacePath Candidate workspace path
   * @returns {string} Canonical physical realpath of the workspace
   */
  validateWorkspace(workspacePath) {
    if (!workspacePath || typeof workspacePath !== 'string' || !workspacePath.trim()) {
      throw new SecurityError('Workspace path must be a non-empty string.', 'INVALID_WORKSPACE_PATH');
    }

    const resolved = path.resolve(workspacePath.trim());
    if (!fs.existsSync(resolved)) {
      throw new SecurityError(`Workspace path does not exist: "${resolved}"`, 'WORKSPACE_NOT_FOUND');
    }

    // Resolve real physical path (resolving NTFS junctions, symlinks, or reparse points)
    let realWorkspace;
    try {
      realWorkspace = fs.realpathSync.native(resolved);
    } catch (err) {
      throw new SecurityError(`Failed to resolve real path for workspace "${resolved}": ${err.message}`, 'REALPATH_ERROR');
    }

    // Fetch all active authorized roots
    const activeRoots = this.listRoots(false);
    if (!activeRoots || activeRoots.length === 0) {
      throw new SecurityError('No authorized workspace roots configured in the system.', 'NO_AUTHORIZED_ROOTS');
    }

    // Check containment against all active roots
    let matchedRoot = null;
    for (const root of activeRoots) {
      if (isPathContained(realWorkspace, root.canonicalPath)) {
        matchedRoot = root;
        break;
      }
    }

    if (!matchedRoot) {
      const authorizedList = activeRoots.map(r => `"${r.name}" (${r.canonicalPath})`).join(', ');
      throw new SecurityError(
        `SECURITY BOUNDARY VIOLATION: Workspace "${resolved}" (real: "${realWorkspace}") resolves outside all authorized workspace roots [${authorizedList}]. Authorize this root in Settings before submitting tasks.`,
        'WORKSPACE_BOUNDARY_ESCAPED'
      );
    }

    return realWorkspace;
  }

  /**
   * Non-throwing inspection helper for UI and API validation endpoints.
   *
   * @param {string} candidatePath
   * @returns {object} Validation result with diagnostic details
   */
  checkCandidatePath(candidatePath) {
    if (!candidatePath || typeof candidatePath !== 'string' || !candidatePath.trim()) {
      return {
        valid: false,
        error: 'Workspace path must be a non-empty string.',
        code: 'MISSING_WORKSPACE_PATH'
      };
    }

    const resolved = path.resolve(candidatePath.trim());
    const exists = fs.existsSync(resolved);

    let canonicalPath = null;
    let isDirectory = false;
    let isWritable = false;
    let isGitRepo = false;

    if (exists) {
      try {
        const stat = fs.statSync(resolved);
        isDirectory = stat.isDirectory();
        canonicalPath = fs.realpathSync.native(resolved);
        isGitRepo = fs.existsSync(path.join(canonicalPath, '.git'));
        const probe = probeDirectoryAccess(canonicalPath);
        isWritable = probe.isWritable;
      } catch {
        canonicalPath = resolved;
      }
    } else {
      canonicalPath = resolved;
    }

    // Match against authorized roots
    const activeRoots = this.listRoots(false);
    let matchedRoot = null;
    for (const root of activeRoots) {
      if (isPathContained(canonicalPath, root.canonicalPath)) {
        matchedRoot = root;
        break;
      }
    }

    if (!matchedRoot) {
      return {
        valid: false,
        exists,
        isDirectory,
        isWritable,
        isGitRepo,
        canonicalPath,
        name: path.basename(canonicalPath),
        authorizedRoot: null,
        code: 'WORKSPACE_BOUNDARY_ESCAPED',
        error: `Path "${resolved}" resolves outside all authorized workspace roots.`,
        suggestedRemediation: 'Authorize this folder or its parent directory in Settings -> Workspace Management.'
      };
    }

    return {
      valid: true,
      exists,
      isDirectory,
      isWritable,
      isGitRepo,
      canonicalPath,
      name: path.basename(canonicalPath),
      authorizedRoot: {
        id: matchedRoot.id,
        name: matchedRoot.name,
        canonicalPath: matchedRoot.canonicalPath
      }
    };
  }
}

// Global Singleton Registry
const defaultWorkspaceRegistry = new WorkspaceRegistry();

module.exports = {
  SecurityError,
  WorkspaceRegistry,
  defaultWorkspaceRegistry,
  isPathContained,
  checkProtectedSystemPath,
  probeDirectoryAccess
};
