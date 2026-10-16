/**
 * ade-orchestrator configuration
 */

const path = require('path');

const CODEX_EXE = process.env.CODEX_EXE || 'C:\\Users\\berto\\AppData\\Local\\OpenAI\\Codex\\bin\\2e5e00daee91c61d\\codex.exe';
const AGY_EXE = process.env.AGY_EXE || 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe';
const ALLOWED_SANDBOX_ROOT = path.resolve(process.env.ALLOWED_SANDBOX_ROOT || 'C:\\Users\\berto\\Downloads\\Portofolio\\ADE\\sandbox');

const DEFAULT_PLANNING_TIMEOUT_MS = 90000;
const DEFAULT_WORKER_TIMEOUT_MS = 180000;
const DEFAULT_REVIEW_TIMEOUT_MS = 90000;

module.exports = {
  CODEX_EXE,
  AGY_EXE,
  ALLOWED_SANDBOX_ROOT,
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_WORKER_TIMEOUT_MS,
  DEFAULT_REVIEW_TIMEOUT_MS,
  VERSION: '1.0.0',
  AGENTS: {
    orchestrator: 'OpenAI Codex CLI (0.162.0-alpha.17.2)',
    worker: 'Google Antigravity CLI (1.2.2)',
    reviewer: 'OpenAI Codex CLI (0.162.0-alpha.17.2)'
  }
};
