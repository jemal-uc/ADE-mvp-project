/**
 * Project Profile Registry (Phase 10.6)
 * Defines 15 specialized project profiles across Web, Desktop, Mobile, Backend, and CLI platforms.
 */

const PROJECT_PROFILES = Object.freeze({
  'web-static-html': {
    id: 'web-static-html',
    name: 'Static Web Application (HTML/CSS/JS)',
    platform: 'web',
    primaryLanguage: 'html/javascript',
    buildSystem: 'none',
    requiredToolchains: ['browser_runtime'],
    defaultTargetFiles: ['index.html'],
    packagingFormat: 'html_directory',
    description: 'Browser-native standalone HTML/CSS/JavaScript with zero build step.'
  },
  'web-spa-react': {
    id: 'web-spa-react',
    name: 'React Single Page Application',
    platform: 'web',
    primaryLanguage: 'typescript',
    buildSystem: 'vite',
    requiredToolchains: ['node', 'npm'],
    defaultTargetFiles: ['src/App.tsx'],
    packagingFormat: 'web_bundle',
    description: 'React SPA built with Vite or Create React App.'
  },
  'web-spa-vue': {
    id: 'web-spa-vue',
    name: 'Vue.js Single Page Application',
    platform: 'web',
    primaryLanguage: 'typescript',
    buildSystem: 'vite',
    requiredToolchains: ['node', 'npm'],
    defaultTargetFiles: ['src/App.vue'],
    packagingFormat: 'web_bundle',
    description: 'Vue 3 SPA built with Vite.'
  },
  'web-fullstack-nextjs': {
    id: 'web-fullstack-nextjs',
    name: 'Next.js Fullstack Web Application',
    platform: 'web',
    primaryLanguage: 'typescript',
    buildSystem: 'next',
    requiredToolchains: ['node', 'npm'],
    defaultTargetFiles: ['pages/index.tsx', 'app/page.tsx'],
    packagingFormat: 'next_standalone',
    description: 'Next.js SSR/SSG fullstack application.'
  },
  'desktop-tauri': {
    id: 'desktop-tauri',
    name: 'Tauri Desktop Application (Rust + Web)',
    platform: 'desktop',
    primaryLanguage: 'rust',
    buildSystem: 'cargo',
    requiredToolchains: ['rustc', 'cargo', 'node', 'npm'],
    defaultTargetFiles: ['src-tauri/src/main.rs'],
    packagingFormat: 'msi_or_exe',
    description: 'Lightweight desktop app using Rust core and webview frontend.'
  },
  'desktop-electron': {
    id: 'desktop-electron',
    name: 'Electron Desktop Application',
    platform: 'desktop',
    primaryLanguage: 'javascript',
    buildSystem: 'npm',
    requiredToolchains: ['node', 'npm'],
    defaultTargetFiles: ['main.js', 'package.json'],
    packagingFormat: 'electron_exe',
    description: 'Cross-platform desktop application powered by Chromium and Node.js.'
  },
  'mobile-android-kotlin': {
    id: 'mobile-android-kotlin',
    name: 'Android Mobile Application (Kotlin/Gradle)',
    platform: 'mobile',
    primaryLanguage: 'kotlin',
    buildSystem: 'gradle',
    requiredToolchains: ['java', 'android_sdk', 'gradle'],
    defaultTargetFiles: ['app/src/main/java/com/example/MainActivity.kt'],
    packagingFormat: 'apk_or_aab',
    description: 'Native Android application built with Gradle and Android SDK.'
  },
  'mobile-flutter': {
    id: 'mobile-flutter',
    name: 'Flutter Cross-Platform Application',
    platform: 'mobile',
    primaryLanguage: 'dart',
    buildSystem: 'flutter',
    requiredToolchains: ['flutter', 'dart'],
    defaultTargetFiles: ['lib/main.dart'],
    packagingFormat: 'flutter_bundle',
    description: 'Cross-platform mobile and desktop application powered by Flutter.'
  },
  'python-cli': {
    id: 'python-cli',
    name: 'Python CLI / Script Application',
    platform: 'cli',
    primaryLanguage: 'python',
    buildSystem: 'pyproject',
    requiredToolchains: ['python'],
    defaultTargetFiles: ['main.py', 'cli.py'],
    packagingFormat: 'wheel_or_script',
    description: 'Command line utility or script implemented in Python.'
  },
  'python-fastapi': {
    id: 'python-fastapi',
    name: 'FastAPI Backend Service',
    platform: 'backend',
    primaryLanguage: 'python',
    buildSystem: 'pip',
    requiredToolchains: ['python', 'uvicorn'],
    defaultTargetFiles: ['main.py', 'app/main.py'],
    packagingFormat: 'asgi_service',
    description: 'High-performance asynchronous API backend using FastAPI.'
  },
  'node-backend-fastify': {
    id: 'node-backend-fastify',
    name: 'Node.js Backend Service (Fastify/Express)',
    platform: 'backend',
    primaryLanguage: 'javascript',
    buildSystem: 'npm',
    requiredToolchains: ['node', 'npm'],
    defaultTargetFiles: ['server.js', 'src/server.js'],
    packagingFormat: 'node_service',
    description: 'REST API or microservice powered by Fastify or Express.'
  },
  'rust-cli': {
    id: 'rust-cli',
    name: 'Rust CLI / Systems Application',
    platform: 'cli',
    primaryLanguage: 'rust',
    buildSystem: 'cargo',
    requiredToolchains: ['rustc', 'cargo'],
    defaultTargetFiles: ['src/main.rs', 'Cargo.toml'],
    packagingFormat: 'native_binary',
    description: 'Compiled high-performance native binary built with Cargo.'
  },
  'go-microservice': {
    id: 'go-microservice',
    name: 'Go Microservice / Web Application',
    platform: 'backend',
    primaryLanguage: 'go',
    buildSystem: 'go',
    requiredToolchains: ['go'],
    defaultTargetFiles: ['main.go', 'go.mod'],
    packagingFormat: 'native_binary',
    description: 'Compiled microservice or network daemon written in Go.'
  },
  'dotnet-core-api': {
    id: 'dotnet-core-api',
    name: '.NET Core Web API / Service',
    platform: 'backend',
    primaryLanguage: 'csharp',
    buildSystem: 'dotnet',
    requiredToolchains: ['dotnet'],
    defaultTargetFiles: ['Program.cs'],
    packagingFormat: 'dotnet_assembly',
    description: 'REST API service built on ASP.NET Core and .NET SDK.'
  },
  'fullstack-fastapi-react': {
    id: 'fullstack-fastapi-react',
    name: 'Full-Stack FastAPI + React Application',
    platform: 'fullstack',
    primaryLanguage: 'python/typescript',
    buildSystem: 'vite+uvicorn',
    requiredToolchains: ['python', 'node', 'npm', 'browser_runtime'],
    defaultTargetFiles: ['backend/app/main.py', 'frontend/src/App.tsx'],
    packagingFormat: 'fullstack_service',
    description: 'Full-stack application with Python FastAPI backend, SQLite database, and React + TypeScript frontend.'
  },
  'generic-polyglot': {
    id: 'generic-polyglot',
    name: 'Generic Polyglot Workspace',
    platform: 'polyglot',
    primaryLanguage: 'unknown',
    buildSystem: 'custom',
    requiredToolchains: [],
    defaultTargetFiles: [],
    packagingFormat: 'source_archive',
    description: 'General-purpose codebase requiring runtime capability detection.'
  }
});

function getProfile(profileId) {
  return PROJECT_PROFILES[profileId] || PROJECT_PROFILES['generic-polyglot'];
}

function listProfiles() {
  return Object.values(PROJECT_PROFILES);
}

module.exports = {
  PROJECT_PROFILES,
  getProfile,
  listProfiles
};
