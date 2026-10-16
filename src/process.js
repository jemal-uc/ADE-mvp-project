/**
 * Subprocess Execution Engine
 * Safe subprocess spawning with argument arrays, shell: false, closed stdin,
 * Windows process tree termination, timeout guards, and secret redaction.
 */

const { spawn, execSync } = require('child_process');
const { redactSecrets } = require('./security');

/**
 * Spawns an executable with argument arrays and strict security controls.
 * @param {string} exe Path to binary
 * @param {string[]} args Array of arguments
 * @param {string} cwd Working directory
 * @param {object} [options]
 * @param {number} [options.timeoutMs=60000] Timeout in milliseconds
 * @param {object} [options.env={}] Additional environment variables
 * @returns {Promise<{code: number, stdout: string, stderr: string, durationMs: number, timedOut: boolean}>}
 */
function runProcess(exe, args, cwd, options = {}) {
  const timeoutMs = options.timeoutMs || 60000;
  const env = { ...process.env, ...(options.env || {}) };

  return new Promise((resolve) => {
    const startTime = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let procEnded = false;

    // Strict security: shell: false prevents shell injection and metacharacter expansion
    const proc = spawn(exe, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      env
    });

    if (typeof options.onSpawn === 'function') {
      try { options.onSpawn(proc); } catch {}
    }

    // Close stdin immediately to prevent CLI agents from hanging on unclosed stdin streams
    try {
      proc.stdin.end();
    } catch {}

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const timer = setTimeout(() => {
      if (procEnded) return;
      timedOut = true;

      try {
        if (process.platform === 'win32' && proc.pid) {
          // Force terminate entire process tree on Windows to eliminate orphaned worker processes
          execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
        } else if (proc.pid) {
          proc.kill('SIGTERM');
        }
      } catch {
        // Fallback kill
        try { proc.kill(); } catch {}
      }
    }, timeoutMs);

    function classifyExecution(code, out, err, isTimeout) {
      if (isTimeout) return 'TIMEOUT';
      const combined = `${out}\n${err}`.toLowerCase();
      if (
        combined.includes('rate_limit') ||
        combined.includes('insufficient_quota') ||
        combined.includes('quota exceeded') ||
        combined.includes('resource_exhausted') ||
        combined.includes('429 too many requests')
      ) {
        return 'PROVIDER_LIMIT';
      }
      if (
        combined.includes('permission denied') ||
        combined.includes('eacces') ||
        combined.includes('unauthorized') ||
        combined.includes('forbidden')
      ) {
        return 'PERMISSION_DENIED';
      }
      return 'STANDARD';
    }

    proc.on('close', (code) => {
      if (procEnded) return;
      procEnded = true;
      clearTimeout(timer);

      const durationMs = Date.now() - startTime;
      const cleanOut = redactSecrets(stdout.trim());
      const cleanErr = redactSecrets(stderr.trim());
      const classification = classifyExecution(code, cleanOut, cleanErr, timedOut);

      resolve({
        code: code ?? -1,
        stdout: cleanOut,
        stderr: cleanErr,
        durationMs,
        timedOut,
        classification,
        pid: proc.pid
      });
    });

    proc.on('error', (err) => {
      if (procEnded) return;
      procEnded = true;
      clearTimeout(timer);

      const durationMs = Date.now() - startTime;
      const cleanOut = redactSecrets(stdout.trim());
      const cleanErr = redactSecrets(err.message);
      const classification = classifyExecution(-1, cleanOut, cleanErr, timedOut);

      resolve({
        code: -1,
        stdout: cleanOut,
        stderr: cleanErr,
        durationMs,
        timedOut,
        classification,
        pid: proc.pid
      });
    });
  });
}

/**
 * Extracts and parses a JSON object from text containing markdown fences or commentary.
 * @param {string} text
 * @returns {object|null}
 */
function extractJSON(text) {
  if (!text || typeof text !== 'string') return null;

  // Direct JSON parse attempt
  try {
    return JSON.parse(text);
  } catch {}

  // Strip markdown fences ```json ... ```
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1]);
    } catch {}
  }

  // Bracket matching for outermost object
  const startIdx = text.indexOf('{');
  const endIdx = text.lastIndexOf('}');
  if (startIdx !== -1 && endIdx > startIdx) {
    const candidate = text.substring(startIdx, endIdx + 1);
    try {
      return JSON.parse(candidate);
    } catch {}
  }

  return null;
}

module.exports = {
  runProcess,
  extractJSON
};
