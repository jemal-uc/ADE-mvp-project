/**
 * Language-Aware Automated Test Strategy & Verification Module (Phase 10.3.1)
 * Detects appropriate verification strategies (Python py_compile, Node scripts, unit tests)
 * and distinguishes between TEST_PASSED, TEST_FAILED, TEST_NOT_CONFIGURED, and TEST_ENVIRONMENT_ERROR.
 */

const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');
const { redactSecrets } = require('./security');
const { createValidationRecord, VALIDATION_STATUSES } = require('./evidence-manifest');

const TEST_STATUSES = {
  TEST_PASSED: 'TEST_PASSED',
  TEST_FAILED: 'TEST_FAILED',
  TEST_NOT_CONFIGURED: 'TEST_NOT_CONFIGURED',
  TEST_ENVIRONMENT_ERROR: 'TEST_ENVIRONMENT_ERROR'
};

/**
 * Checks if a string contains common npm test placeholder boilerplate.
 */
function isDefaultNpmTestScript(script) {
  if (!script || typeof script !== 'string') return true;
  const s = script.toLowerCase();
  return (
    s.includes('no test specified') ||
    s.includes('echo "error: no test specified"') ||
    s.includes('exit 1') && s.includes('error:')
  );
}

/**
 * Searches for Python test files in the workspace.
 */
function findPythonTests(workspaceRoot) {
  const testCandidates = [];
  try {
    const entries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && (entry.name === 'tests' || entry.name === 'test')) {
        testCandidates.push(entry.name);
      } else if (entry.isFile() && (entry.name.startsWith('test_') || entry.name.endsWith('_test.py'))) {
        testCandidates.push(entry.name);
      }
    }
  } catch {}
  return testCandidates;
}

/**
 * Determines and executes the appropriate test strategy for a task.
 *
 * @param {string} workspaceRoot
 * @param {object} contract Task contract
 * @param {string|null} [explicitCmd] Optional user-provided test command
 * @param {object} [options]
 * @returns {Promise<object>} Test evidence report
 */
async function executeTestStrategy(workspaceRoot, contract, explicitCmd = null, options = {}) {
  const root = path.resolve(workspaceRoot);
  const timeoutMs = options.timeoutMs || 120000;

  // 1. Explicit command takes precedence if specified
  if (explicitCmd && typeof explicitCmd === 'string' && explicitCmd.trim()) {
    const cmd = explicitCmd.trim();

    // Guard: If explicit command is npm test but workspace lacks package.json, report actionable preflight error
    if (cmd.toLowerCase().includes('npm') && !fs.existsSync(path.join(root, 'package.json'))) {
      const errMsg = `Explicit test command "${cmd}" requires a Node.js project, but package.json not found in workspace "${root}". For static HTML projects, use HTML document validation instead of npm test.`;
      const valRec = createValidationRecord({
        status: VALIDATION_STATUSES.ENVIRONMENT_ERROR,
        exitCode: 1,
        output: errMsg,
        command: cmd,
        toolchain: 'node',
        projectProfile: options.projectProfile || 'custom',
        durationMs: 0
      });
      return {
        status: TEST_STATUSES.TEST_ENVIRONMENT_ERROR,
        passed: false,
        command: cmd,
        exitCode: 1,
        durationMs: 0,
        output: errMsg,
        strategy: 'explicit_command_preflight_failed',
        validationRecord: valRec
      };
    }

    const result = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd],
      root,
      { timeoutMs }
    );

    const passed = result.code === 0;
    const rawOut = (result.stdout + '\n' + result.stderr).trim();
    const valRec = createValidationRecord({
      status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
      exitCode: result.code,
      output: rawOut,
      command: cmd,
      toolchain: 'custom',
      projectProfile: options.projectProfile || 'custom',
      durationMs: result.durationMs
    });
    return {
      status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
      passed,
      command: cmd,
      exitCode: result.code,
      durationMs: result.durationMs,
      output: redactSecrets(rawOut),
      strategy: 'explicit_command',
      validationRecord: valRec
    };
  }

  // 2. Language & file inspection
  const targetFiles = contract ? (contract.targetFiles || []) : [];
  const primaryTarget = targetFiles[0] || '';
  const ext = path.extname(primaryTarget).toLowerCase();

  // A. Python Verification Strategy
  if (ext === '.py' || targetFiles.some((f) => f.endsWith('.py'))) {
    const pyTests = findPythonTests(root);

    if (pyTests.length > 0) {
      // Execute Python unit tests
      const result = await runProcess(
        'python',
        ['-m', 'unittest', 'discover', '-s', '.'],
        root,
        { timeoutMs }
      );

      const passed = result.code === 0;
      const rawOut = (result.stdout + '\n' + result.stderr).trim();
      const valRec = createValidationRecord({
        status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: result.code,
        output: rawOut,
        command: 'python -m unittest discover',
        toolchain: 'python',
        projectProfile: 'python-cli',
        durationMs: result.durationMs
      });
      return {
        status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
        passed,
        command: 'python -m unittest discover',
        exitCode: result.code,
        durationMs: result.durationMs,
        output: redactSecrets(rawOut),
        strategy: 'python_unittest',
        validationRecord: valRec
      };
    } else {
      // Syntax & Compilation Verification for each target Python file
      const pyFiles = targetFiles.filter((f) => f.endsWith('.py'));
      const compileResults = [];
      let allPassed = true;

      for (const pyFile of pyFiles) {
        const fullPath = path.join(root, pyFile);
        if (!fs.existsSync(fullPath)) {
          allPassed = false;
          compileResults.push(`File not found for syntax verification: ${pyFile}`);
          continue;
        }

        const res = await runProcess(
          'python',
          ['-m', 'py_compile', fullPath],
          root,
          { timeoutMs: 15000 }
        );

        if (res.code === 0) {
          compileResults.push(`[PASS] Syntax & byte-compilation valid: ${pyFile}`);
        } else {
          allPassed = false;
          compileResults.push(`[FAIL] Syntax error in ${pyFile}:\n${res.stderr || res.stdout}`);
        }
      }

      const valRec = createValidationRecord({
        status: allPassed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: allPassed ? 0 : 1,
        output: compileResults.join('\n'),
        command: `python -m py_compile ${pyFiles.join(' ')}`,
        toolchain: 'python',
        projectProfile: 'python-cli',
        durationMs: 500
      });

      return {
        status: allPassed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
        passed: allPassed,
        command: `python -m py_compile ${pyFiles.join(' ')}`,
        exitCode: allPassed ? 0 : 1,
        durationMs: 500,
        output: compileResults.join('\n'),
        strategy: 'python_syntax_check',
        validationRecord: valRec
      };
    }
  }

  // B. Node / JavaScript Verification Strategy
  const pkgJsonPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    let pkg = {};
    try {
      pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    } catch {}

    const testScript = pkg?.scripts?.test;
    if (!testScript || isDefaultNpmTestScript(testScript)) {
      const valRec = createValidationRecord({
        status: VALIDATION_STATUSES.TEST_NOT_CONFIGURED,
        exitCode: 0,
        output: 'No automated test suite configured in package.json (no custom test script).',
        command: 'none',
        toolchain: 'node',
        projectProfile: 'node-backend',
        durationMs: 0
      });
      return {
        status: TEST_STATUSES.TEST_NOT_CONFIGURED,
        passed: true,
        command: 'none',
        exitCode: 0,
        durationMs: 0,
        output: 'No automated test suite configured in package.json (no custom test script).',
        strategy: 'npm_not_configured',
        validationRecord: valRec
      };
    }

    // Execute configured npm test
    const result = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      process.platform === 'win32' ? ['/c', 'npm test'] : ['-c', 'npm test'],
      root,
      { timeoutMs }
    );

    const passed = result.code === 0;
    const rawOut = (result.stdout + '\n' + result.stderr).trim();
    const valRec = createValidationRecord({
      status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
      exitCode: result.code,
      output: rawOut,
      command: 'npm test',
      toolchain: 'node',
      projectProfile: 'node-backend',
      durationMs: result.durationMs
    });
    return {
      status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
      passed,
      command: 'npm test',
      exitCode: result.code,
      durationMs: result.durationMs,
      output: redactSecrets(rawOut),
      strategy: 'npm_test',
      validationRecord: valRec
    };
  }

  // C. Static HTML Verification Strategy (Phase 10.11.1)
  const isHtmlTarget = ext === '.html' || targetFiles.some(f => f.endsWith('.html')) || fs.existsSync(path.join(root, 'index.html'));
  if (isHtmlTarget && !fs.existsSync(pkgJsonPath)) {
    return await executeHtmlValidation(root, targetFiles, options);
  }

  // D. Fallback: No automated tests configured
  const valRec = createValidationRecord({
    status: VALIDATION_STATUSES.TEST_NOT_CONFIGURED,
    exitCode: 0,
    output: 'No automated test framework detected for this workspace.',
    command: 'none',
    toolchain: 'generic',
    projectProfile: 'generic-unknown',
    durationMs: 0
  });
  return {
    status: TEST_STATUSES.TEST_NOT_CONFIGURED,
    passed: true,
    command: 'none',
    exitCode: 0,
    durationMs: 0,
    output: 'No automated test framework detected for this workspace.',
    strategy: 'none',
    validationRecord: valRec
  };
}

/**
 * Validates standalone HTML files, document structure, responsive viewport, and local assets.
 *
 * @param {string} root
 * @param {string[]} targetFiles
 * @param {object} options
 * @returns {Promise<object>}
 */
async function executeHtmlValidation(root, targetFiles = [], options = {}) {
  const htmlFiles = targetFiles.filter(f => f.endsWith('.html'));
  const primaryHtml = htmlFiles[0] || (fs.existsSync(path.join(root, 'index.html')) ? 'index.html' : null);

  const results = [];
  let allPassed = true;

  if (!primaryHtml) {
    results.push('[FAIL] No HTML document found in target files or workspace (expected index.html).');
    allPassed = false;
  } else {
    const fullPath = path.join(root, primaryHtml);
    if (!fs.existsSync(fullPath)) {
      results.push(`[FAIL] HTML file does not exist on disk: ${primaryHtml}`);
      allPassed = false;
    } else {
      results.push(`[PASS] Required HTML file exists on disk: ${primaryHtml}`);
      const content = fs.readFileSync(fullPath, 'utf8');

      // 1. Structure check
      const hasDoctype = /<!doctype\s+html/i.test(content);
      const hasHtml = /<html[^>]*>[\s\S]*<\/html>/i.test(content);
      const hasHead = /<head[^>]*>[\s\S]*<\/head>/i.test(content);
      const hasBody = /<body[^>]*>[\s\S]*<\/body>/i.test(content);

      if (hasDoctype && hasHtml && hasHead && hasBody) {
        results.push('[PASS] HTML5 document structure is valid (DOCTYPE, html, head, body tags present).');
      } else {
        const missing = [];
        if (!hasDoctype) missing.push('<!DOCTYPE html>');
        if (!hasHtml) missing.push('<html>...</html>');
        if (!hasHead) missing.push('<head>...</head>');
        if (!hasBody) missing.push('<body>...</body>');
        results.push(`[FAIL] Invalid HTML document structure. Missing: ${missing.join(', ')}`);
        allPassed = false;
      }

      // 2. Responsive Viewport Check
      const hasViewport = /<meta\s+[^>]*name=["']viewport["'][^>]*content=["'][^"']*width=device-width/i.test(content) ||
                          /<meta\s+[^>]*content=["'][^"']*width=device-width[^"']*name=["']viewport["']/i.test(content);
      if (hasViewport) {
        results.push('[PASS] Responsive viewport meta tag configured for mobile and multi-device viewports.');
      } else {
        results.push('[WARN] Missing responsive viewport meta tag (<meta name="viewport" content="width=device-width, initial-scale=1.0">).');
      }

      // 3. Local asset resolution check
      const htmlDir = path.dirname(fullPath);
      const assetMatches = Array.from(content.matchAll(/<(?:link|script|img|source)\s+[^>]*(?:href|src)=["']([^"']+)["']/gi));
      const missingAssets = [];
      for (const m of assetMatches) {
        const ref = m[1].trim();
        // Skip remote URLs, hash anchors, data URIs, and protocol-relative links
        if (/^(?:https?:|\/\/|data:|#|mailto:|tel:)/i.test(ref)) continue;
        const assetPath = path.resolve(htmlDir, ref);
        if (!fs.existsSync(assetPath)) {
          missingAssets.push(ref);
        }
      }

      if (missingAssets.length === 0) {
        results.push('[PASS] All local asset references (styles, scripts, images) resolve cleanly.');
      } else {
        results.push(`[FAIL] Broken local asset references found: ${missingAssets.join(', ')}`);
        allPassed = false;
      }

      // 4. Internal anchor target check (fragment identifiers)
      const anchorMatches = Array.from(content.matchAll(/<a\s+[^>]*href=["']#([^"']+)["']/gi));
      const brokenAnchors = [];
      for (const am of anchorMatches) {
        const frag = am[1].trim();
        if (!frag) continue;
        const targetRegex = new RegExp(`(?:id|name)=["']${frag}["']`, 'i');
        if (!targetRegex.test(content)) {
          brokenAnchors.push(`#${frag}`);
        }
      }
      if (brokenAnchors.length === 0) {
        results.push('[PASS] All internal anchor fragment links (#id) resolve to valid element IDs.');
      } else {
        results.push(`[FAIL] Unmatched internal anchor fragment targets (Target id="${brokenAnchors[0].slice(1)}" does not exist): ${brokenAnchors.join(', ')}`);
        allPassed = false;
      }

      // 5. Basic accessibility & semantic structure check
      const hasLang = /<html\s+[^>]*lang=["'][^"']+["']/i.test(content);
      if (hasLang) {
        results.push('[PASS] HTML document specifies language attribute on <html>.');
      } else {
        results.push('[WARN] Missing lang attribute on <html> element.');
      }

      const h1Matches = Array.from(content.matchAll(/<h1(?:\s+[^>]*)?>([\s\S]*?)<\/h1>/gi));
      if (h1Matches.length === 1) {
        results.push('[PASS] Single semantic <h1> heading detected.');
      } else if (h1Matches.length > 1) {
        results.push(`[WARN] Multiple (${h1Matches.length}) <h1> headings detected in document.`);
      }

      // 6. Inline script syntax check
      const inlineScripts = Array.from(content.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi));
      const vm = require('vm');
      let inlineIdx = 0;
      for (const sm of inlineScripts) {
        const scriptCode = sm[1]?.trim();
        if (scriptCode) {
          inlineIdx++;
          try {
            new vm.Script(scriptCode, { filename: `inline-script-${inlineIdx}.js` });
            results.push(`[PASS] Inline <script> #${inlineIdx} syntax valid.`);
          } catch (err) {
            results.push(`[FAIL] Syntax error in inline script #${inlineIdx}: ${err.message}`);
            allPassed = false;
          }
        }
      }

      // 7. JavaScript syntax check for external local script files
      const jsFiles = targetFiles.filter(f => f.endsWith('.js'));
      for (const jsFile of jsFiles) {
        const jsFullPath = path.join(root, jsFile);
        if (fs.existsSync(jsFullPath)) {
          const res = await runProcess(
            process.execPath, // node
            ['--check', jsFullPath],
            root,
            { timeoutMs: 5000 }
          );
          if (res.code === 0) {
            results.push(`[PASS] JavaScript syntax check passed: ${jsFile}`);
          } else {
            results.push(`[FAIL] JavaScript syntax error in ${jsFile}:\n${res.stderr || res.stdout}`);
            allPassed = false;
          }
        }
      }
    }
  }

  const outputStr = results.join('\n');
  const valRec = createValidationRecord({
    status: allPassed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
    exitCode: allPassed ? 0 : 1,
    output: outputStr,
    command: 'html-document-verification',
    toolchain: 'browser_runtime',
    projectProfile: 'web-static-html',
    durationMs: 50
  });

  return {
    status: allPassed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
    passed: allPassed,
    classification: allPassed ? 'PASSED' : 'FAILED',
    resultClassification: allPassed ? 'PASSED' : 'FAILED',
    totalChecks: (Array.isArray(targetFiles) && targetFiles.length > 0) ? results.length : 4,
    checks: results,
    command: 'html-document-verification',
    exitCode: allPassed ? 0 : 1,
    durationMs: 50,
    output: outputStr,
    strategy: 'html_document_validation',
    validationRecord: valRec
  };
}

/**
  * High-level validation runner accepting a task object or workspace root.
  */
async function runValidation(taskOrWorkspace, explicitCmd = null, options = {}) {
  let workspaceRoot;
  let contract = null;
  let testCmd = explicitCmd;
  let opts = options;

  if (typeof taskOrWorkspace === 'object' && taskOrWorkspace !== null) {
    workspaceRoot = taskOrWorkspace.workspace || taskOrWorkspace.workspaceRoot || process.cwd();
    contract = taskOrWorkspace.contract || taskOrWorkspace;
    testCmd = explicitCmd || taskOrWorkspace.testCmd || taskOrWorkspace.testCommand;
    opts = { ...options, userIntent: taskOrWorkspace.userIntent };
  } else {
    workspaceRoot = taskOrWorkspace;
  }

  const result = await executeTestStrategy(workspaceRoot, contract, testCmd, opts);
  if (result.status === TEST_STATUSES.TEST_ENVIRONMENT_ERROR) {
    result.error = 'TEST_ENVIRONMENT_ERROR';
  }
  return result;
}

module.exports = {
  TEST_STATUSES,
  executeTestStrategy,
  runValidation,
  executeHtmlValidation,
  isDefaultNpmTestScript,
  findPythonTests,
  createValidationRecord,
  VALIDATION_STATUSES
};
