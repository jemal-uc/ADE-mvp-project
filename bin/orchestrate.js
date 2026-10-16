#!/usr/bin/env node

/**
 * ade-orchestrator CLI Entrypoint
 * Usage:
 *   npm run orchestrate -- --task "Add exponentiation function to calculator.js"
 *   node bin/orchestrate.js --task "..." --workspace "C:\path\to\sandbox\repo"
 */

const path = require('path');
const { orchestrate } = require('../src/orchestrator');
const { ALLOWED_SANDBOX_ROOT, VERSION } = require('../src/config');

function parseArgs(args) {
  const options = {
    task: '',
    workspace: path.join(ALLOWED_SANDBOX_ROOT, 'handoff-test'),
    timeouts: {},
    json: false,
    help: false
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--task' || arg === '-t') {
      options.task = args[++i];
    } else if (arg === '--workspace' || arg === '-w') {
      options.workspace = args[++i];
    } else if (arg === '--timeout') {
      const ms = parseInt(args[++i], 10);
      options.timeouts.planning = ms;
      options.timeouts.worker = ms;
      options.timeouts.review = ms;
    } else if (arg === '--planning-timeout') {
      options.timeouts.planning = parseInt(args[++i], 10);
    } else if (arg === '--worker-timeout') {
      options.timeouts.worker = parseInt(args[++i], 10);
    } else if (arg === '--review-timeout') {
      options.timeouts.review = parseInt(args[++i], 10);
    } else if (arg === '--test-cmd') {
      options.testCmd = args[++i];
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    }
  }

  return options;
}

function printHelp() {
  console.log(`
ade-orchestrator v${VERSION}
Cross-Provider Multi-Agent Orchestrator (OpenAI Codex + Google Antigravity)

USAGE:
  npm run orchestrate -- --task "<TASK_DESCRIPTION>" [OPTIONS]
  node bin/orchestrate.js --task "<TASK_DESCRIPTION>" [OPTIONS]

OPTIONS:
  -t, --task <string>              (Required) The high-level task to plan, implement, and review.
  -w, --workspace <path>           Working directory (Must reside within sandbox). Default: sandbox\\handoff-test
      --timeout <ms>               Global timeout for each phase in milliseconds.
      --planning-timeout <ms>      Timeout for Codex planning phase (default: 60000ms).
      --worker-timeout <ms>        Timeout for Antigravity worker phase (default: 180000ms).
      --review-timeout <ms>        Timeout for Codex QA review phase (default: 60000ms).
      --test-cmd <command>         Command to run automated tests before QA review (e.g. "npm test").
      --json                       Output raw JSON result to stdout.
  -h, --help                       Show this help message.

SECURITY CONTROLS:
  - Enforces strict least-privilege sandbox boundary (paths outside sandbox are rejected).
  - Uses argument arrays with shell: false to eliminate command injection.
  - Automatic process tree termination on timeout prevents orphaned background daemons.
  - Git operations are strictly local (git push is prohibited).
  - Sensitive tokens and credentials are automatically scrubbed from logs.
`);
}

async function main() {
  const args = process.argv.slice(2);
  const options = parseArgs(args);

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  if (!options.task) {
    console.error('ERROR: Missing required option --task. Run with --help for usage.');
    process.exit(1);
  }

  if (!options.json) {
    console.log('================================================================');
    console.log(`  ADE MULTI-AGENT ORCHESTRATOR v${VERSION}`);
    console.log('  Cross-Provider Pipeline: Codex (Plan) -> Antigravity (Edit) -> Codex (QA)');
    console.log('================================================================');
    console.log(`Task:      ${options.task}`);
    console.log(`Workspace: ${options.workspace}`);
    console.log('----------------------------------------------------------------\n');
  }

  const result = await orchestrate({
    task: options.task,
    workspace: options.workspace,
    testCmd: options.testCmd,
    timeouts: options.timeouts,
    onProgress: (msg, phase) => {
      if (!options.json) {
        const timestamp = new Date().toISOString().substring(11, 19);
        console.log(`[${timestamp}] [${phase}] ${msg}`);
      }
    }
  });

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.success ? 0 : (result.errorCode === 'SECURITY_VIOLATION' ? 2 : 1));
  }

  console.log('\n================================================================');
  console.log(`ORCHESTRATION OUTCOME: ${result.status}`);
  console.log('================================================================');

  if (result.logPath) {
    console.log(`Audit Log: ${result.logPath}`);
  }

  if (result.gitDiff) {
    console.log('\nCaptured Git Diff:');
    console.log('----------------------------------------------------');
    console.log(result.gitDiff);
    console.log('----------------------------------------------------');
  }

  if (result.testEvidence) {
    console.log('\nAutomated Test Results:');
    console.log(`Command: ${result.testEvidence.command}`);
    console.log(`Status:  ${result.testEvidence.passed ? 'PASSED (Exit Code: 0)' : `FAILED (Exit Code: ${result.testEvidence.exitCode})`}`);
    console.log(`Duration: ${(result.testEvidence.durationMs / 1000).toFixed(2)}s`);
  }

  if (result.review) {
    console.log(`\nReviewer Verdict:  ${result.review.qaVerdict}`);
    console.log(`Technical Approval: ${result.review.isApproved ? 'YES (PASS)' : 'NO (REJECTED)'}`);

    if (Array.isArray(result.review.criteriaEvaluations)) {
      console.log('\nAcceptance Criteria Checklist:');
      for (const item of result.review.criteriaEvaluations) {
        const mark = item.met ? '[PASS]' : '[FAIL]';
        console.log(`  ${mark} ${item.criterion}: ${item.notes || ''}`);
      }
    }
  }

  console.log('\nGovernance Note:');
  console.log('  Advisory check only. Human authorization required prior to production deployment.');
  console.log('================================================================\n');

  if (result.success) {
    process.exit(0);
  } else if (result.status === 'BLOCKED_SECURITY_VIOLATION') {
    process.exit(2);
  } else {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\nFATAL ERROR:', err.message);
  process.exit(1);
});
