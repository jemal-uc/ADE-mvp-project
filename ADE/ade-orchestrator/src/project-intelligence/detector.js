/**
 * Project Intelligence & Workspace Profile Detector (Phase 10.6)
 * Analyzes workspace structures, build manifests, languages, and dependencies
 * to automatically determine the optimal project profile and validation strategy.
 */

const fs = require('fs');
const path = require('path');
const { getProfile } = require('./profiles');
const { detectHostCapabilities, verifyToolchainPrerequisites } = require('./environment');

/**
 * Safely reads and parses a JSON file from workspace.
 */
function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Safely reads text file from workspace.
 */
function readTextSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Scans top-level and first-level workspace files.
 */
function scanWorkspaceInventory(workspaceRoot) {
  const root = path.resolve(workspaceRoot);
  const files = [];
  const directories = [];

  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'target' || ent.name === 'build') {
        continue;
      }
      if (ent.isDirectory()) {
        directories.push(ent.name);
        try {
          const subEntries = fs.readdirSync(path.join(root, ent.name), { withFileTypes: true });
          for (const sub of subEntries) {
            if (!sub.name.startsWith('.')) {
              files.push(`${ent.name}/${sub.name}`);
            }
          }
        } catch {}
      } else {
        files.push(ent.name);
      }
    }
  } catch {}

  return { root, files, directories };
}

/**
 * Analyzes a workspace to identify its profile, build system, and validation plan.
 *
 * @param {string} workspaceRoot Absolute or relative path to project workspace
 * @param {object} [options]
 * @param {object} [options.intent] UserIntentSpecification
 * @param {string} [options.projectRoot] Designated project directory
 * @returns {object} Comprehensive Project Intelligence Report
 */
function detectProjectIntelligence(workspaceRoot, options = {}) {
  const targetRoot = (options.projectRoot && fs.existsSync(options.projectRoot))
    ? path.resolve(options.projectRoot)
    : path.resolve(workspaceRoot);
  const intent = (options && options.intent) ? options.intent : (options && (options.deliverableType || options.intentId) ? options : null);

  const { root, files, directories } = scanWorkspaceInventory(targetRoot);

  const pkgJsonPath = path.join(root, 'package.json');
  const pkg = readJsonSafe(pkgJsonPath);

  const cargoTomlPath = path.join(root, 'Cargo.toml');
  const hasCargo = fs.existsSync(cargoTomlPath);

  const hasPubspec = fs.existsSync(path.join(root, 'pubspec.yaml'));
  const hasGoMod = fs.existsSync(path.join(root, 'go.mod'));

  const pyFiles = files.filter(f => f.endsWith('.py'));
  const hasPyProject = fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'requirements.txt')) || pyFiles.length > 0;

  const hasAndroid = files.some(f => f.includes('AndroidManifest.xml') || f.endsWith('build.gradle') || f.endsWith('build.gradle.kts'));
  const hasDotnet = files.some(f => f.endsWith('.csproj') || f.endsWith('.sln'));

  // Derive planned profile from user intent if provided
  let plannedProfileId = null;
  let plannedFramework = 'none';
  if (intent) {
    const frameworks = (intent.frameworks || []).map(f => f.toLowerCase());
    const languages = (intent.languages || []).map(l => l.toLowerCase());
    if (frameworks.includes('fastapi') && (frameworks.includes('react') || frameworks.includes('frontend') || frameworks.includes('typescript') || frameworks.includes('vite'))) {
      plannedProfileId = 'fullstack-fastapi-react';
      plannedFramework = 'fastapi+react';
    } else if (frameworks.includes('fastapi')) {
      plannedProfileId = 'python-fastapi';
      plannedFramework = 'fastapi';
    } else if (frameworks.includes('flutter')) {
      plannedProfileId = 'mobile-flutter';
      plannedFramework = 'flutter';
    } else if (frameworks.includes('tauri')) {
      plannedProfileId = 'desktop-tauri';
      plannedFramework = 'tauri';
    } else if (frameworks.includes('electron')) {
      plannedProfileId = 'desktop-electron';
      plannedFramework = 'electron';
    } else if (frameworks.includes('next') || frameworks.includes('nextjs')) {
      plannedProfileId = 'web-fullstack-nextjs';
      plannedFramework = 'nextjs';
    } else if (frameworks.includes('react')) {
      plannedProfileId = 'web-spa-react';
      plannedFramework = 'react';
    } else if (frameworks.includes('vue')) {
      plannedProfileId = 'web-spa-vue';
      plannedFramework = 'vue';
    } else if (frameworks.includes('fastify')) {
      plannedProfileId = 'node-backend-fastify';
      plannedFramework = 'fastify';
    } else if (languages.includes('rust')) {
      plannedProfileId = 'rust-cli';
      plannedFramework = 'cargo';
    } else if (languages.includes('go')) {
      plannedProfileId = 'go-microservice';
      plannedFramework = 'go-standard';
    } else if (languages.includes('csharp') || languages.includes('dotnet')) {
      plannedProfileId = 'dotnet-core-api';
      plannedFramework = 'aspnetcore';
    } else if (languages.includes('python')) {
      plannedProfileId = 'python-cli';
      plannedFramework = 'python-standard';
    } else if (
      intent.deliverableType === 'STATIC_WEBSITE' ||
      languages.includes('html') ||
      (intent.requiredStack || []).includes('html')
    ) {
      plannedProfileId = 'web-static-html';
      plannedFramework = 'vanilla-html';
    }
  }

  // Monorepo detection
  let isMonorepo = false;
  let monorepoType = null;
  if (fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) {
    isMonorepo = true;
    monorepoType = 'pnpm';
  } else if (fs.existsSync(path.join(root, 'lerna.json'))) {
    isMonorepo = true;
    monorepoType = 'lerna';
  } else if (pkg && pkg.workspaces) {
    isMonorepo = true;
    monorepoType = 'npm/yarn-workspaces';
  } else if (hasCargo && readTextSafe(cargoTomlPath)?.includes('[workspace]')) {
    isMonorepo = true;
    monorepoType = 'cargo-workspace';
  }

  // Profile Determination Heuristics
  let profileId = plannedProfileId || 'generic-polyglot';
  let framework = plannedFramework;

  const hasBackendDir = directories.includes('backend') || files.some(f => f.startsWith('backend/'));
  const hasFrontendDir = directories.includes('frontend') || files.some(f => f.startsWith('frontend/'));
  const hasReactInSub = files.some(f => f.includes('package.json') && readJsonSafe(path.join(root, f))?.dependencies?.react);

  if (plannedProfileId === 'web-static-html' || (intent && intent.deliverableType === 'STATIC_WEBSITE')) {
    profileId = 'web-static-html';
    framework = 'vanilla-html';
  } else if ((hasBackendDir && hasFrontendDir) || (hasPyProject && (pkg?.dependencies?.react || hasReactInSub)) || (plannedProfileId === 'fullstack-fastapi-react')) {
    profileId = 'fullstack-fastapi-react';
    framework = 'fastapi+react';
  } else if (hasPubspec) {
    profileId = 'mobile-flutter';
    framework = 'flutter';
  } else if (hasAndroid) {
    profileId = 'mobile-android-kotlin';
    framework = 'android-sdk';
  } else if (directories.includes('src-tauri') || (hasCargo && readTextSafe(cargoTomlPath)?.includes('tauri'))) {
    profileId = 'desktop-tauri';
    framework = 'tauri';
  } else if (pkg && (pkg.dependencies?.electron || pkg.devDependencies?.electron)) {
    profileId = 'desktop-electron';
    framework = 'electron';
  } else if (pkg && (pkg.dependencies?.next || pkg.devDependencies?.next)) {
    profileId = 'web-fullstack-nextjs';
    framework = 'nextjs';
  } else if (pkg && (pkg.dependencies?.react || pkg.devDependencies?.react)) {
    profileId = 'web-spa-react';
    framework = 'react';
  } else if (pkg && (pkg.dependencies?.vue || pkg.devDependencies?.vue)) {
    profileId = 'web-spa-vue';
    framework = 'vue';
  } else if (pkg && (pkg.dependencies?.fastify || pkg.dependencies?.express || files.includes('server.js'))) {
    profileId = 'node-backend-fastify';
    framework = pkg.dependencies?.fastify ? 'fastify' : 'express';
  } else if (files.includes('index.html') && !pkg) {
    if (plannedProfileId && plannedProfileId !== 'web-static-html' && plannedProfileId !== 'generic-polyglot') {
      profileId = plannedProfileId;
      framework = plannedFramework;
    } else {
      profileId = 'web-static-html';
      framework = 'vanilla-html';
    }
  } else if (hasCargo) {
    profileId = 'rust-cli';
    framework = 'cargo';
  } else if (hasGoMod || files.some(f => f.endsWith('.go'))) {
    profileId = 'go-microservice';
    framework = 'go-standard';
  } else if (hasDotnet) {
    profileId = 'dotnet-core-api';
    framework = 'aspnetcore';
  } else if (hasPyProject) {
    const reqText = readTextSafe(path.join(root, 'requirements.txt')) || '';
    if (reqText.toLowerCase().includes('fastapi') || pyFiles.some(f => readTextSafe(path.join(root, f))?.includes('FastAPI'))) {
      profileId = 'python-fastapi';
      framework = 'fastapi';
    } else {
      profileId = 'python-cli';
      framework = 'python-standard';
    }
  }

  const profile = getProfile(profileId);

  // Host environment capability verification for this profile
  const envPrereqs = verifyToolchainPrerequisites(profile.requiredToolchains);

  // Suggested test commands
  let suggestedTestCommand = null;
  if (pkg?.scripts?.test) {
    suggestedTestCommand = 'npm test';
  } else if (profileId === 'python-cli' || profileId === 'python-fastapi') {
    suggestedTestCommand = 'python -m unittest discover';
  } else if (profileId === 'fullstack-fastapi-react') {
    suggestedTestCommand = 'python -m unittest discover backend/tests';
  } else if (profileId === 'rust-cli' || profileId === 'desktop-tauri') {
    suggestedTestCommand = 'cargo test';
  }

  return {
    workspaceRoot: root,
    profileId,
    projectType: profileId,
    profileName: profile.name,
    platform: profile.platform,
    primaryLanguage: profile.primaryLanguage,
    buildSystem: profile.buildSystem,
    framework,
    isMonorepo,
    monorepoType,
    packagingFormat: profile.packagingFormat,
    requiredToolchains: profile.requiredToolchains,
    toolchainStatus: {
      isCompatible: envPrereqs.satisfied,
      missingToolchains: envPrereqs.missing
    },
    suggestedTestCommand,
    detectedFiles: files.slice(0, 30),
    detectedAt: new Date().toISOString()
  };
}

module.exports = {
  detectProjectIntelligence,
  detectProjectType: detectProjectIntelligence,
  scanWorkspaceInventory
};
