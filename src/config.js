/**
 * ade-orchestrator configuration
 */

const path = require('path');
const { defaultProviderResolver } = require('./provider-resolver');

function getCodexExe() {
  const res = defaultProviderResolver.resolveSync('codex');
  return res.executablePath || process.env.CODEX_EXE || '';
}

function getAgyExe() {
  const res = defaultProviderResolver.resolveSync('antigravity');
  return res.executablePath || process.env.AGY_EXE || '';
}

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

const config = {
  getCodexExe,
  getAgyExe,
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
    orchestrator: 'OpenAI Codex CLI',
    worker: 'Google Antigravity CLI',
    reviewer: 'OpenAI Codex CLI'
  }
};

Object.defineProperty(config, 'CODEX_EXE', {
  get: getCodexExe,
  enumerable: true
});

Object.defineProperty(config, 'AGY_EXE', {
  get: getAgyExe,
  enumerable: true
});

module.exports = config;
