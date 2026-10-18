/**
 * Subprocess Execution Engine
 * Safe subprocess spawning with argument arrays, shell: false, closed stdin,
 * Windows process tree termination, timeout guards, and secret redaction.
 */

const fs = require('fs');
const { spawn, execSync } = require('child_process');
const { redactSecrets } = require('./security');

const MAX_WINDOWS_CLI_BUDGET = 30000; // Safe ceiling below Win32 32767 limit

/**
 * Spawns an executable with argument arrays and strict security controls.
 * @param {string} exe Path to binary
 * @param {string[]} args Array of arguments
 * @param {string} cwd Working directory
 * @param {object} [options]
 * @param {number} [options.timeoutMs=60000] Timeout in milliseconds
 * @param {object} [options.env={}] Additional environment variables
 * @param {string|Buffer} [options.input] Optional input data to pipe to stdin
 * @param {Function} [options.onSpawn] Hook called with ChildProcess instance
 * @returns {Promise<{code: number, stdout: string, stderr: string, durationMs: number, timedOut: boolean, classification: string, pid: number|null}>}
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

    // Command-line length budget guard: On Windows, CreateProcessW limit is 32767.
    // Proactively block oversized CLI arguments to prevent spawn ENAMETOOLONG.
    if (process.platform === 'win32' && Array.isArray(args)) {
      const estimatedCmdLength = (exe ? exe.length : 0) + 1 + args.reduce((sum, a) => sum + (typeof a === 'string' ? a.length + 3 : 0), 0);
      if (estimatedCmdLength > MAX_WINDOWS_CLI_BUDGET) {
        const errorMsg = `Command line length (${estimatedCmdLength} chars) exceeds safe Windows CLI argument budget (${MAX_WINDOWS_CLI_BUDGET} chars). Pass large prompts via stdin (options.input) instead of CLI arguments to prevent spawn ENAMETOOLONG.`;
        return resolve({
          code: -1,
          stdout: '',
          stderr: errorMsg,
          durationMs: 0,
          timedOut: false,
          classification: 'SPAWN_ERROR',
          pid: null
        });
      }
    }

    let proc;
    try {
      // Strict security: shell: false prevents shell injection and metacharacter expansion
      proc = spawn(exe, args, {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        env
      });
    } catch (spawnErr) {
      const durationMs = Date.now() - startTime;
      const cleanErr = redactSecrets(spawnErr.message);
      return resolve({
        code: -1,
        stdout: '',
        stderr: cleanErr,
        durationMs,
        timedOut: false,
        classification: 'SPAWN_ERROR',
        pid: null
      });
    }

    if (typeof options.onSpawn === 'function') {
      try { options.onSpawn(proc); } catch {}
    }

    // Transport input to stdin if provided, otherwise close stdin immediately to prevent CLI hangs
    if (proc.stdin) {
      if (options.input !== undefined && options.input !== null) {
        try {
          proc.stdin.write(options.input);
          proc.stdin.end();
        } catch {
          try { proc.stdin.end(); } catch {}
        }
      } else {
        try {
          proc.stdin.end();
        } catch {}
      }
    }

    let currentDeadlineMs = options.hardDeadlineMs || options.timeoutMs || 60000;
    const softDeadlineMs = options.softDeadlineMs || Math.round(currentDeadlineMs * 0.8);
    const startupGracePeriodMs = options.startupGracePeriodMs || null;
    const noProgressTimeoutMs = options.noProgressTimeoutMs || null;
    const softExtensionMs = options.softExtensionMs || 60000;
    const maxSoftExtensions = options.maxSoftExtensions !== undefined ? options.maxSoftExtensions : 0;
    const watchPath = options.watchPath || null;

    let extensionsUsed = 0;
    let lastActivityTime = Date.now();
    let hasReceivedInitialProgress = false;
    let lastProgressType = 'NONE';
    let softDeadlineReported = false;
    let lastKnownMtime = 0;
    let terminationTrigger = null;

    if (watchPath && fs.existsSync(watchPath)) {
      try {
        lastKnownMtime = fs.statSync(watchPath).mtimeMs;
      } catch {}
    }

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      lastActivityTime = Date.now();
      hasReceivedInitialProgress = true;
      lastProgressType = 'OUTPUT';
      if (typeof options.onProgress === 'function') {
        try { options.onProgress({ type: 'OUTPUT', stream: 'stdout', length: chunk.length }); } catch {}
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      lastActivityTime = Date.now();
      hasReceivedInitialProgress = true;
      lastProgressType = 'OUTPUT';
      if (typeof options.onProgress === 'function') {
        try { options.onProgress({ type: 'OUTPUT', stream: 'stderr', length: chunk.length }); } catch {}
      }
    });

    function killProcessTree() {
      try {
        if (process.platform === 'win32' && proc.pid) {
          execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
        } else if (proc.pid) {
          proc.kill('SIGTERM');
        }
      } catch {
        try { proc.kill(); } catch {}
      }
    }

    const watchdogInterval = setInterval(() => {
      if (procEnded) {
        clearInterval(watchdogInterval);
        return;
      }

      const elapsed = Date.now() - startTime;
      const inactiveMs = Date.now() - lastActivityTime;

      // Check filesystem progress in watched directory/file
      if (watchPath && fs.existsSync(watchPath)) {
        try {
          const currentMtime = fs.statSync(watchPath).mtimeMs;
          if (currentMtime > lastKnownMtime) {
            lastKnownMtime = currentMtime;
            lastActivityTime = Date.now();
            hasReceivedInitialProgress = true;
            lastProgressType = 'FILE_MODIFIED';
            if (typeof options.onProgress === 'function') {
              try { options.onProgress({ type: 'FILE_MODIFIED', path: watchPath }); } catch {}
            }
          }
        } catch {}
      }

      // Check soft deadline approaching first
      if (!softDeadlineReported && elapsed >= softDeadlineMs) {
        softDeadlineReported = true;
        if (typeof options.onSoftDeadline === 'function') {
          try { options.onSoftDeadline({ elapsedMs: elapsed, deadlineMs: currentDeadlineMs, extensionsUsed }); } catch {}
        }
      }

      // Check startup grace period vs active execution stall
      if (!hasReceivedInitialProgress) {
        // Startup phase: allow provider to ingest context and plan before emitting output
        if (startupGracePeriodMs && elapsed >= startupGracePeriodMs) {
          terminationTrigger = 'STARTUP_INACTIVITY_TIMEOUT';
          timedOut = true;
          clearInterval(watchdogInterval);
          killProcessTree();
          return;
        }
      } else {
        // Active execution phase: check stall / no-progress timeout
        if (noProgressTimeoutMs && inactiveMs >= noProgressTimeoutMs) {
          terminationTrigger = 'NO_PROGRESS_TIMEOUT';
          timedOut = true;
          clearInterval(watchdogInterval);
          killProcessTree();
          return;
        }
      }

      // Check deadline reached
      if (elapsed >= currentDeadlineMs) {
        // Can we extend soft deadline due to recent progress?
        const hasRecentProgress = inactiveMs < 45000;
        if (hasRecentProgress && extensionsUsed < maxSoftExtensions) {
          extensionsUsed++;
          currentDeadlineMs += softExtensionMs;
          softDeadlineReported = false;
          if (typeof options.onDeadlineExtended === 'function') {
            try { options.onDeadlineExtended({ newDeadlineMs: currentDeadlineMs, extensionsUsed, maxExtensions: maxSoftExtensions }); } catch {}
          }
          return;
        }

        // Hard timeout reached
        terminationTrigger = 'HARD_DEADLINE_TIMEOUT';
        timedOut = true;
        clearInterval(watchdogInterval);
        killProcessTree();
      }
    }, 1000);

    function classifyExecution(code, out, err, isTimeout) {
      if (isTimeout) return 'TIMEOUT';
      const combined = `${out}\n${err}`.toLowerCase();
      if (
        combined.includes('enametoolong') ||
        combined.includes('command line length') ||
        combined.includes('spawn error') ||
        combined.includes('error_filename_exced_range')
      ) {
        return 'SPAWN_ERROR';
      }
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
      if (
        combined.includes('command not found') ||
        combined.includes('is not recognized as an internal or external command') ||
        combined.includes('enoent')
      ) {
        return 'NOT_FOUND';
      }
      if (code !== 0) {
        return 'EXECUTION_FAILED';
      }
      return 'STANDARD';
    }

    proc.on('close', (code) => {
      if (procEnded) return;
      procEnded = true;
      clearInterval(watchdogInterval);

      const durationMs = Date.now() - startTime;
      const cleanOut = redactSecrets(stdout.trim());
      const cleanErr = redactSecrets(stderr.trim());
      const classification = classifyExecution(code, cleanOut, cleanErr, timedOut);
      const effectiveTrigger = terminationTrigger || (
        timedOut ? 'HARD_DEADLINE_TIMEOUT' :
        (code !== 0 ? 'PROVIDER_EXIT_FAILURE' : 'NONE')
      );

      resolve({
        code: code ?? -1,
        stdout: cleanOut,
        stderr: cleanErr,
        durationMs,
        timedOut,
        classification,
        terminationTrigger: effectiveTrigger,
        actualElapsedMs: durationMs,
        configuredHardDeadlineMs: options.hardDeadlineMs || options.timeoutMs || 60000,
        effectiveInactivityDeadlineMs: noProgressTimeoutMs,
        startupGracePeriodMs,
        lastProgressType,
        lastActivityElapsedMs: Math.max(0, lastActivityTime - startTime),
        sanitizedStdoutSummary: cleanOut.substring(0, 300),
        sanitizedStderrSummary: cleanErr.substring(0, 300),
        pid: proc.pid,
        extensionsUsed
      });
    });

    proc.on('error', (err) => {
      if (procEnded) return;
      procEnded = true;
      clearInterval(watchdogInterval);

      const durationMs = Date.now() - startTime;
      const cleanOut = redactSecrets(stdout.trim());
      const cleanErr = redactSecrets(err.message);
      const classification = classifyExecution(-1, cleanOut, cleanErr, timedOut);
      const effectiveTrigger = terminationTrigger || (
        timedOut ? 'HARD_DEADLINE_TIMEOUT' : 'PROVIDER_EXIT_FAILURE'
      );

      resolve({
        code: -1,
        stdout: cleanOut,
        stderr: cleanErr,
        durationMs,
        timedOut,
        classification,
        terminationTrigger: effectiveTrigger,
        actualElapsedMs: durationMs,
        configuredHardDeadlineMs: options.hardDeadlineMs || options.timeoutMs || 60000,
        effectiveInactivityDeadlineMs: noProgressTimeoutMs,
        startupGracePeriodMs,
        lastProgressType,
        lastActivityElapsedMs: Math.max(0, lastActivityTime - startTime),
        sanitizedStdoutSummary: cleanOut.substring(0, 300),
        sanitizedStderrSummary: cleanErr.substring(0, 300),
        pid: proc.pid,
        extensionsUsed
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
  extractJSON,
  MAX_WINDOWS_CLI_BUDGET
};
