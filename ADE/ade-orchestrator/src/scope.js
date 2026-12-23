/**
 * Workspace Scope & Baseline Enforcement Module (Phase 10.3.1)
 * Captures pre-implementation workspace baseline snapshots, tracks added/modified/deleted files,
 * validates modifications against the immutable task contract, and generates comprehensive diffs
 * that include newly created and untracked files.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const { redactSecrets } = require('./security');

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.orchestrator',
  'dist',
  'build',
  'coverage',
  '.pytest_cache',
  '__pycache__',
  '.idea',
  '.vscode'
]);

/**
 * Computes SHA-256 hash of a file.
 */
function computeFileHash(filePath) {
  try {
    const data = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Normalizes path relative to workspace root with forward slashes.
 */
function toRelativePath(workspaceRoot, fullPath) {
  return path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
}

/**
 * Recursively scans directory and records file metadata.
 */
function scanDirectory(dir, rootDir, fileMap = new Map(), ignoredDirs = DEFAULT_IGNORED_DIRS) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return fileMap;
  }

  for (const entry of entries) {
    if (ignoredDirs.has(entry.name)) continue;

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDirectory(fullPath, rootDir, fileMap, ignoredDirs);
    } else if (entry.isFile()) {
      const relPath = toRelativePath(rootDir, fullPath);
      try {
        const stats = fs.statSync(fullPath);
        const hash = computeFileHash(fullPath);
        fileMap.set(relPath, {
          relPath,
          size: stats.size,
          mtimeMs: stats.mtimeMs,
          hash
        });
      } catch {}
    }
  }

  return fileMap;
}

/**
 * Takes a snapshot of the workspace state before worker execution.
 *
 * @param {string} workspaceRoot
 * @returns {object} Baseline snapshot
 */
function takeWorkspaceSnapshot(workspaceRoot) {
  const root = path.resolve(workspaceRoot);
  const fileMap = scanDirectory(root, root);

  let gitPorcelain = '';
  try {
    gitPorcelain = execSync('git status --porcelain', {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
  } catch {}

  const filesRecord = {};
  for (const [k, v] of fileMap.entries()) {
    filesRecord[k] = v;
  }

  const combinedHashes = Object.keys(filesRecord).sort().map(k => `${k}:${filesRecord[k].hash}`).join(';');
  const snapshotHash = crypto.createHash('sha256').update(combinedHashes).digest('hex');

  return {
    timestamp: Date.now(),
    workspaceRoot: root,
    fileCount: fileMap.size,
    files: filesRecord,
    snapshotHash,
    gitPorcelain
  };
}

/**
 * Evaluates the post-implementation workspace against the baseline snapshot and task contract.
 *
 * @param {string} workspaceRoot
 * @param {object} baselineSnapshot
 * @param {object} contract Task contract
 * @returns {object} Scope evaluation report
 */
function evaluateScope(workspaceRoot, baselineSnapshot, contract) {
  const root = path.resolve(workspaceRoot);
  const currentFileMap = scanDirectory(root, root);
  const baselineFiles = baselineSnapshot ? (baselineSnapshot.files || {}) : {};

  const added = [];
  const modified = [];
  const deleted = [];
  const untracked = [];

  // Check added and modified
  for (const [relPath, cur] of currentFileMap.entries()) {
    const base = baselineFiles[relPath];
    if (!base) {
      added.push(relPath);
      untracked.push(relPath);
    } else if (base.hash !== cur.hash) {
      modified.push(relPath);
    }
  }

  // Check deleted
  for (const relPath of Object.keys(baselineFiles)) {
    if (!currentFileMap.has(relPath)) {
      deleted.push(relPath);
    }
  }

  const allowedMods = new Set((contract.allowedModifications || contract.targetFiles || []).map((p) => p.replace(/\\/g, '/')));
  const allowedDirs = (contract.allowedDirectories || []).map((p) => p.replace(/\\/g, '/'));
  const targetFiles = (contract.targetFiles || []).map((p) => p.replace(/\\/g, '/'));
  const forbiddenPaths = new Set((contract.forbiddenPaths || []).map((p) => p.replace(/\\/g, '/')));

  function isPathAllowed(relPath) {
    if (allowedMods.has(relPath)) return true;

    // Check directory wildcards in allowedMods (e.g. dir/**)
    for (const mod of allowedMods) {
      if (mod.endsWith('/**')) {
        const prefix = mod.slice(0, -3);
        if (relPath === prefix || relPath.startsWith(prefix + '/')) return true;
      }
    }

    // Check allowedDirectories
    for (const dir of allowedDirs) {
      const cleanDir = dir.replace(/\/\*\*$/, '').replace(/\/$/, '');
      if (relPath === cleanDir || relPath.startsWith(cleanDir + '/')) return true;
    }

    return false;
  }

  const violations = [];

  // 1. Check if forbidden paths were touched
  for (const f of [...added, ...modified, ...deleted]) {
    if (forbiddenPaths.has(f)) {
      violations.push(`Forbidden path touched: "${f}"`);
    }
  }

  // 2. Check if modifications or additions exceed allowed scope
  for (const f of modified) {
    if (!isPathAllowed(f)) {
      violations.push(`Unauthorized file modification: "${f}" was modified but not listed in allowedModifications`);
    }
  }

  for (const f of added) {
    if (!isPathAllowed(f)) {
      violations.push(`Unauthorized file creation: "${f}" was created but not listed in allowedModifications`);
    }
  }

  for (const f of deleted) {
    violations.push(`Unauthorized file deletion: "${f}" was removed`);
  }

  // 3. Check if all target files were touched/created or already present in workspace
  const missingTargets = [];
  for (const tf of targetFiles) {
    if (tf.endsWith('/**')) {
      const prefix = tf.slice(0, -3);
      const anyTouched = [...added, ...modified].some(f => f.startsWith(prefix + '/'));
      const absPrefix = path.resolve(root, prefix);
      let existsOnDisk = false;
      try {
        if (fs.existsSync(absPrefix)) {
          const stat = fs.statSync(absPrefix);
          existsOnDisk = stat.isDirectory() ? fs.readdirSync(absPrefix).length > 0 : true;
        }
      } catch {}
      if (!anyTouched && !existsOnDisk) {
        missingTargets.push(tf);
      }
    } else {
      const touched = added.includes(tf) || modified.includes(tf);
      const absFile = path.resolve(root, tf);
      const existsOnDisk = fs.existsSync(absFile);
      if (!touched && !existsOnDisk) {
        missingTargets.push(tf);
      }
    }
  }

  if (missingTargets.length > 0) {
    violations.push(`Missing target file implementation: expected modifications in [${missingTargets.join(', ')}]`);
  }

  const valid = violations.length === 0;

  return {
    valid,
    violations,
    targetFilesSatisfied: missingTargets.length === 0,
    missingTargets,
    changes: {
      added,
      modified,
      deleted,
      untracked
    },
    allowedScope: Array.from(allowedMods),
    summary: valid
      ? `Scope check PASSED: Worker operated strictly within authorized files (${added.length} added, ${modified.length} modified).`
      : `Scope check FAILED: ${violations.length} violation(s) detected: ${violations.join('; ')}`
  };
}

/**
 * Generates unified diff representing only the changes produced by the worker,
 * including newly created and untracked files.
 *
 * @param {string} workspaceRoot
 * @param {object} scopeEvaluation
 * @returns {string} Comprehensive unified diff
 */
function generateComprehensiveDiff(workspaceRoot, scopeEvaluation) {
  const root = path.resolve(workspaceRoot);
  const diffChunks = [];

  const addedFiles = scopeEvaluation?.changes?.added || [];
  const modifiedFiles = scopeEvaluation?.changes?.modified || [];

  // 1. Tracked modified files: run git diff on each modified file specifically
  for (const relPath of modifiedFiles) {
    let diffChunk = null;
    try {
      const gitDiffChunk = execSync(`git diff -- "${relPath}"`, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }).trim();
      if (gitDiffChunk) {
        diffChunk = gitDiffChunk;
      }
    } catch {}

    if (!diffChunk) {
      // Fallback unified diff if directory is not a git repo
      const fullPath = path.join(root, relPath);
      try {
        const content = fs.readFileSync(fullPath, 'utf8');
        const lines = content.split(/\r?\n/);
        diffChunk = [
          `diff --git a/${relPath} b/${relPath}`,
          `--- a/${relPath}`,
          `+++ b/${relPath}`,
          `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map((l) => `+${l}`)
        ].join('\n');
      } catch {}
    }

    if (diffChunk) {
      diffChunks.push(diffChunk);
    }
  }

  // 2. Newly created files (untracked or new): generate standard unified diff chunk
  for (const relPath of addedFiles) {
    const fullPath = path.join(root, relPath);
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      const diffLines = [
        `diff --git a/${relPath} b/${relPath}`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/${relPath}`,
        `@@ -0,0 +1,${lines.length} @@`
      ];
      for (const line of lines) {
        diffLines.push(`+${line}`);
      }
      diffChunks.push(diffLines.join('\n'));
    } catch {}
  }

  const comprehensiveDiff = diffChunks.join('\n\n').trim();
  return redactSecrets(comprehensiveDiff);
}

module.exports = {
  takeWorkspaceSnapshot,
  evaluateScope,
  generateComprehensiveDiff,
  computeFileHash,
  toRelativePath,
  DEFAULT_IGNORED_DIRS
};
