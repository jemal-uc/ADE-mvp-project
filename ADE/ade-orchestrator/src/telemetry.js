/**
 * Telemetry and Git Telemetry Engine
 * Safely captures local Git diffs, status, and telemetry without any network sync or push.
 */

const { execSync } = require('child_process');
const { validateGitSafety, redactSecrets } = require('./security');

/**
 * Captures the current Git diff in the target workspace.
 * @param {string} workspacePath
 * @returns {{hasDiff: boolean, gitDiff: string, porcelainStatus: string}}
 */
function captureGitTelemetry(workspacePath) {
  validateGitSafety(['diff', 'status']);

  let gitDiff = '';
  let porcelainStatus = '';

  try {
    gitDiff = execSync('git diff', {
      cwd: workspacePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
  } catch (err) {
    gitDiff = `DIFF_ERROR: ${err.message}`;
  }

  try {
    porcelainStatus = execSync('git status --porcelain', {
      cwd: workspacePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
  } catch (err) {
    porcelainStatus = `STATUS_ERROR: ${err.message}`;
  }

  const sanitizedDiff = redactSecrets(gitDiff);
  const sanitizedStatus = redactSecrets(porcelainStatus);

  return {
    hasDiff: sanitizedDiff.length > 0 && !sanitizedDiff.startsWith('DIFF_ERROR'),
    gitDiff: sanitizedDiff,
    porcelainStatus: sanitizedStatus
  };
}

module.exports = {
  captureGitTelemetry
};
