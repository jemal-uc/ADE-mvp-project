import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_DEPARTMENT,
  DEFAULT_ROLE,
  STANDARD_DEPARTMENTS,
  validateIdentity,
} from '../../shared/identity.js';
import { IdentityRegistry } from '../src/identityRegistry.js';

describe('IdentityRegistry & ADEAgentIdentity Contract', () => {
  let tmpDir: string;
  let storeFile: string;
  let registry: IdentityRegistry;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-identity-test-'));
    storeFile = path.join(tmpDir, 'identities.json');
    registry = new IdentityRegistry({ filePath: storeFile, heartbeatStaleMs: 5000 });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  describe('Contract Validation', () => {
    it('validates a correct ADEAgentIdentity object', () => {
      const valid = {
        schemaVersion: 1,
        instanceId: 'inst-001',
        agentName: 'Atlas',
        runtime: 'antigravity',
        processId: 1234,
        role: 'Lead Architect',
        department: 'Executive / Orchestration',
        profileLabel: 'Account A',
        registeredAt: new Date().toISOString(),
        source: 'ade-cli',
      };
      const result = validateIdentity(valid);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects identity missing mandatory fields or invalid types', () => {
      const invalid = {
        schemaVersion: 'not-a-number',
        instanceId: '',
        agentName: 'Atlas',
      };
      const result = validateIdentity(invalid);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('rejects invalid runtime', () => {
      const invalid = {
        schemaVersion: 1,
        instanceId: 'inst-001',
        agentName: 'Atlas',
        runtime: 'unknown-runtime',
        processId: 1234,
        role: 'Worker',
        department: 'Engineering',
        registeredAt: new Date().toISOString(),
        source: 'manual',
      };
      const result = validateIdentity(invalid);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('runtime'))).toBe(true);
    });
  });

  describe('Registration & Distinct Instance IDs', () => {
    it('assigns unique instance IDs to two Antigravity sessions', () => {
      const { identity: agentA } = registry.register({
        agentName: 'Atlas',
        runtime: 'antigravity',
        processId: 1001,
        profileLabel: 'Account A',
        department: 'Software Engineering',
        role: 'Implementation Worker',
        source: 'ade-cli',
      });

      const { identity: agentB } = registry.register({
        agentName: 'Athena',
        runtime: 'antigravity',
        processId: 1002,
        profileLabel: 'Account B',
        department: 'Research & Analysis',
        role: 'Research Analyst',
        source: 'ade-cli',
      });

      expect(agentA.instanceId).not.toBe(agentB.instanceId);
      expect(agentA.profileLabel).toBe('Account A');
      expect(agentB.profileLabel).toBe('Account B');
      expect(registry.getByPid(1001)?.instanceId).toBe(agentA.instanceId);
      expect(registry.getByPid(1002)?.instanceId).toBe(agentB.instanceId);
    });

    it('safely handles duplicate registrations for the same instanceId', () => {
      const { identity: created } = registry.register({
        instanceId: 'fixed-inst-1',
        agentName: 'Apollo',
        runtime: 'antigravity',
        processId: 2001,
        source: 'ade-cli',
      });

      const { identity: updated } = registry.register({
        instanceId: 'fixed-inst-1',
        agentName: 'Apollo Renamed',
        runtime: 'antigravity',
        processId: 2001,
        source: 'ade-cli',
      });

      expect(updated.instanceId).toBe(created.instanceId);
      expect(updated.agentName).toBe('Apollo Renamed');
      expect(registry.list().filter((a) => a.instanceId === 'fixed-inst-1')).toHaveLength(1);
    });
  });

  describe('Persistence & Recovery Across Restarts', () => {
    it('persists identities to file atomically and reloads them on fresh registry instance', () => {
      registry.register({
        instanceId: 'inst-persist-1',
        agentName: 'Hermes',
        runtime: 'antigravity',
        processId: 3001,
        department: 'DevOps / Infrastructure',
        role: 'DevOps Engineer',
        profileLabel: 'Account Production',
        source: 'ade-cli',
      });

      expect(fs.existsSync(storeFile)).toBe(true);

      // Create new registry instance pointing to same file
      const restoredRegistry = new IdentityRegistry({ filePath: storeFile });
      const loaded = restoredRegistry.get('inst-persist-1');

      expect(loaded).toBeDefined();
      expect(loaded?.agentName).toBe('Hermes');
      expect(loaded?.department).toBe('DevOps / Infrastructure');
      expect(loaded?.profileLabel).toBe('Account Production');
      expect(loaded?.processId).toBe(3001);
    });

    it('persists agent updates to disk', () => {
      registry.register({
        instanceId: 'inst-update-1',
        agentName: 'Vulcan',
        runtime: 'antigravity',
        processId: 4001,
        department: 'Software Engineering',
        source: 'ade-cli',
      });

      const updated = registry.update('inst-update-1', {
        agentName: 'Vulcan Prime',
        department: 'Security',
        role: 'Security Auditor',
        profileLabel: 'Account SecOps',
      });

      expect(updated?.agentName).toBe('Vulcan Prime');
      expect(updated?.department).toBe('Security');
      expect(updated?.profileLabel).toBe('Account SecOps');

      // Reload from disk
      const fresh = new IdentityRegistry({ filePath: storeFile });
      const reloaded = fresh.get('inst-update-1');
      expect(reloaded?.agentName).toBe('Vulcan Prime');
      expect(reloaded?.department).toBe('Security');
      expect(reloaded?.profileLabel).toBe('Account SecOps');
    });
  });

  describe('PID Reuse & Process Lifecycle Safeguards', () => {
    it('dissociates stale registration when PID is registered to a new agent instance', () => {
      // First process uses PID 5001
      const { identity: first } = registry.register({
        instanceId: 'inst-pid-reuse-1',
        agentName: 'Old Process Agent',
        runtime: 'antigravity',
        processId: 5001,
        source: 'ade-cli',
      });

      expect(registry.getByPid(5001)?.instanceId).toBe(first.instanceId);

      // System reuses PID 5001 for a different agent instance
      const { identity: second } = registry.register({
        instanceId: 'inst-pid-reuse-2',
        agentName: 'New Reused PID Agent',
        runtime: 'antigravity',
        processId: 5001,
        source: 'ade-cli',
      });

      expect(second.instanceId).not.toBe(first.instanceId);
      expect(registry.getByPid(5001)?.instanceId).toBe(second.instanceId);

      // Old instance identity remains in history but PID is cleared to 0
      const oldInstance = registry.get(first.instanceId);
      expect(oldInstance?.processId).toBe(0);
    });

    it('deregister clears active PID while keeping identity metadata', () => {
      const { identity: agent } = registry.register({
        agentName: 'Temp Worker',
        runtime: 'goose',
        processId: 6001,
        source: 'ade-cli',
      });

      expect(registry.getByPid(6001)).toBeDefined();

      const deregistered = registry.deregister(agent.instanceId);
      expect(deregistered).toBe(true);
      expect(registry.getByPid(6001)).toBeUndefined();

      // Identity record itself is preserved
      const preserved = registry.get(agent.instanceId);
      expect(preserved).toBeDefined();
      expect(preserved?.processId).toBe(0);
    });

    it('cleanupStale removes exited processes from active mapping', () => {
      const { identity: liveAgent } = registry.register({
        agentName: 'Live Worker',
        runtime: 'antigravity',
        processId: 7001,
        source: 'ade-cli',
      });

      const { identity: deadAgent } = registry.register({
        agentName: 'Dead Worker',
        runtime: 'antigravity',
        processId: 7002,
        source: 'ade-cli',
      });

      // Cleanup with only 7001 running
      registry.cleanupStale(new Set([7001]));

      expect(registry.getByPid(7001)?.instanceId).toBe(liveAgent.instanceId);
      expect(registry.getByPid(7002)).toBeUndefined();

      // deadAgent record still exists in registry with processId: 0
      expect(registry.get(deadAgent.instanceId)?.processId).toBe(0);
    });
  });

  describe('Heartbeats & Stale Detection', () => {
    it('updates heartbeat timestamp and returns identity for valid instance', () => {
      const { identity: agent } = registry.register({
        agentName: 'Pulsing Worker',
        runtime: 'antigravity',
        processId: 8001,
        source: 'ade-cli',
      });

      const hbResult = registry.heartbeat(agent.instanceId);
      expect(hbResult).toBeDefined();
      expect(hbResult?.lastHeartbeatAt).toBeDefined();

      const refreshed = registry.get(agent.instanceId);
      expect(refreshed?.lastHeartbeatAt).toBeDefined();
    });

    it('returns undefined when heartbeating non-existent instance', () => {
      expect(registry.heartbeat('non-existent-instance-id')).toBeUndefined();
    });
  });

  describe('Discovery Identity Generation', () => {
    it('creates a valid discovery identity with defaults when unknown PID is discovered', () => {
      const { identity: discovery } = registry.register({
        processId: 9999,
        runtime: 'antigravity',
        workspacePath: 'C:\\Projects\\MyApp',
        agentName: 'Discovered CLI',
        department: 'Quality Assurance',
        role: 'Code Reviewer',
        profileLabel: 'Account QA',
        source: 'discovery',
      });

      expect(discovery.instanceId).toBeDefined();
      expect(discovery.agentName).toBe('Discovered CLI');
      expect(discovery.department).toBe('Quality Assurance');
      expect(discovery.role).toBe('Code Reviewer');
      expect(discovery.profileLabel).toBe('Account QA');
      expect(discovery.source).toBe('discovery');
      expect(discovery.projectName).toBe('MyApp');
    });

    it('uses standard department and role fallbacks when unprovided', () => {
      const { identity: discovery } = registry.register({
        processId: 8888,
        runtime: 'goose',
        workspacePath: 'C:\\Users\\berto',
        source: 'discovery',
      });

      expect(discovery.department).toBe(DEFAULT_DEPARTMENT);
      expect(discovery.role).toBe('Autonomous Agent');
      expect(discovery.runtime).toBe('goose');
      expect(discovery.projectName).toBe('berto');

      const { identity: agyDiscovery } = registry.register({
        processId: 7777,
        runtime: 'antigravity',
        source: 'discovery',
      });
      expect(agyDiscovery.role).toBe(DEFAULT_ROLE);
      expect(agyDiscovery.department).toBe(DEFAULT_DEPARTMENT);
    });
  });

  describe('Department Configuration & Standards', () => {
    it('includes all 9 standard departments', () => {
      expect(STANDARD_DEPARTMENTS).toContain('Executive / Orchestration');
      expect(STANDARD_DEPARTMENTS).toContain('Software Engineering');
      expect(STANDARD_DEPARTMENTS).toContain('Research & Analysis');
      expect(STANDARD_DEPARTMENTS).toContain('UI/UX Design');
      expect(STANDARD_DEPARTMENTS).toContain('Data Science');
      expect(STANDARD_DEPARTMENTS).toContain('Quality Assurance');
      expect(STANDARD_DEPARTMENTS).toContain('Security');
      expect(STANDARD_DEPARTMENTS).toContain('DevOps / Infrastructure');
      expect(STANDARD_DEPARTMENTS).toContain('General Operations');
      expect(STANDARD_DEPARTMENTS.length).toBe(9);
    });

    it('supports custom department assignment', () => {
      const { identity: customAgent } = registry.register({
        agentName: 'Quantum Specialist',
        runtime: 'antigravity',
        processId: 1111,
        department: 'Quantum Algorithms Lab',
        role: 'Research Physicist',
        source: 'manual',
      });

      expect(customAgent.department).toBe('Quantum Algorithms Lab');
      const retrieved = registry.get(customAgent.instanceId);
      expect(retrieved?.department).toBe('Quantum Algorithms Lab');
    });
  });
});
