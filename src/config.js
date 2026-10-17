/**
 * ade-orchestrator configuration
 */

const path = require('path');

const CODEX_EXE = process.env.CODEX_EXE || 'C:\\Users\\berto\\AppData\\Local\\OpenAI\\Codex\\bin\\2e5e00daee91c61d\\codex.exe';
const AGY_EXE = process.env.AGY_EXE || 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe';
const ALLOWED_SANDBOX_ROOT = path.resolve(process.env.ALLOWED_SANDBOX_ROOT || 'C:\\Users\\berto\\Downloads\\Portofolio\\ADE\\sandbox');

const DEFAULT_PLANNING_TIMEOUT_MS = 240000;
const DEFAULT_WORKER_TIMEOUT_MS = 900000;
const DEFAULT_VERIFICATION_TIMEOUT_MS = 120000;
const DEFAULT_REVIEW_TIMEOUT_MS = 120000;

const MIN_WORKER_TIMEOUT_MS = 30000;       // 30 seconds floor
const MAX_WORKER_TIMEOUT_MS = 900000;      // 15 minutes hard ceiling
const DEFAULT_MAX_REVISIONS = 2;
const MAX_ALLOWED_REVISIONS = 5;

const BUILD_ID = '10.4.2-b2ce90f';
const COMMIT_ID = 'b2ce90f';

module.exports = {
  CODEX_EXE,
  AGY_EXE,
  ALLOWED_SANDBOX_ROOT,
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_WORKER_TIMEOUT_MS,
  DEFAULT_VERIFICATION_TIMEOUT_MS,
  DEFAULT_REVIEW_TIMEOUT_MS,
  MIN_WORKER_TIMEOUT_MS,
  MAX_WORKER_TIMEOUT_MS,
  DEFAULT_MAX_REVISIONS,
  MAX_ALLOWED_REVISIONS,
  VERSION: '1.0.0',
  BUILD_ID,
  COMMIT_ID,
  AGENTS: {
    orchestrator: 'OpenAI Codex CLI (0.162.0-alpha.17.2)',
    worker: 'Google Antigravity CLI (1.2.2)',
    reviewer: 'OpenAI Codex CLI (0.162.0-alpha.17.2)'
  }
};
