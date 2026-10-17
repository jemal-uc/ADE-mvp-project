/**
 * Web Platform Validation Adapter (Phase 10.7)
 * Validates Static HTML/CSS/JS, Single Page Apps, and Web Bundles.
 * Features headless browser rendering and visual screenshot capture via Microsoft Edge.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { findBrowserExecutable } = require('../project-intelligence/environment');
const { runProcess } = require('../process');
const { saveArtifact } = require('../artifacts');

class WebValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('WebValidationAdapter', [
      'web-static-html',
      'web-spa-react',
      'web-spa-vue',
      'web-fullstack-nextjs'
    ]);
  }

  getPrerequisites() {
    return ['browser_runtime'];
  }

  /**
   * Validates HTML structure and syntax of linked scripts.
   */
  validateStaticHtml(htmlPath, workspaceRoot) {
    if (!fs.existsSync(htmlPath)) {
      return {
        passed: false,
        error: `Target HTML file not found: ${path.relative(workspaceRoot, htmlPath)}`
      };
    }

    const content = fs.readFileSync(htmlPath, 'utf8');
    const issues = [];

    // Basic structural checks
    if (!content.includes('<!DOCTYPE') && !content.includes('<!doctype') && !content.includes('<html')) {
      issues.push('Missing DOCTYPE or <html> declaration.');
    }

    // Extract inline <script> tags and syntax check them
    const scriptRegex = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
    let match;
    let inlineCount = 0;

    while ((match = scriptRegex.exec(content)) !== null) {
      const scriptCode = match[1];
      if (scriptCode && scriptCode.trim()) {
        inlineCount++;
        try {
          new vm.Script(scriptCode, { filename: `inline-script-${inlineCount}.js` });
        } catch (err) {
          issues.push(`Syntax error in inline script #${inlineCount}: ${err.message}`);
        }
      }
    }

    // Check referenced local script src files
    const srcRegex = /<script\s+[^>]*src=["']([^"']+)["']/gi;
    while ((match = srcRegex.exec(content)) !== null) {
      const src = match[1];
      if (!src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('//')) {
        const scriptPath = path.resolve(path.dirname(htmlPath), src);
        if (!fs.existsSync(scriptPath)) {
          issues.push(`Referenced local script file does not exist: ${src}`);
        } else {
          try {
            const jsCode = fs.readFileSync(scriptPath, 'utf8');
            new vm.Script(jsCode, { filename: src });
          } catch (err) {
            issues.push(`Syntax error in script ${src}: ${err.message}`);
          }
        }
      }
    }

    return {
      passed: issues.length === 0,
      issues,
      hasInlineScripts: inlineCount > 0
    };
  }

  /**
   * Executes headless browser screenshot capture using Microsoft Edge or Chromium.
   */
  async captureHeadlessScreenshot(htmlPath, taskId = null) {
    const browser = findBrowserExecutable();
    if (!browser) return null;

    const outDir = path.dirname(htmlPath);
    const screenshotName = `screenshot-${Date.now()}.png`;
    const screenshotPath = path.join(outDir, screenshotName);
    const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;

    try {
      const args = [
        '--headless',
        '--disable-gpu',
        '--no-sandbox',
        '--hide-scrollbars',
        '--window-size=1280,800',
        `--screenshot=${screenshotPath}`,
        '--virtual-time-budget=2000',
        fileUrl
      ];

      const res = await runProcess(browser.path, args, outDir, { timeoutMs: 15000 });

      if (fs.existsSync(screenshotPath) && fs.statSync(screenshotPath).size > 0) {
        let artifact = null;
        if (taskId) {
          try {
            artifact = saveArtifact({
              taskId,
              artifactType: 'rendered_screenshot',
              name: screenshotName,
              filePath: screenshotPath,
              sizeBytes: fs.statSync(screenshotPath).size,
              mimeType: 'image/png'
            });
          } catch {}
        }
        return {
          screenshotPath,
          sizeBytes: fs.statSync(screenshotPath).size,
          artifact
        };
      }
    } catch {}

    return null;
  }

  async validate(workspaceRoot, contract, options = {}) {
    const root = path.resolve(workspaceRoot);
    const targetFiles = contract?.targetFiles || [];
    const htmlTarget = targetFiles.find(f => f.endsWith('.html'));

    let htmlPath = null;
    let effectiveTargetName = 'index.html';
    if (htmlTarget) {
      htmlPath = path.join(root, htmlTarget);
      effectiveTargetName = htmlTarget;
    } else {
      // Only permit fallback to root index.html if explicitly in allowedModifications or targets
      const candidate = path.join(root, 'index.html');
      const isAuthorized = (contract?.allowedModifications || []).some(m => m === 'index.html' || m.endsWith('/index.html') || m.endsWith('/**')) ||
        (contract?.targetFiles || []).some(t => t === 'index.html' || t.endsWith('/index.html') || t.endsWith('/**'));
      if (isAuthorized && fs.existsSync(candidate)) {
        htmlPath = candidate;
        effectiveTargetName = 'index.html';
      }
    }

    if (!htmlPath || !fs.existsSync(htmlPath)) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.INSUFFICIENT_EVIDENCE,
        exitCode: 1,
        output: `Web validation rejected: No authorized HTML target file found for task ${contract?.taskId || options.taskId}. Refusing to test unrelated workspace files.`,
        command: 'web_target_binding_guard',
        toolchain: 'html_parser',
        projectProfile: contract?.projectProfile || 'web-static-html',
        evidenceSource: this.name,
        explanation: 'Web validation rejected: no authorized HTML file in contract target files.',
        suggestedRemediation: 'Ensure the task contract specifies a valid HTML target file within the project boundary.'
      });
    }

    const staticEval = this.validateStaticHtml(htmlPath, root);
    if (!staticEval.passed) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: staticEval.issues.join('\n'),
        command: 'static-html-linter',
        toolchain: 'html_parser',
        projectProfile: contract?.projectProfile || 'web-static-html',
        evidenceSource: this.name,
        explanation: `Static HTML/JS validation detected issues in ${htmlTarget}: ${staticEval.issues.join('; ')}`,
        suggestedRemediation: 'Fix the syntax or missing file references identified in the validation report.'
      });
    }

    // Attempt visual headless screenshot
    const screenshotResult = await this.captureHeadlessScreenshot(htmlPath, contract?.id || options.taskId);

    const artifacts = [];
    let extraOutput = `Static HTML & JavaScript syntax verified successfully for ${htmlTarget}.`;
    if (screenshotResult) {
      artifacts.push(screenshotResult.artifact?.id || screenshotResult.screenshotPath);
      extraOutput += ` Headless browser visual smoke test passed (Screenshot captured: ${screenshotResult.sizeBytes} bytes).`;
    }

    return createValidationRecord({
      status: VALIDATION_STATUSES.PASSED,
      exitCode: 0,
      output: extraOutput,
      command: screenshotResult ? 'msedge --headless --screenshot' : 'static_html_syntax_check',
      toolchain: screenshotResult ? 'msedge' : 'node_vm',
      projectProfile: contract?.projectProfile || 'web-static-html',
      evidenceSource: this.name,
      capturedArtifacts: artifacts,
      explanation: extraOutput
    });
  }
}

module.exports = {
  WebValidationAdapter
};
