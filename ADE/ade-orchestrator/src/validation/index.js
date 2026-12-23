/**
 * Validation Subsystem & Router (Phase 10.7)
 * Routes validation requests to the appropriate platform/profile adapter.
 */

const { WebValidationAdapter } = require('./web');
const { PythonValidationAdapter } = require('./python');
const { TauriValidationAdapter } = require('./tauri');
const { ElectronValidationAdapter } = require('./electron');
const { AndroidValidationAdapter } = require('./android');
const { FlutterValidationAdapter } = require('./flutter');
const { BackendCliValidationAdapter } = require('./backend-cli');
const { FullStackValidationAdapter } = require('./fullstack');
const { ArtifactManifest } = require('./artifacts');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');

class ValidationRouter {
  constructor() {
    this.adapters = [
      new FullStackValidationAdapter(),
      new WebValidationAdapter(),
      new PythonValidationAdapter(),
      new TauriValidationAdapter(),
      new ElectronValidationAdapter(),
      new AndroidValidationAdapter(),
      new FlutterValidationAdapter(),
      new BackendCliValidationAdapter()
    ];
  }

  /**
   * Finds the best validation adapter for a given profile and platform.
   */
  getAdapter(profileId, platform = null) {
    for (const adapter of this.adapters) {
      if (adapter.canHandle(profileId, platform)) {
        return adapter;
      }
    }
    return null;
  }

  /**
   * Executes validation using the matched adapter.
   */
  async validate(workspaceRoot, contract, options = {}) {
    const profileId = contract?.projectProfile || options.profileId || 'generic-polyglot';
    const platform = contract?.platform || options.platform || null;
    const adapter = this.getAdapter(profileId, platform);

    if (!adapter) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.VALIDATION_NOT_APPLICABLE,
        exitCode: 0,
        output: `No specialized validation adapter registered for profile: ${profileId}`,
        command: 'none',
        toolchain: 'generic',
        projectProfile: profileId,
        evidenceSource: 'ValidationRouter',
        explanation: 'Generic workspace without specialized automated validator.'
      });
    }

    return adapter.validate(workspaceRoot, contract, options);
  }
}

const defaultValidationRouter = new ValidationRouter();

module.exports = {
  ValidationRouter,
  defaultValidationRouter,
  ArtifactManifest
};
