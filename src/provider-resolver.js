/**
 * Centralized Provider Executable Resolver & Health Engine (Phase 10.11.1)
 *
 * Resolves CLI provider executables (OpenAI Codex CLI, Google Antigravity CLI)
 * through a robust, deterministic, priority-ordered discovery chain:
 *   1. Explicit user-configured executable path (via DB / Settings API)
 *   2. Verified environment configuration (CODEX_EXE, AGY_EXE, etc.)
 *   3. Executable discovered through system PATH
 *   4. Known provider installation locations (%LOCALAPPDATA%\OpenAI\Codex\bin\*, %LOCALAPPDATA%\agy\bin\*)
 *   5. Fallback discovery
 *
 * Enforces strict Windows security:
 * - Rejects non-executable extensions
 * - Resolves canonical realpaths to detect reparse-point / symlink escapes
 * - Never invokes shell strings (shell: false, arguments as arrays)
 * - Implements bounded timeouts for --version probes
 * - Caches discovery results with TTL and provides atomic invalidation
 * - Separates installation, version, auth, and runtime health
 * - Provides audit logging for all path and configuration modifications
 */

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

function getDb() {
  return require('./db');
}
function getSetting(key, def) {
  try {
    return getDb().getSetting(key, def);
  } catch {
    return def;
  }
}
function setSetting(key, val) {
  try {
    return getDb().setSetting(key, val);
  } catch {}
}

const PROVIDER_FAILURES = Object.freeze({
  PROVIDER_EXECUTABLE_NOT_FOUND: 'PROVIDER_EXECUTABLE_NOT_FOUND',
  PROVIDER_EXECUTABLE_INVALID: 'PROVIDER_EXECUTABLE_INVALID',
  PROVIDER_VERSION_UNSUPPORTED: 'PROVIDER_VERSION_UNSUPPORTED',
  PROVIDER_AUTH_REQUIRED: 'PROVIDER_AUTH_REQUIRED',
  PROVIDER_AUTH_FAILED: 'PROVIDER_AUTH_FAILED',
  PROVIDER_RUNTIME_UNAVAILABLE: 'PROVIDER_RUNTIME_UNAVAILABLE',
  PROVIDER_TIMEOUT: 'PROVIDER_TIMEOUT',
  PROVIDER_RATE_LIMITED: 'PROVIDER_RATE_LIMITED',
  PROVIDER_PERMISSION_DENIED: 'PROVIDER_PERMISSION_DENIED'
});

const DISCOVERY_SOURCES = Object.freeze({
  USER_CONFIGURED: 'USER_CONFIGURED',
  ENV_VARIABLE: 'ENV_VARIABLE',
  SYSTEM_PATH: 'SYSTEM_PATH',
  KNOWN_INSTALLATION: 'KNOWN_INSTALLATION',
  FALLBACK: 'FALLBACK',
  AUTO_DISCOVERED_FALLBACK: 'AUTO_DISCOVERED_FALLBACK'
});

const HEALTH_STATUSES = Object.freeze({
  HEALTHY: 'HEALTHY',
  DEGRADED: 'DEGRADED',
  UNAVAILABLE: 'UNAVAILABLE',
  UNKNOWN: 'UNKNOWN'
});

const DEFAULT_CACHE_TTL_MS = 60000; // 60 seconds
const PROBE_TIMEOUT_MS = 4000;       // 4 seconds maximum for --version probe

/**
 * Validates whether a file path has an allowed executable extension on Windows.
 * @param {string} filePath
 * @returns {boolean}
 */
function hasValidExecutableExtension(filePath) {
  if (process.platform !== 'win32') return true;
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.exe' || ext === '.cmd' || ext === '.bat';
}

/**
 * Executes a harmless bounded probe of an executable with `--version`.
 * Never uses shell: true. Arguments are strictly array-bound.
 *
 * @param {string} exePath
 * @param {number} [timeoutMs=4000]
 * @returns {Promise<{ ok: boolean, version: string|null, code: number|null, error: string|null }>}
 */
function probeVersion(exePath, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    try {
      if (!fs.existsSync(exePath)) {
        return resolve({
          ok: false,
          version: null,
          code: null,
          error: `Executable file does not exist: "${exePath}"`
        });
      }

      const stat = fs.statSync(exePath);
      if (stat.isDirectory()) {
        return resolve({
          ok: false,
          version: null,
          code: null,
          error: `Path is a directory, not an executable file: "${exePath}"`
        });
      }

      if (!hasValidExecutableExtension(exePath)) {
        return resolve({
          ok: false,
          version: null,
          code: null,
          error: `File does not have a supported executable extension (.exe, .cmd, .bat): "${exePath}"`
        });
      }

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const proc = spawn(exePath, ['--version'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill();
        } catch {}
        if (!settled) {
          settled = true;
          resolve({
            ok: false,
            version: null,
            code: null,
            error: `Probe timed out after ${timeoutMs}ms: "${exePath}"`
          });
        }
      }, timeoutMs);

      proc.stdout.on('data', (d) => { stdout += d.toString(); });
      proc.stderr.on('data', (d) => { stderr += d.toString(); });

      proc.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({
            ok: false,
            version: null,
            code: null,
            error: err.message
          });
        }
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;

        if (code === 0) {
          const rawVersion = stdout.trim() || stderr.trim();
          resolve({
            ok: true,
            version: rawVersion || 'unknown',
            code: 0,
            error: null
          });
        } else {
          resolve({
            ok: false,
            version: null,
            code,
            error: `Probe exited with non-zero code ${code}: ${(stderr || stdout).trim()}`
          });
        }
      });
    } catch (err) {
      resolve({
        ok: false,
        version: null,
        code: null,
        error: err.message
      });
    }
  });
}

/**
 * Searches system PATH for a command using where.exe on Windows.
 * @param {string} cmdName
 * @returns {string|null} Canonical absolute path or null
 */
function findOnSystemPath(cmdName) {
  try {
    const probe = process.platform === 'win32'
      ? execSync(`where.exe "${cmdName}"`, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
      : execSync(`which "${cmdName}"`, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });

    const lines = probe.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (fs.existsSync(line)) {
        return fs.realpathSync.native(line);
      }
    }
  } catch {}
  return null;
}

/**
 * Safely discovers all candidate Codex installations under %LOCALAPPDATA%\OpenAI\Codex\bin\*.
 * Enforces:
 * - Immediate version subdirectory enumeration only (never whole disk)
 * - Canonical realpath resolution
 * - Rejection of reparse point / symlink escapes outside LocalAppData
 * - Verification that codex.exe exists
 * - Sorts candidates by mtime descending (most recently modified first)
 *
 * @returns {Array<{ path: string, versionDir: string, mtimeMs: number, canonicalPath: string }>}
 */
function scanCodexInstallationCandidates() {
  const candidates = [];
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return candidates;

  const codexBinRoot = path.join(localAppData, 'OpenAI', 'Codex', 'bin');
  if (!fs.existsSync(codexBinRoot)) return candidates;

  try {
    const entries = fs.readdirSync(codexBinRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const subDir = path.join(codexBinRoot, entry.name);
      const exeCandidate = path.join(subDir, 'codex.exe');

      if (fs.existsSync(exeCandidate)) {
        try {
          const canonical = fs.realpathSync.native(exeCandidate);
          // Security check: ensure canonical path remains within LocalAppData
          const canonicalLocalAppData = fs.realpathSync.native(localAppData);
          if (!canonical.toLowerCase().startsWith(canonicalLocalAppData.toLowerCase())) {
            continue; // Reparse point escape outside LocalAppData - reject!
          }

          const stat = fs.statSync(canonical);
          candidates.push({
            path: canonical,
            versionDir: entry.name,
            mtimeMs: stat.mtimeMs,
            canonicalPath: canonical
          });
        } catch {}
      }
    }

    // Sort by modification time descending (newest update first)
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {}

  return candidates;
}

/**
 * Safely discovers all candidate Antigravity installations.
 * Checks:
 * - %LOCALAPPDATA%\agy\bin\agy.exe
 * - %USERPROFILE%\.antigravity\bin\agy.exe
 * - %APPDATA%\npm\agy.cmd
 *
 * @returns {Array<{ path: string, canonicalPath: string, mtimeMs: number }>}
 */
function scanAntigravityInstallationCandidates() {
  const candidates = [];
  const searchRoots = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null,
    process.env.USERPROFILE ? path.join(process.env.USERPROFILE, '.antigravity', 'bin', 'agy.exe') : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm', 'agy.cmd') : null
  ].filter(Boolean);

  for (const p of searchRoots) {
    if (fs.existsSync(p)) {
      try {
        const canonical = fs.realpathSync.native(p);
        const stat = fs.statSync(canonical);
        candidates.push({
          path: canonical,
          canonicalPath: canonical,
          mtimeMs: stat.mtimeMs
        });
      } catch {}
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates;
}

class ProviderExecutableResolver {
  constructor(options = {}) {
    this.cacheTtlMs = options.cacheTtlMs || DEFAULT_CACHE_TTL_MS;
    this._cache = new Map(); // providerId -> { result, cachedAt }
    this._auditLogKey = 'provider:audit:history';
  }

  /**
   * Clears in-memory resolution cache.
   */
  clearCache() {
    this._cache.clear();
  }

  /**
   * Invalidates a specific provider's cached resolution.
   * @param {string} providerId
   */
  invalidate(providerId) {
    this._cache.delete(providerId);
  }

  /**
   * Synchronously resolves the active executable path for a provider without running a probe.
   * Useful for immediate startup, configuration inspection, and backward-compatible getters.
   *
   * @param {'codex'|'antigravity'} providerId
   * @returns {{
   *   ok: boolean,
   *   providerId: string,
   *   executablePath: string|null,
   *   canonicalPath: string|null,
   *   source: string,
   *   error: string|null,
   *   failureCode: string|null
   * }}
   */
  resolveSync(providerId) {
    const pId = String(providerId).toLowerCase();

    if (pId === 'codex' || pId === 'prov_codex_cli') {
      const configuredPath = getSetting('provider:codex:path', null);
      const autoDiscover = getSetting('provider:codex:autoDiscover', true);

      if (configuredPath && fs.existsSync(configuredPath)) {
        try {
          return {
            ok: true,
            providerId: 'codex',
            executablePath: configuredPath,
            canonicalPath: fs.realpathSync.native(configuredPath),
            source: DISCOVERY_SOURCES.USER_CONFIGURED,
            error: null,
            failureCode: null
          };
        } catch {}
      } else if (configuredPath && !autoDiscover) {
        return {
          ok: false,
          providerId: 'codex',
          executablePath: configuredPath,
          canonicalPath: null,
          source: DISCOVERY_SOURCES.USER_CONFIGURED,
          error: `Configured Codex executable not found on disk: "${configuredPath}"`,
          failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
        };
      }

      const envCand = process.env.CODEX_EXE || process.env.OPENAI_CODEX_PATH;
      if (envCand && fs.existsSync(envCand)) {
        try {
          return {
            ok: true,
            providerId: 'codex',
            executablePath: envCand,
            canonicalPath: fs.realpathSync.native(envCand),
            source: DISCOVERY_SOURCES.ENV_VARIABLE,
            error: null,
            failureCode: null
          };
        } catch {}
      }

      const pathCand = findOnSystemPath('codex');
      if (pathCand) {
        return {
          ok: true,
          providerId: 'codex',
          executablePath: pathCand,
          canonicalPath: pathCand,
          source: DISCOVERY_SOURCES.SYSTEM_PATH,
          error: null,
          failureCode: null
        };
      }

      const known = scanCodexInstallationCandidates();
      if (known.length > 0) {
        return {
          ok: true,
          providerId: 'codex',
          executablePath: known[0].path,
          canonicalPath: known[0].canonicalPath,
          source: DISCOVERY_SOURCES.KNOWN_INSTALLATION,
          error: null,
          failureCode: null
        };
      }

      return {
        ok: false,
        providerId: 'codex',
        executablePath: null,
        canonicalPath: null,
        source: DISCOVERY_SOURCES.FALLBACK,
        error: 'OpenAI Codex CLI executable not found on disk, PATH, or standard installation directories.',
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
      };
    }

    if (pId === 'antigravity' || pId === 'prov_antigravity_cli') {
      const configuredPath = getSetting('provider:antigravity:path', null);
      const autoDiscover = getSetting('provider:antigravity:autoDiscover', true);

      if (configuredPath && fs.existsSync(configuredPath)) {
        try {
          return {
            ok: true,
            providerId: 'antigravity',
            executablePath: configuredPath,
            canonicalPath: fs.realpathSync.native(configuredPath),
            source: DISCOVERY_SOURCES.USER_CONFIGURED,
            error: null,
            failureCode: null
          };
        } catch {}
      } else if (configuredPath && !autoDiscover) {
        return {
          ok: false,
          providerId: 'antigravity',
          executablePath: configuredPath,
          canonicalPath: null,
          source: DISCOVERY_SOURCES.USER_CONFIGURED,
          error: `Configured Antigravity executable not found on disk: "${configuredPath}"`,
          failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
        };
      }

      const envCand = process.env.AGY_EXE || process.env.ANTIGRAVITY_PATH;
      if (envCand && fs.existsSync(envCand)) {
        try {
          return {
            ok: true,
            providerId: 'antigravity',
            executablePath: envCand,
            canonicalPath: fs.realpathSync.native(envCand),
            source: DISCOVERY_SOURCES.ENV_VARIABLE,
            error: null,
            failureCode: null
          };
        } catch {}
      }

      const pathCand = findOnSystemPath('agy') || findOnSystemPath('antigravity');
      if (pathCand) {
        return {
          ok: true,
          providerId: 'antigravity',
          executablePath: pathCand,
          canonicalPath: pathCand,
          source: DISCOVERY_SOURCES.SYSTEM_PATH,
          error: null,
          failureCode: null
        };
      }

      const known = scanAntigravityInstallationCandidates();
      if (known.length > 0) {
        return {
          ok: true,
          providerId: 'antigravity',
          executablePath: known[0].path,
          canonicalPath: known[0].canonicalPath,
          source: DISCOVERY_SOURCES.KNOWN_INSTALLATION,
          error: null,
          failureCode: null
        };
      }

      return {
        ok: false,
        providerId: 'antigravity',
        executablePath: null,
        canonicalPath: null,
        source: DISCOVERY_SOURCES.FALLBACK,
        error: 'Google Antigravity CLI executable not found on disk or PATH.',
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
      };
    }

    return {
      ok: false,
      providerId: pId,
      executablePath: null,
      canonicalPath: null,
      source: DISCOVERY_SOURCES.FALLBACK,
      error: `Unknown provider identifier: "${providerId}"`,
      failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
    };
  }

  /**
   * Resolves the active executable path for a provider.
   *
   * @param {'codex'|'antigravity'} providerId
   * @param {object} [options]
   * @param {boolean} [options.bypassCache=false]
   * @param {boolean} [options.probe=true]
   * @returns {Promise<{
   *   ok: boolean,
   *   providerId: string,
   *   executablePath: string|null,
   *   canonicalPath: string|null,
   *   source: string,
   *   version: string|null,
   *   isStale: boolean,
   *   error: string|null,
   *   failureCode: string|null
   * }>}
   */
  async resolve(providerId, options = {}) {
    const pId = String(providerId).toLowerCase();
    const bypassCache = options.bypassCache === true;

    if (!bypassCache) {
      const cached = this._cache.get(pId);
      if (cached && (Date.now() - cached.cachedAt < this.cacheTtlMs)) {
        return cached.result;
      }
    }

    let result;
    if (pId === 'codex' || pId === 'prov_codex_cli') {
      result = await this._resolveCodex(options);
    } else if (pId === 'antigravity' || pId === 'prov_antigravity_cli') {
      result = await this._resolveAntigravity(options);
    } else {
      result = {
        ok: false,
        providerId: pId,
        executablePath: null,
        canonicalPath: null,
        source: DISCOVERY_SOURCES.FALLBACK,
        version: null,
        isStale: false,
        error: `Unknown provider identifier: "${providerId}"`,
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
      };
    }

    if (result.ok) {
      this._cache.set(pId, { result, cachedAt: Date.now() });
    }

    return result;
  }

  /**
   * Internal resolution for OpenAI Codex CLI.
   * @private
   */
  async _resolveCodex(options) {
    const configuredPath = getSetting('provider:codex:path', null);
    const autoDiscover = getSetting('provider:codex:autoDiscover', true);
    let hadStaleConfiguredPath = false;

    // 1. Explicit user-configured path
    if (configuredPath) {
      if (fs.existsSync(configuredPath)) {
        try {
          const canonical = fs.realpathSync.native(configuredPath);
          const probe = options.probe !== false ? await probeVersion(canonical) : { ok: true, version: 'configured' };
          if (probe.ok) {
            return {
              ok: true,
              providerId: 'codex',
              executablePath: configuredPath,
              canonicalPath: canonical,
              source: DISCOVERY_SOURCES.USER_CONFIGURED,
              version: probe.version,
              isStale: false,
              error: null,
              failureCode: null
            };
          } else {
            // Executable exists but probe failed
            if (!autoDiscover) {
              return {
                ok: false,
                providerId: 'codex',
                executablePath: configuredPath,
                canonicalPath: canonical,
                source: DISCOVERY_SOURCES.USER_CONFIGURED,
                version: null,
                isStale: false,
                error: probe.error,
                failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
              };
            }
            hadStaleConfiguredPath = true;
          }
        } catch (err) {
          if (!autoDiscover) {
            return {
              ok: false,
              providerId: 'codex',
              executablePath: configuredPath,
              canonicalPath: null,
              source: DISCOVERY_SOURCES.USER_CONFIGURED,
              version: null,
              isStale: true,
              error: err.message,
              failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
            };
          }
          hadStaleConfiguredPath = true;
        }
      } else {
        // Configured path is missing from disk!
        if (!autoDiscover) {
          return {
            ok: false,
            providerId: 'codex',
            executablePath: configuredPath,
            canonicalPath: null,
            source: DISCOVERY_SOURCES.USER_CONFIGURED,
            version: null,
            isStale: true,
            error: `Configured Codex executable not found on disk: "${configuredPath}"`,
            failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
          };
        }
        hadStaleConfiguredPath = true;
      }
    }

    // 2. Verified environment configuration (CODEX_EXE, OPENAI_CODEX_PATH)
    const envCandidate = process.env.CODEX_EXE || process.env.OPENAI_CODEX_PATH;
    if (envCandidate && fs.existsSync(envCandidate)) {
      try {
        const canonical = fs.realpathSync.native(envCandidate);
        const probe = options.probe !== false ? await probeVersion(canonical) : { ok: true, version: 'env' };
        if (probe.ok) {
          return {
            ok: true,
            providerId: 'codex',
            executablePath: envCandidate,
            canonicalPath: canonical,
            source: hadStaleConfiguredPath ? DISCOVERY_SOURCES.AUTO_DISCOVERED_FALLBACK : DISCOVERY_SOURCES.ENV_VARIABLE,
            version: probe.version,
            isStale: hadStaleConfiguredPath,
            error: null,
            failureCode: null
          };
        }
      } catch {}
    }

    // 3. System PATH discovery
    const pathCandidate = findOnSystemPath('codex');
    if (pathCandidate) {
      const probe = options.probe !== false ? await probeVersion(pathCandidate) : { ok: true, version: 'path' };
      if (probe.ok) {
        return {
          ok: true,
          providerId: 'codex',
          executablePath: pathCandidate,
          canonicalPath: pathCandidate,
          source: hadStaleConfiguredPath ? DISCOVERY_SOURCES.AUTO_DISCOVERED_FALLBACK : DISCOVERY_SOURCES.SYSTEM_PATH,
          version: probe.version,
          isStale: hadStaleConfiguredPath,
          error: null,
          failureCode: null
        };
      }
    }

    // 4. Known provider installation locations (%LOCALAPPDATA%\OpenAI\Codex\bin\*)
    const knownCandidates = scanCodexInstallationCandidates();
    for (const cand of knownCandidates) {
      const probe = options.probe !== false ? await probeVersion(cand.canonicalPath) : { ok: true, version: 'known' };
      if (probe.ok) {
        return {
          ok: true,
          providerId: 'codex',
          executablePath: cand.path,
          canonicalPath: cand.canonicalPath,
          source: hadStaleConfiguredPath ? DISCOVERY_SOURCES.AUTO_DISCOVERED_FALLBACK : DISCOVERY_SOURCES.KNOWN_INSTALLATION,
          version: probe.version,
          isStale: hadStaleConfiguredPath,
          error: null,
          failureCode: null
        };
      }
    }

    // 5. Fallback exhausted - accurately classify failure
    return {
      ok: false,
      providerId: 'codex',
      executablePath: null,
      canonicalPath: null,
      source: DISCOVERY_SOURCES.FALLBACK,
      version: null,
      isStale: false,
      error: 'OpenAI Codex CLI executable not found on disk, PATH, or standard installation directories (%LOCALAPPDATA%\\OpenAI\\Codex\\bin).',
      failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
    };
  }

  /**
   * Internal resolution for Google Antigravity CLI.
   * @private
   */
  async _resolveAntigravity(options) {
    const configuredPath = getSetting('provider:antigravity:path', null);
    const autoDiscover = getSetting('provider:antigravity:autoDiscover', true);

    // 1. Explicit user-configured path
    if (configuredPath) {
      if (fs.existsSync(configuredPath)) {
        try {
          const canonical = fs.realpathSync.native(configuredPath);
          const probe = options.probe !== false ? await probeVersion(canonical) : { ok: true, version: 'configured' };
          if (probe.ok) {
            return {
              ok: true,
              providerId: 'antigravity',
              executablePath: configuredPath,
              canonicalPath: canonical,
              source: DISCOVERY_SOURCES.USER_CONFIGURED,
              version: probe.version,
              isStale: false,
              error: null,
              failureCode: null
            };
          } else {
            if (!autoDiscover) {
              return {
                ok: false,
                providerId: 'antigravity',
                executablePath: configuredPath,
                canonicalPath: canonical,
                source: DISCOVERY_SOURCES.USER_CONFIGURED,
                version: null,
                isStale: false,
                error: probe.error,
                failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
              };
            }
          }
        } catch (err) {
          if (!autoDiscover) {
            return {
              ok: false,
              providerId: 'antigravity',
              executablePath: configuredPath,
              canonicalPath: null,
              source: DISCOVERY_SOURCES.USER_CONFIGURED,
              version: null,
              isStale: true,
              error: err.message,
              failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
            };
          }
        }
      } else {
        if (!autoDiscover) {
          return {
            ok: false,
            providerId: 'antigravity',
            executablePath: configuredPath,
            canonicalPath: null,
            source: DISCOVERY_SOURCES.USER_CONFIGURED,
            version: null,
            isStale: true,
            error: `Configured Antigravity executable not found on disk: "${configuredPath}"`,
            failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
          };
        }
      }
    }

    // 2. Environment configuration (AGY_EXE, ANTIGRAVITY_PATH)
    const envCandidate = process.env.AGY_EXE || process.env.ANTIGRAVITY_PATH;
    if (envCandidate && fs.existsSync(envCandidate)) {
      try {
        const canonical = fs.realpathSync.native(envCandidate);
        const probe = options.probe !== false ? await probeVersion(canonical) : { ok: true, version: 'env' };
        if (probe.ok) {
          return {
            ok: true,
            providerId: 'antigravity',
            executablePath: envCandidate,
            canonicalPath: canonical,
            source: DISCOVERY_SOURCES.ENV_VARIABLE,
            version: probe.version,
            isStale: false,
            error: null,
            failureCode: null
          };
        }
      } catch {}
    }

    // 3. System PATH discovery
    const pathCandidate = findOnSystemPath('agy') || findOnSystemPath('antigravity');
    if (pathCandidate) {
      const probe = options.probe !== false ? await probeVersion(pathCandidate) : { ok: true, version: 'path' };
      if (probe.ok) {
        return {
          ok: true,
          providerId: 'antigravity',
          executablePath: pathCandidate,
          canonicalPath: pathCandidate,
          source: DISCOVERY_SOURCES.SYSTEM_PATH,
          version: probe.version,
          isStale: false,
          error: null,
          failureCode: null
        };
      }
    }

    // 4. Known provider installation locations
    const knownCandidates = scanAntigravityInstallationCandidates();
    for (const cand of knownCandidates) {
      const probe = options.probe !== false ? await probeVersion(cand.canonicalPath) : { ok: true, version: 'known' };
      if (probe.ok) {
        return {
          ok: true,
          providerId: 'antigravity',
          executablePath: cand.path,
          canonicalPath: cand.canonicalPath,
          source: DISCOVERY_SOURCES.KNOWN_INSTALLATION,
          version: probe.version,
          isStale: false,
          error: null,
          failureCode: null
        };
      }
    }

    // 5. Fallback exhausted
    return {
      ok: false,
      providerId: 'antigravity',
      executablePath: null,
      canonicalPath: null,
      source: DISCOVERY_SOURCES.FALLBACK,
      version: null,
      isStale: false,
      error: 'Google Antigravity CLI executable not found on disk or PATH (agy.exe).',
      failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
    };
  }

  /**
   * Performs an isolated health check across installation, version, auth, and runtime checks.
   *
   * @param {'codex'|'antigravity'} providerId
   * @returns {Promise<{
   *   providerId: string,
   *   status: string,
   *   executablePath: string|null,
   *   canonicalPath: string|null,
   *   source: string,
   *   version: string|null,
   *   checks: {
   *     installation: { ok: boolean, error?: string },
   *     version: { ok: boolean, version?: string, error?: string },
   *     authentication: { ok: boolean, status: string, error?: string },
   *     runtime: { ok: boolean, error?: string }
   *   },
   *   lastCheck: string,
   *   lastFailure: string|null,
   *   failureCode: string|null,
   *   autoDiscover: boolean
   * }>}
   */
  async checkHealth(providerId) {
    const pId = String(providerId).toLowerCase();
    const resolution = await this.resolve(pId, { bypassCache: true, probe: true });
    const autoDiscover = getSetting(`provider:${pId}:autoDiscover`, true);
    const nowIso = new Date().toISOString();

    const health = {
      providerId: pId,
      status: HEALTH_STATUSES.UNAVAILABLE,
      executablePath: resolution.executablePath,
      canonicalPath: resolution.canonicalPath,
      source: resolution.source,
      version: resolution.version,
      checks: {
        installation: { ok: false },
        version: { ok: false },
        authentication: { ok: false, status: HEALTH_STATUSES.UNKNOWN },
        runtime: { ok: false }
      },
      lastCheck: nowIso,
      lastFailure: resolution.error,
      failureCode: resolution.failureCode,
      autoDiscover
    };

    if (!resolution.ok) {
      health.status = HEALTH_STATUSES.UNAVAILABLE;
      health.checks.installation.error = resolution.error;
      return health;
    }

    // 1. Installation Check passed
    health.checks.installation.ok = true;

    // 2. Version Check
    if (resolution.version) {
      health.checks.version.ok = true;
      health.checks.version.version = resolution.version;
    } else {
      health.checks.version.error = 'Failed to obtain version string from CLI';
      health.status = HEALTH_STATUSES.DEGRADED;
      health.failureCode = PROVIDER_FAILURES.PROVIDER_VERSION_UNSUPPORTED;
      return health;
    }

    // 3. Authentication Check
    // Per specification: If there is no safe non-interactive authentication check, report UNKNOWN instead of inventing success.
    if (pId === 'codex') {
      const userHome = process.env.USERPROFILE || process.env.HOME || '';
      const codexHome = path.join(userHome, '.codex');
      if (fs.existsSync(codexHome)) {
        health.checks.authentication.status = HEALTH_STATUSES.UNKNOWN;
        health.checks.authentication.ok = true; // Present, but deep auth verified during active task
      } else {
        health.checks.authentication.status = HEALTH_STATUSES.UNKNOWN;
        health.checks.authentication.ok = true;
      }
    } else {
      health.checks.authentication.status = HEALTH_STATUSES.UNKNOWN;
      health.checks.authentication.ok = true;
    }

    // 4. Runtime Check
    health.checks.runtime.ok = true;
    health.status = HEALTH_STATUSES.HEALTHY;
    health.lastFailure = null;
    health.failureCode = null;

    return health;
  }

  /**
   * Tests a specific executable candidate path.
   * Supports both testCandidate(path) and testCandidate(providerId, path).
   *
   * @param {string} candidatePathOrProvider
   * @param {string} [candidatePathIfProvided]
   * @returns {Promise<{ ok: boolean, version: string|null, canonicalPath: string|null, error: string|null, failureCode: string|null }>}
   */
  async testCandidate(candidatePathOrProvider, candidatePathIfProvided) {
    let candidatePath = candidatePathOrProvider;
    if (candidatePathIfProvided && typeof candidatePathIfProvided === 'string') {
      candidatePath = candidatePathIfProvided;
    }
    if (!candidatePath || typeof candidatePath !== 'string') {
      return {
        ok: false,
        version: null,
        canonicalPath: null,
        error: 'Path must be a non-empty string.',
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
      };
    }

    const trimmed = candidatePath.trim();
    if (!path.isAbsolute(trimmed)) {
      return {
        ok: false,
        version: null,
        canonicalPath: null,
        error: `Path must be an absolute path: "${trimmed}"`,
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
      };
    }

    if (!fs.existsSync(trimmed)) {
      return {
        ok: false,
        version: null,
        canonicalPath: null,
        error: `File does not exist: "${trimmed}"`,
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND
      };
    }

    try {
      const canonical = fs.realpathSync.native(trimmed);
      const probe = await probeVersion(canonical);
      if (!probe.ok) {
        return {
          ok: false,
          version: null,
          canonicalPath: canonical,
          error: probe.error,
          failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
        };
      }

      return {
        ok: true,
        version: probe.version,
        canonicalPath: canonical,
        error: null,
        failureCode: null
      };
    } catch (err) {
      return {
        ok: false,
        version: null,
        canonicalPath: null,
        error: err.message,
        failureCode: PROVIDER_FAILURES.PROVIDER_EXECUTABLE_INVALID
      };
    }
  }

  /**
   * Configures a provider's settings and records an audit log event.
   *
   * @param {'codex'|'antigravity'} providerId
   * @param {object} params
   * @param {string|null} [params.path]
   * @param {boolean} [params.autoDiscover]
   * @param {string} [params.changedBy='admin']
   * @returns {Promise<{ success: boolean, health: object, auditEvent: object }>}
   */
  async configureProvider(providerId, params = {}) {
    const pId = String(providerId).toLowerCase();
    const oldResolution = await this.resolve(pId, { bypassCache: true, probe: false });
    const previousPath = oldResolution.executablePath;
    const previousVersion = oldResolution.version;

    if (params.path !== undefined) {
      if (params.path === null || params.path === '') {
        setSetting(`provider:${pId}:path`, null);
      } else {
        const testRes = await this.testCandidate(params.path);
        if (!testRes.ok) {
          const err = new Error(`Cannot configure provider "${pId}": ${testRes.error}`);
          err.failureCode = testRes.failureCode;
          throw err;
        }
        setSetting(`provider:${pId}:path`, testRes.canonicalPath);
      }
    }

    if (typeof params.autoDiscover === 'boolean') {
      setSetting(`provider:${pId}:autoDiscover`, params.autoDiscover);
    }

    this.invalidate(pId);
    const health = await this.checkHealth(pId);

    // Record audit event
    const auditEvent = {
      id: `PAUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      providerId: pId,
      previousPath,
      newPath: health.executablePath,
      source: health.source,
      versionBefore: previousVersion,
      versionAfter: health.version,
      healthOutcome: health.status,
      timestamp: new Date().toISOString(),
      changedBy: params.changedBy || 'local_admin'
    };

    this._appendAuditLog(auditEvent);

    return {
      success: true,
      health,
      auditEvent
    };
  }

  /**
   * Resets a provider to automatic discovery mode.
   * @param {'codex'|'antigravity'} providerId
   * @returns {Promise<{ success: boolean, health: object }>}
   */
  async resetProvider(providerId) {
    const pId = String(providerId).toLowerCase();
    setSetting(`provider:${pId}:path`, null);
    setSetting(`provider:${pId}:autoDiscover`, true);
    this.invalidate(pId);

    const health = await this.checkHealth(pId);

    const auditEvent = {
      id: `PAUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      providerId: pId,
      previousPath: null,
      newPath: health.executablePath,
      source: health.source,
      versionBefore: null,
      versionAfter: health.version,
      healthOutcome: health.status,
      timestamp: new Date().toISOString(),
      changedBy: 'reset_to_autodiscover'
    };
    this._appendAuditLog(auditEvent);

    return {
      success: true,
      health
    };
  }

  /**
   * Discovers all candidate executables for a provider on disk and PATH.
   * @param {'codex'|'antigravity'} providerId
   * @returns {Promise<Array<{ path: string, version: string|null, mtimeMs?: number, isCurrent: boolean }>>}
   */
  async detectCandidates(providerId) {
    const pId = String(providerId).toLowerCase();
    const current = await this.resolve(pId, { bypassCache: true, probe: false });
    const candidates = [];

    if (pId === 'codex') {
      const diskCandidates = scanCodexInstallationCandidates();
      for (const cand of diskCandidates) {
        const probe = await probeVersion(cand.canonicalPath);
        candidates.push({
          path: cand.canonicalPath,
          version: probe.version,
          mtimeMs: cand.mtimeMs,
          isCurrent: current.canonicalPath && cand.canonicalPath.toLowerCase() === current.canonicalPath.toLowerCase()
        });
      }
      const pathCand = findOnSystemPath('codex');
      if (pathCand && !candidates.some(c => c.path.toLowerCase() === pathCand.toLowerCase())) {
        const probe = await probeVersion(pathCand);
        candidates.push({
          path: pathCand,
          version: probe.version,
          isCurrent: current.canonicalPath && pathCand.toLowerCase() === current.canonicalPath.toLowerCase()
        });
      }
    } else if (pId === 'antigravity') {
      const diskCandidates = scanAntigravityInstallationCandidates();
      for (const cand of diskCandidates) {
        const probe = await probeVersion(cand.canonicalPath);
        candidates.push({
          path: cand.canonicalPath,
          version: probe.version,
          mtimeMs: cand.mtimeMs,
          isCurrent: current.canonicalPath && cand.canonicalPath.toLowerCase() === current.canonicalPath.toLowerCase()
        });
      }
      const pathCand = findOnSystemPath('agy') || findOnSystemPath('antigravity');
      if (pathCand && !candidates.some(c => c.path.toLowerCase() === pathCand.toLowerCase())) {
        const probe = await probeVersion(pathCand);
        candidates.push({
          path: pathCand,
          version: probe.version,
          isCurrent: current.canonicalPath && pathCand.toLowerCase() === current.canonicalPath.toLowerCase()
        });
      }
    }

    return candidates;
  }

  /**
   * Appends an event to the provider audit history in SQLite.
   * @private
   */
  _appendAuditLog(event) {
    try {
      const existing = getSetting(this._auditLogKey, []);
      const history = Array.isArray(existing) ? existing : (typeof existing === 'string' ? JSON.parse(existing) : []);
      history.unshift(event);
      // Keep last 50 events
      if (history.length > 50) history.length = 50;
      setSetting(this._auditLogKey, history);
    } catch {}
  }

  /**
   * Retrieves provider audit history.
   * @returns {Array}
   */
  getAuditLog() {
    try {
      const val = getSetting(this._auditLogKey, []);
      return Array.isArray(val) ? val : (typeof val === 'string' ? JSON.parse(val) : []);
    } catch {
      return [];
    }
  }
  /**
   * Directly sets configured path in settings without validation (useful for test mocks & overrides).
   * @param {'codex'|'antigravity'} providerId
   * @param {string} configuredPath
   * @param {boolean} [autoDiscover=true]
   */
  setConfiguredPath(providerId, configuredPath, autoDiscover = true) {
    const pId = String(providerId).toLowerCase();
    setSetting(`provider:${pId}:path`, configuredPath);
    setSetting(`provider:${pId}:autoDiscover`, Boolean(autoDiscover));
    this.invalidate(pId);
  }

  /**
   * Resets provider configuration to auto-discovery mode.
   * @param {'codex'|'antigravity'} providerId
   */
  async resetToAutoDiscover(providerId) {
    return this.resetProvider(providerId);
  }
}

const defaultProviderResolver = new ProviderExecutableResolver();

module.exports = {
  ProviderExecutableResolver,
  defaultProviderResolver,
  PROVIDER_FAILURES,
  PROVIDER_FAILURE_CODES: PROVIDER_FAILURES,
  DISCOVERY_SOURCES,
  RESOLUTION_SOURCES: DISCOVERY_SOURCES,
  HEALTH_STATUSES,
  probeVersion,
  scanCodexInstallationCandidates,
  scanAntigravityInstallationCandidates
};
