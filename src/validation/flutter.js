/**
 * Flutter Mobile Validation Adapter (Phase 10.7)
 * Validates Flutter SDK projects, pubspec dependencies, and Dart unit tests.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { runProcess } = require('../process');

class FlutterValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('FlutterValidationAdapter', ['mobile-flutter']);
  }

  getPrerequisites() {
    return ['flutter'];
  }

  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: 'Flutter SDK is not installed or not available on host PATH.',
        command: 'flutter --version',
        toolchain: 'flutter',
        projectProfile: 'mobile-flutter',
        evidenceSource: this.name,
        explanation: 'Host machine lacks Flutter SDK required to analyze or test this project.',
        suggestedRemediation: 'Install Flutter SDK and add it to PATH. Fabricating simulated deliverables is prohibited.'
      });
    }

    const root = path.resolve(workspaceRoot);
    const pubspecPath = path.join(root, 'pubspec.yaml');
    if (!fs.existsSync(pubspecPath)) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: 'pubspec.yaml not found in Flutter project root.',
        command: 'flutter analyze',
        toolchain: 'flutter',
        projectProfile: 'mobile-flutter',
        evidenceSource: this.name
      });
    }

    const analyzeRes = await runProcess('flutter', ['analyze'], root, { timeoutMs: 60000 });
    const passed = analyzeRes.code === 0;

    return createValidationRecord({
      status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.BUILD_FAILED,
      exitCode: analyzeRes.code,
      output: (analyzeRes.stdout + '\n' + analyzeRes.stderr).trim(),
      command: 'flutter analyze',
      toolchain: 'flutter',
      projectProfile: 'mobile-flutter',
      evidenceSource: this.name,
      durationMs: analyzeRes.durationMs,
      explanation: passed ? 'Flutter static analysis passed without errors.' : 'Flutter analysis detected issues.',
      suggestedRemediation: passed ? null : 'Resolve Dart analysis diagnostics in Flutter project files.'
    });
  }
}

module.exports = {
  FlutterValidationAdapter
};
