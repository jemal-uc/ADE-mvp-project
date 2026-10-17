/**
 * Project Intelligence Subsystem Entry Point (Phase 10.6)
 */

const { detectProjectIntelligence, scanWorkspaceInventory } = require('./detector');
const { PROJECT_PROFILES, getProfile, listProfiles } = require('./profiles');
const {
  TOOLCHAIN_STATUSES,
  detectHostCapabilities,
  findBrowserExecutable,
  verifyToolchainPrerequisites
} = require('./environment');

module.exports = {
  detectProjectIntelligence,
  scanWorkspaceInventory,
  PROJECT_PROFILES,
  getProfile,
  listProfiles,
  TOOLCHAIN_STATUSES,
  detectHostCapabilities,
  findBrowserExecutable,
  verifyToolchainPrerequisites
};
