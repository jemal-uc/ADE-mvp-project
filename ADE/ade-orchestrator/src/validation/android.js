/**
 * Android Mobile Validation Adapter (Phase 10.7)
 * Validates Android Gradle, Kotlin source structure, and manifest definitions.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { runProcess } = require('../process');

class AndroidValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('AndroidValidationAdapter', ['mobile-android-kotlin']);
  }

  getPrerequisites() {
    return ['android_sdk', 'gradle'];
  }

  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: `Android build toolchains missing: ${prereqs.missing.join(', ')}`,
        command: 'gradlew -v',
        toolchain: prereqs.missing.join(','),
        projectProfile: 'mobile-android-kotlin',
        evidenceSource: this.name,
        explanation: `Cannot compile or assemble Android APK deliverable because host environment lacks ${prereqs.missing.join(', ')}.`,
        suggestedRemediation: 'Install Android SDK Build-Tools and configure ANDROID_HOME environment variable on host machine. Synthetic APK fabrication is strictly prohibited.'
      });
    }

    const root = path.resolve(workspaceRoot);
    const gradlewCmd = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
    const gradlewPath = path.join(root, gradlewCmd);

    if (!fs.existsSync(gradlewPath)) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: `Gradle wrapper script not found in workspace: ${gradlewCmd}`,
        command: gradlewCmd,
        toolchain: 'gradle',
        projectProfile: 'mobile-android-kotlin',
        evidenceSource: this.name,
        explanation: 'Android project missing Gradle wrapper executable.',
        suggestedRemediation: 'Ensure gradlew or gradlew.bat is present in repository root.'
      });
    }

    const testRes = await runProcess(gradlewPath, ['test'], root, { timeoutMs: 120000 });
    const passed = testRes.code === 0;

    return createValidationRecord({
      status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.BUILD_FAILED,
      exitCode: testRes.code,
      output: (testRes.stdout + '\n' + testRes.stderr).trim(),
      command: `${gradlewCmd} test`,
      toolchain: 'gradle',
      projectProfile: 'mobile-android-kotlin',
      evidenceSource: this.name,
      durationMs: testRes.durationMs,
      explanation: passed ? 'Android unit tests compiled and executed successfully.' : 'Gradle Android build or test failure.',
      suggestedRemediation: passed ? null : 'Resolve Android build errors or failing unit tests.'
    });
  }
}

module.exports = {
  AndroidValidationAdapter
};
