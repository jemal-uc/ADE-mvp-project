/**
 * Test Suite: Phase 10.9.1 Multi-Root Workspace Authorization & Settings Integration
 * Tests centralized root registry, Windows path containment, junction defense,
 * sibling prefix defense, Unicode/spaces, revocation protection, and CLI/Web consistency.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const {
  defaultWorkspaceRegistry,
  WorkspaceRegistry,
  isPathContained,
  checkProtectedSystemPath,
  probeDirectoryAccess,
  SecurityError
} = require('../src/workspace-registry');

const { validateWorkspace, validateTargetPath } = require('../src/security');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { getDb, upsertTask } = require('../src/db');
const { OrchestrationEngine } = require('../src/engine');
const { buildApp } = require('../src/server/app');

console.log('===============================================================');
console.log(' Phase 10.9.1 Multi-Root Workspace Authorization Test Suite');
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
  const db = getDb();

  // Test directories setup inside sandbox
  const testRootA = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-1-root-a-' + Date.now());
  const testRootB = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-1-root-b-' + Date.now());
  const testRootSpaces = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-1 root with spaces ' + Date.now());
  const testRootUnicode = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-1-ünîçødé-📁-' + Date.now());

  fs.mkdirSync(testRootA, { recursive: true });
  fs.mkdirSync(testRootB, { recursive: true });
  fs.mkdirSync(testRootSpaces, { recursive: true });
  fs.mkdirSync(testRootUnicode, { recursive: true });

  let fastifyApp = null;
  const createdRootIds = [];
  const trackAddRoot = (opts) => {
    const rec = defaultWorkspaceRegistry.addRoot(opts);
    if (rec && rec.id) createdRootIds.push(rec.id);
    return rec;
  };

  try {
    // -------------------------------------------------------------
    // 1. Default Sandbox Behavior
    // -------------------------------------------------------------
    await runTest('1. Default Sandbox: pre-seeded as active default root in registry', () => {
      const roots = defaultWorkspaceRegistry.listRoots(false);
      assert.ok(roots.length >= 1, 'At least default sandbox root must be registered');

      const defaultRoot = defaultWorkspaceRegistry.getDefaultRoot();
      assert.ok(defaultRoot, 'Default root must exist');
      assert.strictEqual(defaultRoot.isDefault, true);

      const canonicalSandbox = fs.realpathSync.native(ALLOWED_SANDBOX_ROOT);
      assert.strictEqual(
        path.normalize(defaultRoot.canonicalPath).toLowerCase(),
        path.normalize(canonicalSandbox).toLowerCase()
      );

      // Workspaces inside default sandbox validate successfully
      const sub = path.join(ALLOWED_SANDBOX_ROOT, 'sub-dir-' + Date.now());
      fs.mkdirSync(sub, { recursive: true });
      const validated = validateWorkspace(sub);
      assert.strictEqual(
        path.normalize(validated).toLowerCase(),
        path.normalize(sub).toLowerCase()
      );
      try { fs.rmdirSync(sub); } catch {}
    });

    // -------------------------------------------------------------
    // 2. Newly Authorized Root
    // -------------------------------------------------------------
    let authorizedBRecord = null;
    await runTest('2. Newly Authorized Root: explicit authorization adds root to registry', () => {
      authorizedBRecord = trackAddRoot({
        path: testRootB,
        name: 'Secondary Test Root B',
        isDefault: false
      });

      assert.ok(authorizedBRecord);
      assert.strictEqual(authorizedBRecord.name, 'Secondary Test Root B');
      assert.strictEqual(authorizedBRecord.status, 'ACTIVE');

      const found = defaultWorkspaceRegistry.getRootById(authorizedBRecord.id);
      assert.ok(found);
      assert.strictEqual(
        path.normalize(found.canonicalPath).toLowerCase(),
        path.normalize(fs.realpathSync.native(testRootB)).toLowerCase()
      );

      // Sub-workspace inside testRootB now validates
      const subB = path.join(testRootB, 'project-in-b');
      fs.mkdirSync(subB, { recursive: true });
      const validatedB = validateWorkspace(subB);
      assert.strictEqual(
        path.normalize(validatedB).toLowerCase(),
        path.normalize(subB).toLowerCase()
      );
    });

    // -------------------------------------------------------------
    // 3. Unauthorized Custom Path
    // -------------------------------------------------------------
    await runTest('3. Unauthorized Custom Path: blocked before authorization', () => {
      const unauthDir = path.join(testRootA, 'unauthorized-target');
      fs.mkdirSync(unauthDir, { recursive: true });

      // testRootA is not yet in the registry, but inside sandbox it would pass.
      // Let's create a directory completely outside sandbox!
      const outsideDir = path.resolve(__dirname, '..', '..', 'outside-test-dir-' + Date.now());
      fs.mkdirSync(outsideDir, { recursive: true });

      assert.throws(() => {
        validateWorkspace(outsideDir);
      }, (err) => {
        return err instanceof SecurityError && err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
      }, 'Path outside authorized roots must throw WORKSPACE_BOUNDARY_ESCAPED');

      try { fs.rmdirSync(outsideDir); } catch {}
    });

    // -------------------------------------------------------------
    // 4. Windows Paths with Spaces
    // -------------------------------------------------------------
    await runTest('4. Windows Paths with Spaces: authorizes and validates paths with spaces', () => {
      const rootSpacesRecord = trackAddRoot({
        path: testRootSpaces,
        name: 'Root With Spaces'
      });

      assert.ok(rootSpacesRecord);
      const subSpaces = path.join(testRootSpaces, 'my project space 1');
      fs.mkdirSync(subSpaces, { recursive: true });

      const validated = validateWorkspace(subSpaces);
      assert.strictEqual(
        path.normalize(validated).toLowerCase(),
        path.normalize(subSpaces).toLowerCase()
      );
    });

    // -------------------------------------------------------------
    // 5. Unicode Directories
    // -------------------------------------------------------------
    await runTest('5. Unicode Directories: authorizes and validates paths with Unicode characters', () => {
      const rootUnicodeRecord = trackAddRoot({
        path: testRootUnicode,
        name: 'Unicode Root'
      });

      assert.ok(rootUnicodeRecord);
      const subUnicode = path.join(testRootUnicode, 'módülé-téśt-⚡');
      fs.mkdirSync(subUnicode, { recursive: true });

      const validated = validateWorkspace(subUnicode);
      assert.strictEqual(
        path.normalize(validated).toLowerCase(),
        path.normalize(subUnicode).toLowerCase()
      );
    });

    // -------------------------------------------------------------
    // 6. Case-Insensitive Windows Path Matching
    // -------------------------------------------------------------
    await runTest('6. Case-Insensitive Matching: matches paths regardless of drive/folder casing', () => {
      const subB = path.join(testRootB, 'case-test');
      fs.mkdirSync(subB, { recursive: true });

      const upperPath = subB.toUpperCase();
      const lowerPath = subB.toLowerCase();

      const valUpper = validateWorkspace(upperPath);
      const valLower = validateWorkspace(lowerPath);

      assert.strictEqual(
        path.normalize(valUpper).toLowerCase(),
        path.normalize(valLower).toLowerCase()
      );
    });

    // -------------------------------------------------------------
    // 7. Sibling Directory Prefix Attack Defense
    // -------------------------------------------------------------
    await runTest('7. Sibling Prefix Attack: blocks C:\\root_evil when C:\\root is authorized', () => {
      const baseDir = path.join(ALLOWED_SANDBOX_ROOT, 'sibling-base-' + Date.now());
      const evilDir = path.join(ALLOWED_SANDBOX_ROOT, 'sibling-base-' + Date.now() + '_evil');

      fs.mkdirSync(baseDir, { recursive: true });
      fs.mkdirSync(evilDir, { recursive: true });

      // Create an isolated WorkspaceRegistry to test exact sibling containment
      const isolatedRegistry = new WorkspaceRegistry({ useDb: false });
      isolatedRegistry._inMemoryRoots.clear();
      isolatedRegistry._inMemoryRoots.set('ROOT-BASE', {
        id: 'ROOT-BASE',
        name: 'Base Root',
        canonicalPath: fs.realpathSync.native(baseDir),
        status: 'ACTIVE',
        isDefault: true
      });

      // Exactly inside baseDir -> ALLOWED
      const insideDir = path.join(baseDir, 'nested');
      fs.mkdirSync(insideDir, { recursive: true });
      assert.doesNotThrow(() => {
        isolatedRegistry.validateWorkspace(insideDir);
      });

      // Sibling prefix evilDir -> BLOCKED!
      assert.throws(() => {
        isolatedRegistry.validateWorkspace(evilDir);
      }, (err) => {
        return err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
      }, 'Sibling path sharing prefix without separator must be blocked');

      try {
        fs.rmdirSync(insideDir);
        fs.rmdirSync(baseDir);
        fs.rmdirSync(evilDir);
      } catch {}
    });

    // -------------------------------------------------------------
    // 8. Parent Traversal Defense
    // -------------------------------------------------------------
    await runTest('8. Parent Traversal Defense: blocks .. traversal outside root', () => {
      const subB = path.join(testRootB, 'sub');
      fs.mkdirSync(subB, { recursive: true });

      // Traversal attempting to step outside testRootB
      const traversalPath = path.join(subB, '..', '..', 'evil-outside');
      assert.throws(() => {
        validateWorkspace(traversalPath);
      }, (err) => {
        // Can be WORKSPACE_NOT_FOUND if doesn't exist, or WORKSPACE_BOUNDARY_ESCAPED if exists
        return err.code === 'WORKSPACE_NOT_FOUND' || err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
      });
    });

    // -------------------------------------------------------------
    // 9. Junction / Symlink Escape Prevention
    // -------------------------------------------------------------
    await runTest('9. Junction / Symlink Defense: blocks junction inside authorized root escaping to unauth location', () => {
      if (process.platform !== 'win32') return;

      const outsideTarget = path.join(__dirname, '..', 'outside-junction-target-' + Date.now());
      fs.mkdirSync(outsideTarget, { recursive: true });

      const junctionInside = path.join(testRootB, 'junction-escape-test');
      try {
        // Create NTFS junction using mklink /J
        execSync(`cmd.exe /c mklink /J "${junctionInside}" "${outsideTarget}"`, { stdio: 'ignore' });

        // Creating an isolated registry that ONLY authorizes testRootB
        const isolated = new WorkspaceRegistry({ useDb: false });
        isolated._inMemoryRoots.clear();
        isolated._inMemoryRoots.set('ROOT-B', {
          id: 'ROOT-B',
          name: 'Root B Only',
          canonicalPath: fs.realpathSync.native(testRootB),
          status: 'ACTIVE',
          isDefault: true
        });

        assert.throws(() => {
          isolated.validateWorkspace(junctionInside);
        }, (err) => {
          return err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
        }, 'Junction resolving to outside target must be rejected');
      } finally {
        try { execSync(`cmd.exe /c rmdir "${junctionInside}"`, { stdio: 'ignore' }); } catch {}
        try { fs.rmdirSync(outsideTarget); } catch {}
      }
    });

    // -------------------------------------------------------------
    // 10. Revoked Authorization
    // -------------------------------------------------------------
    await runTest('10. Revoked Authorization: removing a root immediately blocks subsequent paths', () => {
      const tempRevokeRoot = path.join(ALLOWED_SANDBOX_ROOT, 'temp-revoke-root-' + Date.now());
      fs.mkdirSync(tempRevokeRoot, { recursive: true });

      const rootRec = {
        id: 'ROOT-TEMP-REVOKE-' + Date.now(),
        path: tempRevokeRoot,
        name: 'To Be Revoked'
      };

      // Works when active
      const sub = path.join(tempRevokeRoot, 'work');
      fs.mkdirSync(sub, { recursive: true });

      // Create isolated registry to test revocation without touching global sandbox
      const isolated = new WorkspaceRegistry({ useDb: false });
      isolated._inMemoryRoots.clear();
      isolated._inMemoryRoots.set(rootRec.id, {
        id: rootRec.id,
        name: 'To Be Revoked',
        canonicalPath: fs.realpathSync.native(tempRevokeRoot),
        status: 'ACTIVE',
        isDefault: false
      });
      isolated._inMemoryRoots.set('ROOT-OTHER', {
        id: 'ROOT-OTHER',
        name: 'Other Active',
        canonicalPath: fs.realpathSync.native(testRootB),
        status: 'ACTIVE',
        isDefault: true
      });

      assert.doesNotThrow(() => isolated.validateWorkspace(sub));

      // Revoke
      isolated.removeRoot(rootRec.id);

      // Now blocked!
      assert.throws(() => {
        isolated.validateWorkspace(sub);
      }, (err) => {
        return err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
      }, 'Path under revoked root must be blocked');

      try {
        fs.rmdirSync(sub);
        fs.rmdirSync(tempRevokeRoot);
      } catch {}
    });

    // -------------------------------------------------------------
    // 11. Active Task Protection During Revocation
    // -------------------------------------------------------------
    await runTest('11. Active Task Protection: cannot remove root while tasks are actively executing in it', () => {
      const activeRoot = path.join(ALLOWED_SANDBOX_ROOT, 'active-task-root-' + Date.now());
      fs.mkdirSync(activeRoot, { recursive: true });

      const rootRec = defaultWorkspaceRegistry.addRoot({
        path: activeRoot,
        name: 'Root With Active Task'
      });

      // Insert an active task under this root
      const taskId = 'TASK-ACTIVE-' + Date.now();
      const activeWs = path.join(activeRoot, 'running-project');
      fs.mkdirSync(activeWs, { recursive: true });

      upsertTask({
        id: taskId,
        prompt: 'Active job',
        workspace: activeWs,
        status: 'IMPLEMENTING'
      });

      // Attempting to remove root should throw ACTIVE_TASKS_IN_ROOT
      assert.throws(() => {
        defaultWorkspaceRegistry.removeRoot(rootRec.id);
      }, (err) => {
        return err.code === 'ACTIVE_TASKS_IN_ROOT';
      }, 'Root removal must be blocked when active tasks are running inside it');

      // Update task to COMPLETED
      upsertTask({
        id: taskId,
        status: 'COMPLETED'
      });

      // Now removal succeeds
      assert.doesNotThrow(() => {
        defaultWorkspaceRegistry.removeRoot(rootRec.id);
      });

      try {
        fs.rmdirSync(activeWs);
        fs.rmdirSync(activeRoot);
      } catch {}
    });

    // -------------------------------------------------------------
    // 12. Protection Against Authorizing Dangerous System Directories
    // -------------------------------------------------------------
    await runTest('12. Protected System Paths: rejects drive roots, Windows folder, and user root directly', () => {
      // 1. Drive root C:\
      assert.throws(() => {
        defaultWorkspaceRegistry.addRoot({ path: 'C:\\' });
      }, (err) => {
        return err.code === 'PROTECTED_SYSTEM_DIRECTORY';
      }, 'Authorizing entire drive root must be blocked');

      // 2. Windows folder
      const winDir = process.env.SystemRoot || 'C:\\Windows';
      assert.throws(() => {
        defaultWorkspaceRegistry.addRoot({ path: winDir });
      }, (err) => {
        return err.code === 'PROTECTED_SYSTEM_DIRECTORY';
      }, 'Authorizing Windows directory must be blocked');

      // 3. User profile root directly
      const userProfile = process.env.USERPROFILE || 'C:\\Users\\berto';
      assert.throws(() => {
        defaultWorkspaceRegistry.addRoot({ path: userProfile });
      }, (err) => {
        return err.code === 'PROTECTED_SYSTEM_DIRECTORY';
      }, 'Authorizing user home directory directly must be blocked');
    });

    // -------------------------------------------------------------
    // 13. Missing Directory Validation
    // -------------------------------------------------------------
    await runTest('13. Missing Directory: rejects authorizing non-existent paths', () => {
      const nonExistent = path.join(ALLOWED_SANDBOX_ROOT, 'does-not-exist-12345');
      assert.throws(() => {
        defaultWorkspaceRegistry.addRoot({ path: nonExistent });
      }, (err) => {
        return err.code === 'DIRECTORY_NOT_FOUND';
      }, 'Non-existent directory cannot be authorized');
    });

    // -------------------------------------------------------------
    // 14. Restart Persistence
    // -------------------------------------------------------------
    await runTest('14. Restart Persistence: authorized roots persist in SQLite across registry re-instantiation', () => {
      const persistentPath = path.join(ALLOWED_SANDBOX_ROOT, 'persistent-root-' + Date.now());
      fs.mkdirSync(persistentPath, { recursive: true });

      const added = defaultWorkspaceRegistry.addRoot({
        path: persistentPath,
        name: 'Persistent Root Test'
      });

      // Create a fresh new instance of WorkspaceRegistry (simulates application restart)
      const freshRegistry = new WorkspaceRegistry();
      const freshRoots = freshRegistry.listRoots(false);

      const found = freshRoots.find(r => r.id === added.id);
      assert.ok(found, 'Added root must persist across registry instantiation');
      assert.strictEqual(
        path.normalize(found.canonicalPath).toLowerCase(),
        path.normalize(fs.realpathSync.native(persistentPath)).toLowerCase()
      );

      // Clean up
      defaultWorkspaceRegistry.removeRoot(added.id);
      try { fs.rmdirSync(persistentPath); } catch {}
    });

    // -------------------------------------------------------------
    // 15. CLI & Engine Integration
    // -------------------------------------------------------------
    await runTest('15. CLI & Engine Integration: OrchestrationEngine accepts authorized roots and rejects unauthorized', () => {
      const engine = new OrchestrationEngine();

      // Authorized root B
      const allowedWs = path.join(testRootB, 'cli-test-project');
      fs.mkdirSync(allowedWs, { recursive: true });

      const taskRec = engine.createTask({
        task: 'CLI validation test',
        workspace: allowedWs
      });
      assert.ok(taskRec && taskRec.id);
      assert.strictEqual(
        path.normalize(taskRec.workspace).toLowerCase(),
        path.normalize(allowedWs).toLowerCase()
      );

      // Unauthorized workspace
      const unauthWs = path.resolve(__dirname, '..', '..', 'unauth-cli-ws-' + Date.now());
      fs.mkdirSync(unauthWs, { recursive: true });

      assert.throws(() => {
        engine.createTask({
          task: 'Should fail',
          workspace: unauthWs
        });
      }, (err) => {
        return err.code === 'WORKSPACE_BOUNDARY_ESCAPED';
      }, 'Engine must reject unauthorized workspace');

      try { fs.rmdirSync(unauthWs); } catch {}
    });

    // -------------------------------------------------------------
    // 16. Fastify API Integration
    // -------------------------------------------------------------
    await runTest('16. Fastify API: /api/workspaces/roots and /validate endpoints', async () => {
      fastifyApp = await buildApp({ logger: false, port: 3000 });

      // 1. GET /api/workspaces/roots
      const rootsRes = await fastifyApp.inject({
        method: 'GET',
        url: '/api/workspaces/roots'
      });
      assert.strictEqual(rootsRes.statusCode, 200);
      const rootsBody = JSON.parse(rootsRes.payload);
      assert.strictEqual(rootsBody.success, true);
      assert.ok(rootsBody.roots.length >= 1);

      // 2. POST /api/workspaces/validate on authorized path
      const validRes = await fastifyApp.inject({
        method: 'POST',
        url: '/api/workspaces/validate',
        headers: {
          'content-type': 'application/json',
          'x-requested-with': 'ade-orchestrator'
        },
        payload: {
          workspacePath: path.join(testRootB, 'cli-test-project')
        }
      });
      assert.strictEqual(validRes.statusCode, 200);
      const validBody = JSON.parse(validRes.payload);
      assert.strictEqual(validBody.valid, true);
      assert.ok(validBody.authorizedRoot);

      // 3. POST /api/workspaces/validate on unauthorized path
      const invalidRes = await fastifyApp.inject({
        method: 'POST',
        url: '/api/workspaces/validate',
        headers: {
          'content-type': 'application/json',
          'x-requested-with': 'ade-orchestrator'
        },
        payload: {
          workspacePath: 'C:\\Windows\\System32'
        }
      });
      assert.strictEqual(invalidRes.statusCode, 200);
      const invalidBody = JSON.parse(invalidRes.payload);
      assert.strictEqual(invalidBody.valid, false);
      assert.strictEqual(invalidBody.code, 'WORKSPACE_BOUNDARY_ESCAPED');
    });

    // -------------------------------------------------------------
    // 17. User Acceptance Example: TES SEMUA AGEN\ADE\TEST1
    // -------------------------------------------------------------
    await runTest('17. Acceptance Example: TES SEMUA AGEN\\ADE\\TEST1 allowed after explicit authorization', () => {
      const acceptanceRoot = 'C:\\Users\\berto\\Downloads\\Portofolio\\TES SEMUA AGEN\\ADE';
      const acceptanceWorkspace = 'C:\\Users\\berto\\Downloads\\Portofolio\\TES SEMUA AGEN\\ADE\\TEST1';

      if (fs.existsSync(acceptanceRoot)) {
        // Authorize acceptance root
        const rootRecord = defaultWorkspaceRegistry.addRoot({
          path: acceptanceRoot,
          name: 'TES SEMUA AGEN Workspace'
        });

        assert.ok(rootRecord);

        // Validation succeeds!
        const validated = validateWorkspace(acceptanceWorkspace);
        assert.strictEqual(
          path.normalize(validated).toLowerCase(),
          path.normalize(fs.realpathSync.native(acceptanceWorkspace)).toLowerCase()
        );

        // Clean up
        defaultWorkspaceRegistry.removeRoot(rootRecord.id);
      }
    });

  } finally {
    // Cleanup any created roots from defaultWorkspaceRegistry
    for (const id of createdRootIds) {
      try { defaultWorkspaceRegistry.removeRoot(id); } catch {}
    }

    // Cleanup temporary test directories
    try { fs.rmSync(testRootA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(testRootB, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(testRootSpaces, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(testRootUnicode, { recursive: true, force: true }); } catch {}
    if (fastifyApp) await fastifyApp.close();
  }

  console.log('---------------------------------------------------------------');
  console.log(` Test Summary: ${passedTests} passed, 0 failed`);
  console.log('---------------------------------------------------------------');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
