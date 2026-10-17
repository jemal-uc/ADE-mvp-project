/**
 * Test Suite: Phase 10.9.2 Codex Workspace Trust, Intent Parsing & New Project Reliability
 * Tests Codex preflight in Git vs Non-Git authorized workspaces,
 * Indonesian & English intent parsing (no false "go" / no adjective target directories),
 * slugification, Windows reserved names, project root confinement, and multi-root worker preflight.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const {
  defaultWorkspaceRegistry,
  WorkspaceRegistry
} = require('../src/workspace-registry');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const {
  checkCodexPreflight,
  CodexPreflightError,
  CODEX_STATUS
} = require('../src/codex-preflight');
const {
  createUserIntent,
  extractProductName,
  extractTargetDirectory,
  slugifyProjectName,
  extractStackTokens,
  computeIntentHash
} = require('../src/intent');
const {
  resolveProjectRoots,
  prepareProjectDirectory
} = require('../src/project-isolation');
const { buildAnalystPrompt } = require('../src/context-builder');
const { createContractFromPlan } = require('../src/contract');
const { CodexAgentAdapter } = require('../src/adapters/codex');
const { preflightWorkerCheck } = require('../src/worker');
const { EvidenceManifest, FAILURE_CATEGORIES, COVERAGE_STATUSES, createValidationRecord, VALIDATION_STATUSES } = require('../src/evidence-manifest');

console.log('===============================================================');
console.log(' Phase 10.9.2 Codex Trust, Intent & Project Reliability Suite');
console.log('===============================================================');

let passedTests = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

async function main() {
  const testBaseDir = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-2-tests-' + Date.now());
  fs.mkdirSync(testBaseDir, { recursive: true });

  // 1. Authorized Git repo
  const gitDir = path.join(testBaseDir, 'git-repo');
  fs.mkdirSync(gitDir, { recursive: true });
  execSync('git init', { cwd: gitDir, stdio: 'ignore' });
  execSync('git config user.email "test@example.com"', { cwd: gitDir, stdio: 'ignore' });
  execSync('git config user.name "Test Runner"', { cwd: gitDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(gitDir, 'README.md'), '# Git Repo');
  execSync('git add README.md && git commit -m "Initial commit"', { cwd: gitDir, stdio: 'ignore' });

  // 2. Authorized Non-Git workspace
  const nonGitDir = path.join(testBaseDir, 'empty-non-git');
  fs.mkdirSync(nonGitDir, { recursive: true });

  // 3. Multi-root workspace outside default sandbox root
  const externalNonGitDir = path.join('C:\\Users\\berto\\Downloads\\Portofolio\\TES SEMUA AGEN\\ADE\\TEST1');
  let hasExternalTestDir = false;
  try {
    if (fs.existsSync(externalNonGitDir)) {
      hasExternalTestDir = true;
    }
  } catch {}

  // 4. Unauthorized workspace (exists on disk, but not in authorized roots)
  const unauthorizedDir = path.resolve('C:\\Windows\\Temp\\unauthorized-ade-test-' + Date.now());
  try {
    fs.mkdirSync(unauthorizedDir, { recursive: true });
  } catch {}

  try {
    // -------------------------------------------------------------
    // Section 1: Codex Preflight Diagnostics
    // -------------------------------------------------------------
    console.log('\n--- Section 1: Codex Preflight Diagnostics ---');

    await runTest('Preflight recognizes authorized Git repository and does NOT add --skip-git-repo-check', () => {
      const res = checkCodexPreflight(gitDir);
      assert.strictEqual(res.ok, true, 'Preflight should succeed for authorized Git repo');
      assert.strictEqual(res.status, CODEX_STATUS.VALID_GIT_REPO);
      assert.strictEqual(res.isGitRepo, true);
      assert.deepStrictEqual(res.cliOptions, [], 'Git repos must not require --skip-git-repo-check');
    });

    await runTest('Preflight recognizes authorized Non-Git workspace and provides --skip-git-repo-check', () => {
      const res = checkCodexPreflight(nonGitDir);
      assert.strictEqual(res.ok, true, 'Preflight should succeed for authorized non-git workspace');
      assert.strictEqual(res.status, CODEX_STATUS.NON_GIT_AUTHORIZED_WORKSPACE);
      assert.strictEqual(res.isGitRepo, false);
      assert.ok(res.cliOptions.includes('--skip-git-repo-check'), 'Must include --skip-git-repo-check option');
      assert.strictEqual(res.authorization.authorized, true);
    });

    await runTest('Preflight rejects unauthorized workspace with UNAUTHORIZED_WORKSPACE', () => {
      const res = checkCodexPreflight(unauthorizedDir);
      assert.strictEqual(res.ok, false, 'Preflight must fail for unauthorized workspace');
      assert.strictEqual(res.status, CODEX_STATUS.UNAUTHORIZED_WORKSPACE);
      assert.ok(res.error.includes('authorized workspace root') || res.error.includes('SECURITY BOUNDARY'), 'Error must cite authorization');
    });

    if (hasExternalTestDir) {
      await runTest('Preflight recognizes secondary authorized root (TEST1) as non-git authorized', () => {
        const res = checkCodexPreflight(externalNonGitDir);
        assert.strictEqual(res.ok, true, 'TEST1 must be authorized');
        assert.strictEqual(res.status, CODEX_STATUS.NON_GIT_AUTHORIZED_WORKSPACE);
        assert.ok(res.cliOptions.includes('--skip-git-repo-check'));
      });
    }

    await runTest('CodexAgentAdapter.checkReadiness returns status and cliOptions', async () => {
      const adapter = new CodexAgentAdapter({ id: 'codex', name: 'OpenAI Codex CLI' });
      const ready = await adapter.checkReadiness(nonGitDir);
      assert.strictEqual(ready.ready, true);
      assert.strictEqual(ready.isGitRepo, false);
      assert.ok(ready.cliOptions.includes('--skip-git-repo-check'));

      const unready = await adapter.checkReadiness(unauthorizedDir);
      assert.strictEqual(unready.ready, false);
      assert.strictEqual(unready.status, CODEX_STATUS.UNAUTHORIZED_WORKSPACE);
    });

    // -------------------------------------------------------------
    // Section 2: Intent Parsing & Language Isolation
    // -------------------------------------------------------------
    console.log('\n--- Section 2: Intent Parsing & Indonesian Isolation ---');

    const personalFinancePrompt = `Bangun aplikasi Personal Finance Tracker yang benar-benar modular dan siap pakai dengan FastAPI, React, TypeScript, dan SQLite. Fitur utama mencakup pencatatan pemasukan/pengeluaran, kategori transaksi, ringkasan saldo, dan visualisasi grafik sederhana.`;

    await runTest('Intent parser accurately extracts product name "Personal Finance Tracker"', () => {
      const name = extractProductName(personalFinancePrompt);
      assert.strictEqual(name, 'Personal Finance Tracker');
    });

    await runTest('Slugify converts "Personal Finance Tracker" to "personal-finance-tracker"', () => {
      const slug = slugifyProjectName('Personal Finance Tracker');
      assert.strictEqual(slug, 'personal-finance-tracker');
    });

    await runTest('Target directory ignores Indonesian adverb "benar-benar" and resolves to slug', () => {
      const dir = extractTargetDirectory(personalFinancePrompt, 'Personal Finance Tracker');
      assert.strictEqual(dir, 'personal-finance-tracker', 'Must NOT be "benar-benar"');
    });

    await runTest('Indonesian words (kategori, ringkasan, algo) do NOT trigger "go" in requiredStack', () => {
      const stack = extractStackTokens(personalFinancePrompt);
      assert.ok(!stack.includes('go'), 'Must NOT match "go" inside "kategori" or "ringkasan"');
      assert.ok(stack.includes('fastapi'), 'Must match fastapi');
      assert.ok(stack.includes('react'), 'Must match react');
      assert.ok(stack.includes('typescript'), 'Must match typescript');
      assert.ok(stack.includes('sqlite'), 'Must match sqlite');
      assert.ok(stack.includes('python'), 'Must match python (inferred from FastAPI)');
    });

    await runTest('Explicit Golang request correctly triggers "go"', () => {
      const goPrompt1 = 'Build a high performance microservice using Go language and Gin.';
      const stack1 = extractStackTokens(goPrompt1);
      assert.ok(stack1.includes('go'), 'Must match "Go language"');

      const goPrompt2 = 'Aplikasi backend menggunakan go dan mongodb.';
      const stack2 = extractStackTokens(goPrompt2);
      assert.ok(stack2.includes('go'), 'Must match "menggunakan go"');

      const goPrompt3 = 'Create an API written in Golang with fiber framework.';
      const stack3 = extractStackTokens(goPrompt3);
      assert.ok(stack3.includes('go'), 'Must match "Golang"');
    });

    await runTest('Full createUserIntent generates correct structured payload for Personal Finance Tracker', () => {
      const intent = createUserIntent(personalFinancePrompt, { workspace: nonGitDir });
      assert.strictEqual(intent.productName, 'Personal Finance Tracker');
      assert.strictEqual(intent.targetDirectory, 'personal-finance-tracker');
      assert.strictEqual(intent.deliverableType, 'APPLICATION');
      assert.strictEqual(intent.targetPlatform, 'fullstack');
      assert.ok(!intent.requiredStack.includes('go'), 'requiredStack must not include go');
      assert.ok(intent.requiredStack.includes('fastapi'));
      assert.ok(intent.requiredStack.includes('react'));
      assert.ok(intent.intentHash && intent.intentHash.length === 64, 'Must have 64-char sha256 hash');
    });

    // -------------------------------------------------------------
    // Section 3: Slugification, Unicode & Windows Reserved Devices
    // -------------------------------------------------------------
    console.log('\n--- Section 3: Slugification, Unicode & Windows Reserved Names ---');

    await runTest('Slugify strips accents and diacritics', () => {
      const slug = slugifyProjectName('Café Déjà Vu Application');
      assert.strictEqual(slug, 'cafe-deja-vu-application');
    });

    await runTest('Slugify handles emojis and punctuation gracefully', () => {
      const slug = slugifyProjectName('💰 Budget & Expense Tracker v2.0!!');
      assert.strictEqual(slug, 'budget-expense-tracker-v2-0');
    });

    await runTest('Slugify protects Windows reserved names (CON, AUX, NUL, COM1, LPT1)', () => {
      assert.strictEqual(slugifyProjectName('CON'), 'con-app');
      assert.strictEqual(slugifyProjectName('aux'), 'aux-app');
      assert.strictEqual(slugifyProjectName('NUL'), 'nul-app');
      assert.strictEqual(slugifyProjectName('prn'), 'prn-app');
      assert.strictEqual(slugifyProjectName('com1'), 'com1-app');
      assert.strictEqual(slugifyProjectName('lpt3'), 'lpt3-app');
    });

    await runTest('Slugify falls back to "app-project" on completely empty or symbol-only input', () => {
      assert.strictEqual(slugifyProjectName(''), 'app-project');
      assert.strictEqual(slugifyProjectName('   ---   '), 'app-project');
      assert.strictEqual(slugifyProjectName('$$$###@@@'), 'app-project');
    });

    await runTest('Intent hash is deterministic across multiple calls with same intent', () => {
      const intent1 = createUserIntent(personalFinancePrompt, { workspace: nonGitDir });
      const intent2 = createUserIntent(personalFinancePrompt, { workspace: nonGitDir });
      assert.strictEqual(intent1.intentHash, intent2.intentHash);
    });

    // -------------------------------------------------------------
    // Section 4: Project Root Confinement & Scope Guard
    // -------------------------------------------------------------
    console.log('\n--- Section 4: Project Root Confinement & Scope Boundaries ---');

    await runTest('resolveProjectRoots derives canonical projectRoot from workspace + targetDirectory', () => {
      const roots = resolveProjectRoots(nonGitDir, personalFinancePrompt);
      assert.strictEqual(roots.relativeProjectDir, 'personal-finance-tracker');
      assert.strictEqual(roots.projectRoot, path.join(nonGitDir, 'personal-finance-tracker'));
    });

    await runTest('prepareProjectDirectory creates the canonical project directory', () => {
      const targetSubdir = path.join(nonGitDir, 'personal-finance-tracker');
      assert.strictEqual(fs.existsSync(targetSubdir), false);
      const res = prepareProjectDirectory(targetSubdir);
      assert.strictEqual(res.initialized, true);
      assert.strictEqual(fs.existsSync(targetSubdir), true);
    });

    await runTest('buildAnalystPrompt injects relativeProjectDir into prompt instructions', () => {
      const prompt = buildAnalystPrompt(personalFinancePrompt, nonGitDir, {
        relativeProjectDir: 'personal-finance-tracker',
        userIntent: { deliverableType: 'APPLICATION', targetDirectory: 'personal-finance-tracker' }
      });
      assert.ok(prompt.includes('PROJECT ROOT CONFINEMENT MANDATE'), 'Must include project root mandate');
      assert.ok(prompt.includes('personal-finance-tracker/'), 'Must specify personal-finance-tracker/ prefix');
      assert.ok(prompt.includes('"allowedDirectories": ["personal-finance-tracker"]'), 'Must specify allowedDirectories');
    });

    await runTest('createContractFromPlan retains allowedDirectories and projectRoot', () => {
      const mockPlan = {
        taskId: 'TASK-TEST-1092',
        targetFile: 'personal-finance-tracker/backend/main.py',
        targetFiles: [
          'personal-finance-tracker/backend/main.py',
          'personal-finance-tracker/frontend/src/App.tsx'
        ],
        allowedDirectories: ['personal-finance-tracker'],
        taskDescription: 'Build personal finance tracker',
        acceptanceCriteria: ['Must create FastAPI server', 'Must create React frontend'],
        implementationInstructions: 'Write files under personal-finance-tracker'
      };

      const contract = createContractFromPlan(mockPlan, personalFinancePrompt, nonGitDir, {
        projectRoot: path.join(nonGitDir, 'personal-finance-tracker'),
        allowedDirectories: ['personal-finance-tracker']
      });

      assert.strictEqual(contract.projectRoot, path.join(nonGitDir, 'personal-finance-tracker'));
      assert.ok(contract.allowedDirectories.includes('personal-finance-tracker'));
      assert.ok(contract.contractHash && contract.contractHash.length === 64);
    });

    await runTest('Worker preflight check succeeds for multi-root authorized workspace', () => {
      const preflight = preflightWorkerCheck(nonGitDir);
      assert.strictEqual(preflight.ok, true);
      assert.strictEqual(preflight.passed, true);

      if (hasExternalTestDir) {
        const extPreflight = preflightWorkerCheck(externalNonGitDir);
        assert.strictEqual(extPreflight.ok, true, 'External TEST1 root must pass worker preflight');
      }

      const unauthPreflight = preflightWorkerCheck(unauthorizedDir);
      assert.strictEqual(unauthPreflight.ok, false);
      assert.strictEqual(unauthPreflight.code, 'PERMISSION_DENIED');
    });

    // -------------------------------------------------------------
    // Section 5: Evidence Manifest Reconciliation & Verification Overrides
    // -------------------------------------------------------------
    console.log('\n--- Section 5: Evidence Manifest Reconciliation ---');

    await runTest('Analyst MISMATCH overrides static test PASSED and blocks technical approval', () => {
      const manifest = new EvidenceManifest({
        taskId: 'TASK-RECONCILE-01',
        revisionRound: 1,
        projectProfile: 'fullstack-fastapi-react',
        criteria: [
          'Backend provides health endpoint',
          'Responsive 360px layout without overflow'
        ],
        targetFiles: ['backend/main.py', 'frontend/src/App.tsx']
      });

      // 1. Static validation passed
      const staticValRecord = createValidationRecord({
        status: VALIDATION_STATUSES.PASSED,
        exitCode: 0,
        output: 'Static syntax passed',
        command: 'syntax_check'
      });

      manifest.evaluateCriteriaEvidence({
        gitDiff: 'diff --git a/backend/main.py b/backend/main.py\n+app = FastAPI()',
        scopeEvaluation: { valid: true },
        validationRecord: staticValRecord
      });

      const initialSummary = manifest.summarize();
      assert.strictEqual(initialSummary.isFullyVerified, true);
      assert.strictEqual(initialSummary.canApproveTechnically, true);

      // 2. Reconcile with Analyst Verification that found a responsive defect
      const mockAnalystVerification = {
        verdict: 'MISMATCH',
        aligned: false,
        decisionExplanation: {
          summary: 'Responsive layout defect detected at 360px viewport.',
          rationale: 'Table width exceeds viewport without min-width: 0 on grid item.'
        },
        criteriaEvaluations: [
          { criterion: 'Backend provides health endpoint', satisfied: true, evidence: 'Verified' },
          { criterion: 'Responsive 360px layout without overflow', satisfied: false, evidence: 'Clipping at 360px' }
        ]
      };

      manifest.reconcileWithAnalystVerification(mockAnalystVerification);
      const reconciledSummary = manifest.summarize();

      assert.strictEqual(reconciledSummary.isFullyVerified, false, 'MISMATCH must disallow isFullyVerified=true');
      assert.strictEqual(reconciledSummary.canApproveTechnically, false, 'MISMATCH must disallow canApproveTechnically=true');
      assert.strictEqual(reconciledSummary.overallCategory, FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT);
      assert.strictEqual(reconciledSummary.hasActionableCodeDefect, true);
      assert.strictEqual(manifest.requirements[1].coverageStatus, COVERAGE_STATUSES.BLOCKED);
    });

    await runTest('Reconciled manifest allows approval when Analyst confirms ALIGNED with 100% satisfied criteria', () => {
      const manifest = new EvidenceManifest({
        taskId: 'TASK-RECONCILE-02',
        revisionRound: 2,
        projectProfile: 'fullstack-fastapi-react',
        criteria: [
          'Backend provides health endpoint',
          'Responsive 360px layout without overflow'
        ],
        targetFiles: ['backend/main.py', 'frontend/src/App.tsx']
      });

      manifest.evaluateCriteriaEvidence({
        gitDiff: 'diff --git a/styles.css b/styles.css\n+.work-list-column { min-width: 0; }',
        scopeEvaluation: { valid: true },
        validationRecord: createValidationRecord({ status: VALIDATION_STATUSES.PASSED, exitCode: 0 })
      });

      const mockAnalystAligned = {
        verdict: 'ALIGNED',
        aligned: true,
        decisionExplanation: { summary: 'All criteria fully satisfied.', rationale: 'Compliant' },
        criteriaEvaluations: [
          { criterion: 'Backend provides health endpoint', satisfied: true, evidence: 'OK' },
          { criterion: 'Responsive 360px layout without overflow', satisfied: true, evidence: 'OK' }
        ]
      };

      manifest.reconcileWithAnalystVerification(mockAnalystAligned);
      const summary = manifest.summarize();

      assert.strictEqual(summary.isFullyVerified, true);
      assert.strictEqual(summary.canApproveTechnically, true);
      assert.strictEqual(summary.overallCategory, FAILURE_CATEGORIES.SUCCESS);
      assert.strictEqual(summary.blockedCount, 0);
    });

  } finally {
    // Cleanup temporary test sandbox dir
    try {
      fs.rmSync(testBaseDir, { recursive: true, force: true });
    } catch {}
  }

  console.log('\n===============================================================');
  console.log(` ALL ${passedTests} TESTS PASSED SUCCESSFULLY!`);
  console.log('===============================================================\n');
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
