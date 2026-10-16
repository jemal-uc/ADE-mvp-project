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

    proc.on('close', (code) => {
      if (procEnded) return;
      procEnded = true;
      clearTimeout(timer);

      const durationMs = Date.now() - startTime;
      resolve({
        code: code ?? -1,
        stdout: redactSecrets(stdout.trim()),
        stderr: redactSecrets(stderr.trim()),
        durationMs,
        timedOut
      });
    });

    proc.on('error', (err) => {
      if (procEnded) return;
      procEnded = true;
      clearTimeout(timer);

      const durationMs = Date.now() - startTime;
      resolve({
        code: -1,
        stdout: redactSecrets(stdout.trim()),
        stderr: redactSecrets(err.message),
        durationMs,
        timedOut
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
