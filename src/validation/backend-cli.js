/**
 * Backend & CLI Validation Adapter (Phase 10.7)
 * Validates Rust CLI, Go microservices, .NET Core APIs, and Node backend services.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { runProcess } = require('../process');

class BackendCliValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('BackendCliValidationAdapter', [
      'rust-cli',
      'go-microservice',
      'dotnet-core-api',
      'node-backend-fastify'
    ]);
  }

  getPrerequisites(profileId) {
    switch (profileId) {
      case 'rust-cli': return ['rustc', 'cargo'];
      case 'go-microservice': return ['go'];
      case 'dotnet-core-api': return ['dotnet'];
      case 'node-backend-fastify': return ['node', 'npm'];
      default: return [];
    }
  }

  async validate(workspaceRoot, contract, options = {}) {
    const root = path.resolve(workspaceRoot);
    const profileId = contract?.projectProfile || 'node-backend-fastify';

    // Check specific prerequisites
    const reqs = this.getPrerequisites(profileId);
    const prereqs = require('../project-intelligence/environment').verifyToolchainPrerequisites(reqs);
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: `Toolchains missing for ${profileId}: ${prereqs.missing.join(', ')}`,
        command: `${prereqs.missing[0]} -V`,
        toolchain: prereqs.missing.join(','),
        projectProfile: profileId,
        evidenceSource: this.name,
        explanation: `Host environment cannot compile or execute ${profileId} projects because ${prereqs.missing.join(', ')} is not installed.`,
        suggestedRemediation: `Install ${prereqs.missing.join(', ')} on host. Code rewrite will not install missing compilers.`
      });
    }

    // 1. Rust CLI
    if (profileId === 'rust-cli') {
      const res = await runProcess('cargo', ['test'], root, { timeoutMs: 60000 });
      const passed = res.code === 0;
      return createValidationRecord({
        status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: res.code,
        output: (res.stdout + '\n' + res.stderr).trim(),
        command: 'cargo test',
        toolchain: 'cargo',
        projectProfile: profileId,
        evidenceSource: this.name,
        durationMs: res.durationMs,
        explanation: passed ? 'Cargo test suite passed.' : 'Cargo test assertion failure.'
      });
    }

    // 2. Go Microservice
    if (profileId === 'go-microservice') {
      const res = await runProcess('go', ['test', './...'], root, { timeoutMs: 60000 });
      const passed = res.code === 0;
      return createValidationRecord({
        status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: res.code,
        output: (res.stdout + '\n' + res.stderr).trim(),
        command: 'go test ./...',
        toolchain: 'go',
        projectProfile: profileId,
        evidenceSource: this.name,
        durationMs: res.durationMs,
        explanation: passed ? 'Go test suite passed.' : 'Go test assertion failure.'
      });
    }

    // 3. .NET Core Web API
    if (profileId === 'dotnet-core-api') {
      const res = await runProcess('dotnet', ['test'], root, { timeoutMs: 60000 });
      const passed = res.code === 0;
      return createValidationRecord({
        status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: res.code,
        output: (res.stdout + '\n' + res.stderr).trim(),
        command: 'dotnet test',
        toolchain: 'dotnet',
        projectProfile: profileId,
        evidenceSource: this.name,
        durationMs: res.durationMs,
        explanation: passed ? '.NET test suite passed.' : '.NET test failure.'
      });
    }

    // 4. Node Backend Fastify
    const pkgPath = path.join(root, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.scripts && pkg.scripts.test && !pkg.scripts.test.includes('no test specified')) {
        const cmd = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
        const args = process.platform === 'win32' ? ['/c', 'npm test'] : ['-c', 'npm test'];
        const res = await runProcess(cmd, args, root, { timeoutMs: 60000 });
        const passed = res.code === 0;
        return createValidationRecord({
          status: passed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
          exitCode: res.code,
          output: (res.stdout + '\n' + res.stderr).trim(),
          command: 'npm test',
          toolchain: 'node',
          projectProfile: profileId,
          evidenceSource: this.name,
          durationMs: res.durationMs
        });
      }
    }

    // Fallback syntax check on target files
    return createValidationRecord({
      status: VALIDATION_STATUSES.TEST_NOT_CONFIGURED,
      exitCode: 0,
      output: 'No automated tests configured for Node backend.',
      command: 'none',
      toolchain: 'node',
      projectProfile: profileId,
      evidenceSource: this.name
    });
  }
}

module.exports = {
  BackendCliValidationAdapter
};
