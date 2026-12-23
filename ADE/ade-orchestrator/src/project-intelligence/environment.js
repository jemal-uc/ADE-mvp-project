/**
 * Host Environment Capability Detector (Phase 10.6 / Windows 11 Runtime)
 * Scans available compilers, runtimes, package managers, and browser engines on the host machine.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const TOOLCHAIN_STATUSES = Object.freeze({
  READY: 'READY',
  INSTALLED_UNVERIFIED: 'INSTALLED_UNVERIFIED',
  MISSING: 'MISSING',
  PERMISSION_DENIED: 'PERMISSION_DENIED'
});

/**
 * Safely executes a probe command and captures stdout/stderr.
 */
function probeCommand(cmd, args = []) {
  try {
    const fullCmd = [cmd, ...args].join(' ');
    const out = execSync(fullCmd, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
      encoding: 'utf8',
      windowsHide: true
    });
    return { success: true, output: (out || '').trim() };
  } catch (err) {
    const combined = ((err.stdout || '') + '\n' + (err.stderr || '')).trim();
    return { success: false, output: combined, error: err.message };
  }
}

/**
 * Searches for a browser executable on Windows or PATH.
 */
function findBrowserExecutable() {
  const standardEdgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe') : null
  ].filter(Boolean);

  for (const p of standardEdgePaths) {
    if (fs.existsSync(p)) {
      return { path: p, browserType: 'msedge' };
    }
  }

  // Fallback probe PATH for chrome or msedge
  const probe = probeCommand('where', ['msedge']);
  if (probe.success && probe.output) {
    const first = probe.output.split(/\r?\n/)[0].trim();
    if (fs.existsSync(first)) return { path: first, browserType: 'msedge' };
  }

  const probeChrome = probeCommand('where', ['chrome']);
  if (probeChrome.success && probeChrome.output) {
    const first = probeChrome.output.split(/\r?\n/)[0].trim();
    if (fs.existsSync(first)) return { path: first, browserType: 'chrome' };
  }

  return null;
}

let cachedCapabilities = null;

/**
 * Discovers and inventories all host toolchains and runtimes.
 *
 * @param {boolean} [forceRefresh=false]
 * @returns {object} Comprehensive environment capability matrix
 */
function detectHostCapabilities(forceRefresh = false) {
  if (cachedCapabilities && !forceRefresh) {
    return cachedCapabilities;
  }

  const detectedAt = new Date().toISOString();
  const toolchains = {};

  // 1. Node.js
  toolchains.node = {
    name: 'Node.js',
    status: TOOLCHAIN_STATUSES.READY,
    version: process.version,
    path: process.execPath,
    capabilities: ['javascript', 'typescript_via_tsnode', 'npm_scripts', 'local_http_server']
  };

  // 2. npm
  const npmProbe = probeCommand('npm', ['-v']);
  toolchains.npm = {
    name: 'npm',
    status: npmProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: npmProbe.success ? npmProbe.output.split(/\r?\n/)[0] : null,
    capabilities: ['package_install', 'npm_test', 'build_scripts']
  };

  // 3. Python
  const pyProbe = probeCommand('python', ['-V']);
  const pySuccess = pyProbe.success && (pyProbe.output.toLowerCase().includes('python'));
  toolchains.python = {
    name: 'Python',
    status: pySuccess ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: pySuccess ? pyProbe.output.split(/\r?\n/)[0] : null,
    capabilities: pySuccess ? ['py_compile', 'unittest', 'pytest', 'script_execution'] : []
  };

  // 4. Rust / Cargo
  const rustcProbe = probeCommand('rustc', ['-V']);
  const cargoProbe = probeCommand('cargo', ['-V']);
  toolchains.rust = {
    name: 'Rust (rustc/cargo)',
    status: (rustcProbe.success && cargoProbe.success) ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: rustcProbe.success ? rustcProbe.output.split(/\r?\n/)[0] : null,
    cargoVersion: cargoProbe.success ? cargoProbe.output.split(/\r?\n/)[0] : null,
    capabilities: (rustcProbe.success && cargoProbe.success) ? ['cargo_build', 'cargo_test', 'native_compilation'] : []
  };

  // 5. Browser Runtime (Microsoft Edge / Chromium for headless smoke tests & screenshots)
  const browser = findBrowserExecutable();
  toolchains.browser = {
    name: browser ? `Headless Browser (${browser.browserType})` : 'Headless Browser',
    status: browser ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    path: browser ? browser.path : null,
    browserType: browser ? browser.browserType : null,
    capabilities: browser ? ['headless_rendering', 'page_screenshot', 'dom_smoke_test'] : []
  };

  // 6. Java (JDK)
  const javaProbe = probeCommand('java', ['-version']);
  const javaFound = javaProbe.success || (javaProbe.output && javaProbe.output.toLowerCase().includes('version'));
  toolchains.java = {
    name: 'Java Runtime / JDK',
    status: javaFound ? TOOLCHAIN_STATUSES.INSTALLED_UNVERIFIED : TOOLCHAIN_STATUSES.MISSING,
    version: javaFound ? javaProbe.output.split(/\r?\n/)[0] : null,
    capabilities: javaFound ? ['java_runtime'] : []
  };

  // 7. Git
  const gitProbe = probeCommand('git', ['--version']);
  toolchains.git = {
    name: 'Git',
    status: gitProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: gitProbe.success ? gitProbe.output.split(/\r?\n/)[0] : null,
    capabilities: gitProbe.success ? ['diff', 'worktree', 'hash_object', 'status'] : []
  };

  // 8. Go
  const goProbe = probeCommand('go', ['version']);
  toolchains.go = {
    name: 'Go',
    status: goProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: goProbe.success ? goProbe.output.split(/\r?\n/)[0] : null,
    capabilities: goProbe.success ? ['go_build', 'go_test'] : []
  };

  // 9. Flutter
  const flutterProbe = probeCommand('flutter', ['--version']);
  toolchains.flutter = {
    name: 'Flutter',
    status: flutterProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: flutterProbe.success ? flutterProbe.output.split(/\r?\n/)[0] : null,
    capabilities: flutterProbe.success ? ['flutter_analyze', 'flutter_test'] : []
  };

  // 10. .NET SDK
  const dotnetProbe = probeCommand('dotnet', ['--version']);
  toolchains.dotnet = {
    name: '.NET SDK',
    status: dotnetProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: dotnetProbe.success ? dotnetProbe.output.split(/\r?\n/)[0] : null,
    capabilities: dotnetProbe.success ? ['dotnet_build', 'dotnet_test'] : []
  };

  // 11. Android SDK / ADB
  const adbProbe = probeCommand('adb', ['version']);
  toolchains.android_sdk = {
    name: 'Android SDK / ADB',
    status: adbProbe.success ? TOOLCHAIN_STATUSES.READY : TOOLCHAIN_STATUSES.MISSING,
    version: adbProbe.success ? adbProbe.output.split(/\r?\n/)[0] : null,
    capabilities: adbProbe.success ? ['apk_install', 'device_probe'] : []
  };

  cachedCapabilities = {
    os: process.platform,
    arch: process.arch,
    detectedAt,
    toolchains,
    summary: {
      readyCount: Object.values(toolchains).filter(t => t.status === TOOLCHAIN_STATUSES.READY).length,
      missingCount: Object.values(toolchains).filter(t => t.status === TOOLCHAIN_STATUSES.MISSING).length,
      unverifiedCount: Object.values(toolchains).filter(t => t.status === TOOLCHAIN_STATUSES.INSTALLED_UNVERIFIED).length
    }
  };

  return cachedCapabilities;
}

/**
 * Checks whether all required toolchains for a project profile are satisfied.
 *
 * @param {string[]} requiredToolchains
 * @returns {{ satisfied: boolean, missing: string[] }}
 */
function verifyToolchainPrerequisites(requiredToolchains = []) {
  const env = detectHostCapabilities();
  const missing = [];

  for (const req of requiredToolchains) {
    if (req === 'browser_runtime') {
      if (env.toolchains.browser?.status !== TOOLCHAIN_STATUSES.READY) missing.push('browser_runtime');
    } else if (req === 'node') {
      if (env.toolchains.node?.status !== TOOLCHAIN_STATUSES.READY) missing.push('node');
    } else if (req === 'npm') {
      if (env.toolchains.npm?.status !== TOOLCHAIN_STATUSES.READY) missing.push('npm');
    } else if (req === 'python') {
      if (env.toolchains.python?.status !== TOOLCHAIN_STATUSES.READY) missing.push('python');
    } else if (req === 'rustc' || req === 'cargo') {
      if (env.toolchains.rust?.status !== TOOLCHAIN_STATUSES.READY) missing.push('rust/cargo');
    } else if (req === 'java' || req === 'gradle') {
      if (env.toolchains.java?.status !== TOOLCHAIN_STATUSES.READY && env.toolchains.java?.status !== TOOLCHAIN_STATUSES.INSTALLED_UNVERIFIED) missing.push(req);
    } else if (req === 'android_sdk') {
      if (env.toolchains.android_sdk?.status !== TOOLCHAIN_STATUSES.READY) missing.push('android_sdk');
    } else if (req === 'flutter' || req === 'dart') {
      if (env.toolchains.flutter?.status !== TOOLCHAIN_STATUSES.READY) missing.push('flutter');
    } else if (req === 'go') {
      if (env.toolchains.go?.status !== TOOLCHAIN_STATUSES.READY) missing.push('go');
    } else if (req === 'dotnet') {
      if (env.toolchains.dotnet?.status !== TOOLCHAIN_STATUSES.READY) missing.push('dotnet');
    }
  }

  return {
    satisfied: missing.length === 0,
    missing
  };
}

module.exports = {
  TOOLCHAIN_STATUSES,
  detectHostCapabilities,
  findBrowserExecutable,
  verifyToolchainPrerequisites
};
