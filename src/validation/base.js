/**
 * Base Validation Adapter (Phase 10.7)
 * Defines the contract interface for platform-specific and framework-specific validators.
 */

const { createValidationRecord, VALIDATION_STATUSES, FAILURE_CATEGORIES } = require('../evidence-manifest');
const { verifyToolchainPrerequisites } = require('../project-intelligence/environment');

class BaseValidationAdapter {
  constructor(name = 'BaseValidator', supportedProfiles = []) {
    this.name = name;
    this.supportedProfiles = new Set(supportedProfiles);
  }

  /**
   * Determines whether this adapter can validate the given profile and platform.
   */
  canHandle(profileId, platform = null) {
    if (this.supportedProfiles.has('*')) return true;
    return this.supportedProfiles.has(profileId);
  }

  /**
   * Returns list of required toolchain keys.
   */
  getPrerequisites() {
    return [];
  }

  /**
   * Checks whether host environment has the prerequisites installed.
   */
  checkPrerequisites() {
    return verifyToolchainPrerequisites(this.getPrerequisites());
  }

  /**
   * Executes validation on the workspace.
   *
   * @param {string} workspaceRoot
   * @param {object} contract
   * @param {object} [options]
   * @returns {Promise<object>} Standardized ValidationRecord
   */
  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: `Required toolchains missing on host: ${prereqs.missing.join(', ')}`,
        command: 'N/A',
        toolchain: prereqs.missing.join(','),
        projectProfile: contract?.projectProfile || 'generic-unknown',
        evidenceSource: this.name,
        explanation: `Toolchain prerequisite check failed for ${this.name}. Missing: ${prereqs.missing.join(', ')}.`,
        suggestedRemediation: `Install ${prereqs.missing.join(', ')} on the host system to enable automated validation.`
      });
    }

    return createValidationRecord({
      status: VALIDATION_STATUSES.SKIPPED_WITH_REASON,
      output: `Base validation executed for ${this.name}`,
      evidenceSource: this.name
    });
  }
}

module.exports = {
  BaseValidationAdapter
};
