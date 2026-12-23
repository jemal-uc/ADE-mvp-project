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

const SERVER_START_TIME = new Date().toISOString();

let cachedCommitId = null;
function resolveGitCommit() {
  if (cachedCommitId !== null) return cachedCommitId;
  const repoRoot = path.resolve(__dirname, '..');
  try {
    const { execFileSync } = require('child_process');
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000
    }).trim();
    if (commit && /^[0-9a-f]{7,40}$/i.test(commit)) {
      cachedCommitId = commit;
      return cachedCommitId;
    }
  } catch {}

  // Safe fallback: inspect .git/HEAD directly without shell
  try {
    const headFile = path.join(repoRoot, '.git', 'HEAD');
    if (fs.existsSync(headFile)) {
      const headContent = fs.readFileSync(headFile, 'utf8').trim();
      if (headContent.startsWith('ref: ')) {
        const refRelative = headContent.substring(5).trim();
        const refPath = path.join(repoRoot, '.git', refRelative);
        if (fs.existsSync(refPath)) {
          cachedCommitId = fs.readFileSync(refPath, 'utf8').trim().substring(0, 7);
          return cachedCommitId;
        }
      } else if (/^[0-9a-f]{7,40}$/i.test(headContent)) {
        cachedCommitId = headContent.substring(0, 7);
        return cachedCommitId;
      }
    }
  } catch {}

  cachedCommitId = 'UNKNOWN';
  return cachedCommitId;
}

const BUILD_VERSION = '10.11.2';
const COMMIT_ID = resolveGitCommit();
const BUILD_ID = `${BUILD_VERSION}-${COMMIT_ID}`;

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
  BUILD_VERSION,
  BUILD_ID,
  COMMIT_ID,
  SERVER_START_TIME,
  resolveGitCommit,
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
