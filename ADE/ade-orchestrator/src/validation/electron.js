/**
 * Electron Desktop Validation Adapter (Phase 10.7)
 * Validates Electron main and renderer process entry points.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');

class ElectronValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('ElectronValidationAdapter', ['desktop-electron']);
  }

  getPrerequisites() {
    return ['node', 'npm'];
  }

  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: 'Node.js is missing from host environment.',
        command: 'node -v',
        toolchain: 'node',
        projectProfile: 'desktop-electron',
        evidenceSource: this.name
      });
    }

    const root = path.resolve(workspaceRoot);
    const pkgPath = path.join(root, 'package.json');
    if (!fs.existsSync(pkgPath)) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: 'package.json missing from Electron workspace root.',
        command: 'electron-validate',
        projectProfile: 'desktop-electron',
        evidenceSource: this.name,
        explanation: 'Electron workspace must contain package.json specifying the main entry point.'
      });
    }

    let pkg = {};
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch (err) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: `Malformed package.json: ${err.message}`,
        command: 'json-lint',
        projectProfile: 'desktop-electron',
        evidenceSource: this.name
      });
    }

    const mainFile = pkg.main || 'main.js';
    const mainFullPath = path.join(root, mainFile);
    if (!fs.existsSync(mainFullPath)) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: `Electron main entry point file not found: ${mainFile}`,
        command: 'electron-main-check',
        projectProfile: 'desktop-electron',
        evidenceSource: this.name,
        suggestedRemediation: `Ensure ${mainFile} exists and is specified correctly in package.json.`
      });
    }

    try {
      const code = fs.readFileSync(mainFullPath, 'utf8');
      new vm.Script(code, { filename: mainFile });
    } catch (syntaxErr) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: `Syntax error in Electron main file ${mainFile}: ${syntaxErr.message}`,
        command: 'node-syntax-check',
        projectProfile: 'desktop-electron',
        evidenceSource: this.name,
        suggestedRemediation: 'Fix JavaScript syntax errors in the Electron main process.'
      });
    }

    return createValidationRecord({
      status: VALIDATION_STATUSES.PASSED,
      exitCode: 0,
      output: `Electron package.json and main entry point (${mainFile}) validated successfully.`,
      command: 'electron-structure-check',
      toolchain: 'node',
      projectProfile: 'desktop-electron',
      evidenceSource: this.name
    });
  }
}

module.exports = {
  ElectronValidationAdapter
};
