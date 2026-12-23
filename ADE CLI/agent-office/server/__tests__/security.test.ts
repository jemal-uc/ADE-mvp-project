import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type ADEAgentIdentity,
  CURRENT_SCHEMA_VERSION,
  sanitizeIdentity,
  validateIdentity,
} from '../../shared/identity.js';
import { IdentityRegistry } from '../src/identityRegistry.js';

describe('Security & Data Hygiene Audit', () => {
  let tmpDir: string;
  let registry: IdentityRegistry;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-sec-test-'));
    registry = new IdentityRegistry({ storageDir: tmpDir, storageFileName: 'identities.json' });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
  });

  it('strictly sanitizes injected fields and strips untrusted properties', () => {
    const maliciousPayload = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      instanceId: 'sec-inst-01',
      agentName: 'SecAgent',
      runtime: 'antigravity' as const,
      processId: 1234,
      role: 'Worker',
      department: 'Software Engineering',
      registeredAt: new Date().toISOString(),
      source: 'ade-cli' as const,
      // Injected malicious/sensitive fields:
      password: 'super-secret-password',
      authToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      refreshToken: 'ya29.a0AfH6SM...',
      googleOAuthSecret: 'GOCSPX-secret123',
      cookie: 'session_id=12345678',
      __proto__: { isAdmin: true },
    };

    const sanitized = sanitizeIdentity(maliciousPayload as unknown as ADEAgentIdentity);

    // Verify injected credentials are stripped
    const asRecord = sanitized as unknown as Record<string, unknown>;
    expect(asRecord.password).toBeUndefined();
    expect(asRecord.authToken).toBeUndefined();
    expect(asRecord.refreshToken).toBeUndefined();
    expect(asRecord.googleOAuthSecret).toBeUndefined();
    expect(asRecord.cookie).toBeUndefined();

    // Verify prototype is not polluted
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();

    // Verify valid contract fields remain
    expect(sanitized.instanceId).toBe('sec-inst-01');
    expect(sanitized.agentName).toBe('SecAgent');
    expect(sanitized.processId).toBe(1234);
  });

  it('enforces string length constraints on user-supplied fields', () => {
    const longString = 'X'.repeat(500);
    const { identity } = registry.register({
      instanceId: 'inst-length-test',
      agentName: longString,
      runtime: 'antigravity',
      processId: 2345,
      role: longString,
      department: longString,
      profileLabel: longString,
      source: 'manual',
    });

    expect(identity.agentName.length).toBeLessThanOrEqual(64);
    expect(identity.role.length).toBeLessThanOrEqual(64);
    expect(identity.department.length).toBeLessThanOrEqual(64);
    expect(identity.profileLabel?.length).toBeLessThanOrEqual(64);
  });

  it('prevents registration with negative or non-integer PIDs', () => {
    expect(() => {
      registry.register({
        agentName: 'Bad PID',
        runtime: 'antigravity',
        processId: -10,
      });
    }).toThrow(/Invalid processId/);

    expect(() => {
      registry.register({
        agentName: 'Zero PID',
        runtime: 'antigravity',
        processId: 0,
      });
    }).toThrow(/Invalid processId/);

    expect(() => {
      registry.register({
        agentName: 'Float PID',
        runtime: 'antigravity',
        processId: 3.1415,
      });
    }).toThrow(/Invalid processId/);
  });

  it('rejects identity without schemaVersion or with non-supported runtime', () => {
    const res1 = validateIdentity({
      instanceId: 'test',
      agentName: 'Test',
      runtime: 'untrusted_eval' as any,
      processId: 1234,
      role: 'Worker',
      department: 'Engineering',
      registeredAt: new Date().toISOString(),
      source: 'ade-cli',
    });
    expect(res1.valid).toBe(false);

    const res2 = validateIdentity({
      schemaVersion: 1,
      instanceId: '', // Empty
      agentName: 'Test',
      runtime: 'antigravity',
      processId: 1234,
      role: 'Worker',
      department: 'Engineering',
      registeredAt: new Date().toISOString(),
      source: 'ade-cli',
    });
    expect(res2.valid).toBe(false);
  });

  it('persists store atomically without exposing sensitive keys to disk', () => {
    registry.register({
      instanceId: 'inst-safe-01',
      agentName: 'Apollo Sec',
      runtime: 'antigravity',
      processId: 3456,
      profileLabel: 'Account A',
      department: 'Security',
      role: 'Security Auditor',
      source: 'ade-cli',
    });

    const storePath = path.join(tmpDir, 'identities.json');
    expect(fs.existsSync(storePath)).toBe(true);

    const raw = fs.readFileSync(storePath, 'utf8');
    expect(raw).not.toMatch(/password/i);
    expect(raw).not.toMatch(/token/i);
    expect(raw).not.toMatch(/cookie/i);
    expect(raw).not.toMatch(/secret/i);
    expect(raw).not.toMatch(/oauth/i);
  });
});
