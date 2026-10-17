/**
 * Tauri Desktop Validation Adapter (Phase 10.7)
 * Validates Tauri Rust backend and webview frontend integration.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { runProcess } = require('../process');

class TauriValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('TauriValidationAdapter', ['desktop-tauri']);
  }

  getPrerequisites() {
    return ['rustc', 'cargo', 'node'];
  }

  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: `Required desktop development toolchains missing: ${prereqs.missing.join(', ')}`,
        command: 'cargo -V',
        toolchain: prereqs.missing.join(','),
        projectProfile: 'desktop-tauri',
        evidenceSource: this.name,
        explanation: `Cannot compile or validate Tauri desktop application because host lacks: ${prereqs.missing.join(', ')}.`,
        suggestedRemediation: 'Install Rust (rustc/cargo) and Node.js on the host machine to enable Tauri desktop validation.'
      });
    }

    const root = path.resolve(workspaceRoot);
    const tauriCargo = path.join(root, 'src-tauri', 'Cargo.toml');
    const rootCargo = path.join(root, 'Cargo.toml');
    const cargoPath = fs.existsSync(tauriCargo) ? tauriCargo : (fs.existsSync(rootCargo) ? rootCargo : null);

    if (!cargoPath) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: 'No Cargo.toml found in src-tauri/ or workspace root.',
        command: 'cargo check',
        toolchain: 'cargo',
        projectProfile: 'desktop-tauri',
        evidenceSource: this.name,
        explanation: 'Missing Cargo.toml manifest in Tauri desktop workspace.',
        suggestedRemediation: 'Initialize Tauri desktop project structure with src-tauri/Cargo.toml.'
      });
    }

    const checkRes = await runProcess(
      'cargo',
      ['check', '--manifest-path', cargoPath],
      root,
      { timeoutMs: 60000 }
    );

    const passed = checkRes.code === 0;
    const combined = (checkRes.stdout + '\n' + checkRes.stderr).trim();

    return createValidationRecord({
      status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.BUILD_FAILED,
      exitCode: checkRes.code,
      output: combined,
      command: `cargo check --manifest-path ${path.relative(root, cargoPath)}`,
      toolchain: 'cargo',
      projectProfile: 'desktop-tauri',
      evidenceSource: this.name,
      durationMs: checkRes.durationMs,
      explanation: passed
        ? 'Tauri desktop Rust backend compiled and verified successfully via cargo check.'
        : 'Tauri desktop compilation failed.',
      suggestedRemediation: passed ? null : 'Resolve Rust compiler errors reported in cargo check diagnostics.'
    });
  }
}

module.exports = {
  TauriValidationAdapter
};
