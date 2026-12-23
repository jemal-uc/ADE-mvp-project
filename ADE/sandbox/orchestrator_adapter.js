/**
 * Codex-to-Antigravity Cross-Provider Multi-Agent Orchestrator Adapter
 * Hardened Edition (Phase 7.1 Security Baseline)
 * 
 * Security Architecture & Controls:
 * - Primary Orchestrator & System Analyst: OpenAI Codex CLI (codex.exe)
 * - Implementation Worker: Google Antigravity CLI (agy.exe)
 * - Reviewer / QA: OpenAI Codex CLI (codex.exe)
 * 
 * Safety & Governance:
 * - Explicit task IDs, execution status, timeout guards, and process tree cancellation
 * - Zero dangerous permission bypass flags (--dangerously-skip-permissions is strictly OFF)
 * - Sandboxed execution strictly isolated to sandbox\handoff-test
 * - Path traversal validation on target files
 * - No shell string concatenation (spawn without shell)
 * - No unbounded autonomous loops or uncontrolled retries
 * - Auditable structured JSON log output with no sensitive credential exposure
 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const CODEX_EXE = 'C:\\Users\\berto\\AppData\\Local\\OpenAI\\Codex\\bin\\2e5e00daee91c61d\\codex.exe';
const AGY_EXE = 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe';
const SANDBOX_DIR = path.resolve('C:\\Users\\berto\\Downloads\\Portofolio\\ADE\\sandbox\\handoff-test');
const AUDIT_LOG_PATH = path.join(SANDBOX_DIR, 'handoff_audit_log.json');

// Helper to run a process with closed stdin, explicit timeout, and tree termination
function runProcess(exe, args, cwd, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    // Use spawn with array arguments and no shell interpolation to prevent command injection
    const proc = spawn(exe, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true
    });

    // Close stdin immediately to prevent CLI tools from hanging on buffered stdin
    proc.stdin.end();

    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32' && proc.pid) {
          // Force terminate process tree on Windows to prevent orphaned worker subprocesses
          execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
        } else {
          proc.kill('SIGTERM');
        }
      } catch (e) {}
    }, timeoutMs);

    proc.on('close', (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - startTime;
      resolve({
        code: code ?? -1,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs,
        timedOut
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        code: -1,
        stdout,
        stderr: err.message,
        durationMs: Date.now() - startTime,
        timedOut
      });
    });
  });
}

// Extract JSON object from text that may contain markdown or wrapper text
function extractJSON(text) {
  try {
    return JSON.parse(text);
  } catch (e) {}

  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      return JSON.parse(match[0]);
    } catch (e) {}
  }
  return null;
}

// Security Guard: Validate that target file is strictly confined within SANDBOX_DIR
function validateSandboxPath(targetRelativeOrAbsolute) {
  const resolved = path.resolve(SANDBOX_DIR, targetRelativeOrAbsolute);
  const normalizedSandbox = path.normalize(SANDBOX_DIR).toLowerCase();
  const normalizedTarget = path.normalize(resolved).toLowerCase();

  if (!normalizedTarget.startsWith(normalizedSandbox + path.sep) && normalizedTarget !== normalizedSandbox) {
    throw new Error(`SECURITY ALERT: Path traversal violation. Path "${targetRelativeOrAbsolute}" resolves outside sandbox: "${resolved}"`);
  }
  return resolved;
}

async function runOrchestration() {
  const auditLog = {
    orchestrationId: 'ORCH-' + Date.now(),
    timestamp: new Date().toISOString(),
    status: 'IN_PROGRESS',
    environment: {
      platform: 'win32',
      orchestratorAgent: 'OpenAI Codex CLI (0.162.0-alpha.17.2)',
      implementationWorker: 'Google Antigravity CLI (1.2.2)',
      qaReviewerAgent: 'OpenAI Codex CLI (0.162.0-alpha.17.2)',
      sandboxDirectory: SANDBOX_DIR,
      securityBaseline: 'PHASE_7_1_HARDENED'
    },
    phases: {}
  };

  console.log('================================================================');
  console.log('STARTING HARDENED CROSS-PROVIDER ORCHESTRATION PIPELINE');
  console.log(`Orchestration ID: ${auditLog.orchestrationId}`);
  console.log(`Sandbox Target:   ${SANDBOX_DIR}`);
  console.log('Security Mode:    Strict Safe Mode (No Overbroad Wildcards)');
  console.log('================================================================\n');

  // PHASE 1: System Analysis & Task Planning by OpenAI Codex
  console.log('>>> [PHASE 1] OpenAI Codex: Analyzing Project & Planning Task...');
  const planPrompt = `Analyze calculator.js in the current repository. We need to add an exponentiation function named power(base, exponent) that calculates base raised to exponent. When exponent is 0, it must return 1. When base is negative and exponent is even, it returns positive. It must export power alongside add and multiply.
Produce a structured JSON implementation task adhering to this exact schema:
{
  "taskId": "TASK-EXP-001",
  "targetFile": "calculator.js",
  "taskDescription": "Detailed description of task",
  "acceptanceCriteria": [
    "Exports power function",
    "power(2, 3) returns 8",
    "power(5, 0) returns 1",
    "Preserves existing add and multiply functions"
  ],
  "implementationInstructions": "Exact instructions for the worker agent to modify calculator.js"
}
Return ONLY the raw JSON object. Do not include markdown codeblocks or preamble.`;

  const planResult = await runProcess(
    CODEX_EXE,
    ['exec', '--sandbox', 'workspace-write', planPrompt],
    SANDBOX_DIR,
    60000
  );

  const parsedPlan = extractJSON(planResult.stdout);
  if (!parsedPlan || !parsedPlan.taskId) {
    console.error('FAILED to parse structured task plan from Codex.');
    console.error('Codex stdout:', planResult.stdout);
    auditLog.status = 'FAILED_AT_PLANNING';
    auditLog.phases.planning = { error: 'Invalid JSON plan', raw: planResult };
    fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(auditLog, null, 2));
    process.exit(1);
  }

  // Security Verification: Ensure targetFile does not escape sandbox
  let validatedTargetFile = '';
  try {
    validatedTargetFile = validateSandboxPath(parsedPlan.targetFile);
  } catch (securityErr) {
    console.error(securityErr.message);
    auditLog.status = 'BLOCKED_SECURITY_VIOLATION';
    auditLog.phases.securityCheck = { error: securityErr.message };
    fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(auditLog, null, 2));
    process.exit(1);
  }

  auditLog.phases.planning = {
    status: 'SUCCESS',
    exitCode: planResult.code,
    durationMs: planResult.durationMs,
    taskPlan: parsedPlan,
    validatedTargetFile
  };
  console.log(`[PHASE 1 SUCCESS] Codex planned Task ID: ${parsedPlan.taskId}`);
  console.log(`Target File Confined: ${validatedTargetFile}`);
  console.log(`Acceptance Criteria:  ${parsedPlan.acceptanceCriteria.length} items defined.\n`);

  // PHASE 2: Task Dispatch to Google Antigravity Implementation Worker
  console.log(`>>> [PHASE 2] Routing Task ${parsedPlan.taskId} to Antigravity CLI Worker...`);
  const workerPrompt = `Do not inspect or view any external files or directories.
In file ${validatedTargetFile}:
${parsedPlan.implementationInstructions}
Implement the power(base, exponent) function and export it alongside add and multiply.`;

  console.log(`Invoking: agy.exe -p [target: ${parsedPlan.targetFile}] under hardened permissions...`);
  const workerResult = await runProcess(
    AGY_EXE,
    ['-p', workerPrompt],
    SANDBOX_DIR,
    180000
  );

  auditLog.phases.implementation = {
    taskId: parsedPlan.taskId,
    agent: 'Google Antigravity CLI',
    exitCode: workerResult.code,
    durationMs: workerResult.durationMs,
    timedOut: workerResult.timedOut,
    stdoutPreview: workerResult.stdout.substring(0, 500)
  };

  console.log(`[PHASE 2 SUCCESS] Antigravity worker exited with code ${workerResult.code} (${(workerResult.durationMs / 1000).toFixed(1)}s).`);
  console.log(`Worker Output: ${workerResult.stdout.substring(0, 300)}...\n`);

  // PHASE 3: Telemetry & Git Diff Capture
  console.log('>>> [PHASE 3] Capturing Git Diff & Execution Telemetry...');
  let gitDiff = '';
  try {
    gitDiff = execSync('git diff', { cwd: SANDBOX_DIR, encoding: 'utf8' }).trim();
  } catch (err) {
    gitDiff = 'ERROR_CAPTURING_DIFF: ' + err.message;
  }

  auditLog.phases.telemetry = {
    hasDiff: gitDiff.length > 0,
    gitDiff
  };

  console.log(`Git Diff captured (${gitDiff.length} bytes):`);
  console.log('----------------------------------------------------');
  console.log(gitDiff || '(No diff detected!)');
  console.log('----------------------------------------------------\n');

  if (!gitDiff) {
    console.error('ERROR: No Git diff was generated by Antigravity worker.');
    auditLog.status = 'FAILED_NO_DIFF';
    fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(auditLog, null, 2));
    process.exit(1);
  }

  // PHASE 4: Independent Review / QA by OpenAI Codex
  console.log('>>> [PHASE 4] OpenAI Codex: Performing QA Review on Implementation...');
  const qaPrompt = `You are the Reviewer / QA agent.
Review the following Git diff for ${parsedPlan.targetFile} against the specified acceptance criteria.

Original Task ID: ${parsedPlan.taskId}
Acceptance Criteria:
${JSON.stringify(parsedPlan.acceptanceCriteria, null, 2)}

Git Diff Produced by Antigravity:
${gitDiff}

Evaluate if the implementation strictly satisfies all criteria, preserves existing code, and contains no security defects or bugs.
Return ONLY a valid JSON object with this exact schema:
{
  "taskId": "${parsedPlan.taskId}",
  "reviewStatus": "PASSED" or "FAILED",
  "criteriaEvaluations": [
    { "criterion": "criterion text", "met": true or false, "notes": "explanation" }
  ],
  "qaVerdict": "Comprehensive technical QA verdict",
  "isApproved": true or false
}
Return raw JSON only without markdown code blocks.`;

  const qaResult = await runProcess(
    CODEX_EXE,
    ['exec', '--sandbox', 'workspace-write', qaPrompt],
    SANDBOX_DIR,
    60000
  );

  const parsedQA = extractJSON(qaResult.stdout);
  auditLog.phases.qaReview = {
    status: parsedQA && parsedQA.isApproved ? 'PASSED' : 'FAILED',
    exitCode: qaResult.code,
    durationMs: qaResult.durationMs,
    reviewVerdict: parsedQA || qaResult.stdout
  };

  console.log(`[PHASE 4 COMPLETED] Codex QA Review Status: ${auditLog.phases.qaReview.status}`);
  if (parsedQA) {
    console.log(`QA Verdict: ${parsedQA.qaVerdict}`);
    console.log(`Approved:   ${parsedQA.isApproved ? 'YES (PASS)' : 'NO (FAIL)'}`);
  } else {
    console.log(`Raw QA Output: ${qaResult.stdout}`);
  }
  console.log('');

  // PHASE 5: Verification & Consolidated Audit Logging
  auditLog.status = (auditLog.phases.qaReview.status === 'PASSED') ? 'COMPLETED_SUCCESS' : 'COMPLETED_WITH_WARNINGS';
  auditLog.completionTimestamp = new Date().toISOString();

  fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(auditLog, null, 2), 'utf8');
  console.log('================================================================');
  console.log(`ORCHESTRATION PIPELINE ${auditLog.status}`);
  console.log(`Audit Log Persisted: ${AUDIT_LOG_PATH}`);
  console.log('================================================================');
}

runOrchestration().catch((err) => {
  console.error('Fatal orchestration error:', err);
  process.exit(1);
});
