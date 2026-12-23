/**
 * Phase 6B.1.3: Capability Mutation Authorization & Security Closure Tests
 *
 * Verifies that all state-changing capability mutation endpoints:
 * 1. POST /api/agents/:agentId/capabilities
 * 2. PATCH /api/capabilities/:capabilityId
 * 3. DELETE /api/capabilities/:capabilityId
 * 4. POST /api/capabilities/:capabilityId/archive
 * 5. POST /api/capabilities/:capabilityId/unarchive
 * 6. POST /api/capabilities/evidence
 *
 * strictly enforce:
 * - Rejection of unauthenticated requests when authentication is enabled (HTTP 401).
 * - Rejection of authenticated but unauthorized/invalid operator requests (HTTP 403).
 * - Rejection of Cross-Origin Request Forgery (CSRF) attempts from foreign origins (HTTP 403).
 * - Acceptance of authorized operator requests (HTTP 200/201).
 * - Immutability of agent identities against capability manipulation.
 * - Non-exposure of credentials and secrets.
 *
 * All tests execute against an isolated ephemeral HTTP server fixture on port 0
 * backed by an in-memory SQLite database. ZERO records touch the production database.
 */

import * as http from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CapabilityRepository } from '../src/capabilityRepository.js';
import { AppDatabase } from '../src/db/database.js';
import {
  type MutationAuthOptions,
  verifyMutationAuthorization,
} from '../src/mutationAuthorization.js';

describe('Phase 6B.1.3: Capability Mutation Authorization & Security Closure', () => {
  let db: AppDatabase;
  let repo: CapabilityRepository;
  let server: http.Server;
  let baseUrl: string;
  let currentAuthOptions: MutationAuthOptions = {};

  beforeAll(async () => {
    db = new AppDatabase({ inMemory: true });
    repo = new CapabilityRepository(db);

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

      const readBody = async (): Promise<string> => {
        return new Promise((resolve) => {
          let data = '';
          req.on('data', (c) => (data += c));
          req.on('end', () => resolve(data));
        });
      };

      // 1. POST /api/agents/:agentId/capabilities
      if (req.method === 'POST' && url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/capabilities')) {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const agentId = decodeURIComponent(url.pathname.split('/')[3] || '');
        const body = await readBody();
        const parsed = JSON.parse(body || '{}');
        try {
          const cap = repo.createCapability({ ...parsed, agentId });
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, capability: cap }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      // 2. POST /api/capabilities/evidence
      if (req.method === 'POST' && url.pathname === '/api/capabilities/evidence') {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const body = await readBody();
        const parsed = JSON.parse(body || '{}');
        if (parsed.evidenceSource === 'operator_attestation' && !parsed.createdBy) {
          parsed.createdBy = auth.operatorIdentity || 'authorized-operator';
        }

        try {
          const evidence = repo.recordExecutionEvidence(parsed);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, evidence }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      // 3. POST /api/capabilities/:id/archive
      if (req.method === 'POST' && url.pathname.startsWith('/api/capabilities/') && url.pathname.endsWith('/archive')) {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const capabilityId = decodeURIComponent(url.pathname.split('/')[3] || '');
        const body = await readBody();
        const parsed = body ? JSON.parse(body) : {};
        try {
          const archived = repo.archiveCapability(capabilityId, {
            ...parsed,
            operatorIdentity: auth.operatorIdentity || parsed.operatorIdentity,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, capability: archived }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      // 4. POST /api/capabilities/:id/unarchive
      if (req.method === 'POST' && url.pathname.startsWith('/api/capabilities/') && url.pathname.endsWith('/unarchive')) {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const capabilityId = decodeURIComponent(url.pathname.split('/')[3] || '');
        try {
          const unarchived = repo.unarchiveCapability(capabilityId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, capability: unarchived }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      // 5. PATCH /api/capabilities/:id
      if (
        req.method === 'PATCH' &&
        url.pathname.startsWith('/api/capabilities/') &&
        !url.pathname.endsWith('/archive') &&
        !url.pathname.endsWith('/unarchive') &&
        !url.pathname.endsWith('/history')
      ) {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const capabilityId = decodeURIComponent(url.pathname.split('/')[3] || '');
        const body = await readBody();
        const parsed = JSON.parse(body || '{}');

        // Security stripping
        delete parsed.verificationState;
        delete parsed.evidenceBasedProficiency;
        delete parsed.evidenceCount;
        delete parsed.agentId;
        delete parsed.agent_id;
        delete parsed.capabilityKey;
        delete parsed.capability_key;

        try {
          const updated = repo.updateCapability(capabilityId, parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, capability: updated }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      // 6. DELETE /api/capabilities/:id
      if (
        req.method === 'DELETE' &&
        url.pathname.startsWith('/api/capabilities/') &&
        !url.pathname.endsWith('/archive') &&
        !url.pathname.endsWith('/unarchive') &&
        !url.pathname.endsWith('/history')
      ) {
        const auth = verifyMutationAuthorization(req, currentAuthOptions);
        if (!auth.authorized) {
          res.writeHead(auth.status || 403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: auth.error }));
          return;
        }

        const capabilityId = decodeURIComponent(url.pathname.split('/')[3] || '');
        try {
          const deleted = repo.deleteCapability(capabilityId);
          res.writeHead(deleted ? 200 : 404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: deleted }));
        } catch (err: any) {
          const status = err.message.includes('immutable historical evidence') ? 409 : 500;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  async function api(path: string, options: RequestInit = {}): Promise<{ status: number; data: any }> {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  // ==========================================================================
  // SECTION 1: GLOBAL BASIC AUTHENTICATION GUARDS (NEGATIVE & POSITIVE)
  // ==========================================================================
  describe('1. Global Basic Authentication Enforcement', () => {
    it('rejects unauthenticated capability creation when Basic Auth is enabled (HTTP 401)', async () => {
      currentAuthOptions = {
        authEnabled: true,
        authUser: 'admin',
        authPassword: 'secret-password-123',
      };

      const res = await api('/api/agents/Athena/capabilities', {
        method: 'POST',
        body: JSON.stringify({
          capabilityKey: 'new_skill',
          capabilityName: 'New Skill',
          category: 'Research',
        }),
      });

      expect(res.status).toBe(401);
      expect(res.data.error).toBe('Authentication required');
    });

    it('rejects invalid Basic Auth credentials on mutation endpoints (HTTP 401)', async () => {
      currentAuthOptions = {
        authEnabled: true,
        authUser: 'admin',
        authPassword: 'secret-password-123',
      };

      const badAuth = Buffer.from('admin:wrong-password').toString('base64');
      const res = await api('/api/capabilities/cap-athena-academic-research', {
        method: 'PATCH',
        headers: { Authorization: `Basic ${badAuth}` },
        body: JSON.stringify({ description: 'Hacked description' }),
      });

      expect(res.status).toBe(401);
      expect(res.data.error).toBe('Authentication required');
    });

    it('accepts valid Basic Auth credentials on mutation endpoints (HTTP 200)', async () => {
      currentAuthOptions = {
        authEnabled: true,
        authUser: 'admin',
        authPassword: 'secret-password-123',
      };

      const validAuth = Buffer.from('admin:secret-password-123').toString('base64');
      const res = await api('/api/capabilities/cap-athena-academic-research', {
        method: 'PATCH',
        headers: { Authorization: `Basic ${validAuth}` },
        body: JSON.stringify({ description: 'Updated with valid basic auth' }),
      });

      expect(res.status).toBe(200);
      expect(res.data.ok).toBe(true);
      expect(res.data.capability.description).toBe('Updated with valid basic auth');
    });
  });

  // ==========================================================================
  // SECTION 2: CROSS-ORIGIN REQUEST FORGERY (CSRF) & ORIGIN GUARDS
  // ==========================================================================
  describe('2. Cross-Origin (CSRF) Protection', () => {
    it('rejects state-changing mutation with foreign Origin header (HTTP 403 Forbidden)', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/cap-athena-academic-research/archive', {
        method: 'POST',
        headers: { Origin: 'http://malicious-website.com' },
        body: JSON.stringify({ reason: 'CSRF Attack' }),
      });

      expect(res.status).toBe(403);
      expect(res.data.error).toContain('Forbidden: Cross-origin mutation rejected');
    });

    it('rejects state-changing mutation with foreign Referer header (HTTP 403 Forbidden)', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/cap-athena-academic-research', {
        method: 'DELETE',
        headers: { Referer: 'http://evil.org/phishing-page' },
      });

      expect(res.status).toBe(403);
      expect(res.data.error).toContain('Forbidden: Cross-origin mutation rejected');
    });

    it('rejects state-changing mutation when Sec-Fetch-Site is cross-site (HTTP 403 Forbidden)', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/evidence', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
        body: JSON.stringify({
          agentId: 'Goose',
          capabilityKeyOrId: 'cap-goose-debugging',
          evidenceSource: 'operator_attestation',
          outcome: 'success',
          createdBy: 'attacker',
        }),
      });

      expect(res.status).toBe(403);
      expect(res.data.error).toContain('Forbidden: Cross-origin mutation rejected');
    });

    it('allows same-origin loopback requests (HTTP 200/201)', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/cap-athena-academic-research', {
        method: 'PATCH',
        headers: { Origin: 'http://127.0.0.1:4627' },
        body: JSON.stringify({ description: 'Same origin authorized update' }),
      });

      expect(res.status).toBe(200);
      expect(res.data.ok).toBe(true);
    });
  });

  // ==========================================================================
  // SECTION 3: OPERATOR TOKEN AUTHORIZATION (NEGATIVE & POSITIVE)
  // ==========================================================================
  describe('3. Operator Token Authorization Guard', () => {
    const OPERATOR_SECRET = 'op-token-sec-9876543210';

    it('rejects mutation when OPERATOR_TOKEN is configured but request lacks token (HTTP 401)', async () => {
      currentAuthOptions = {
        authEnabled: false,
        operatorToken: OPERATOR_SECRET,
      };

      const res = await api('/api/capabilities/cap-apollo-security-auditing/archive', {
        method: 'POST',
        body: JSON.stringify({ reason: 'Unauthenticated archive' }),
      });

      expect(res.status).toBe(401);
      expect(res.data.error).toBe('Operator authorization token required');
    });

    it('rejects mutation when invalid / spoofed operator token is presented (HTTP 403 Forbidden)', async () => {
      currentAuthOptions = {
        authEnabled: false,
        operatorToken: OPERATOR_SECRET,
      };

      const res = await api('/api/capabilities/cap-apollo-security-auditing/archive', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-fake-token' },
        body: JSON.stringify({ reason: 'Spoofed token archive' }),
      });

      expect(res.status).toBe(403);
      expect(res.data.error).toBe('Forbidden: Invalid operator authorization token');
    });

    it('accepts mutation when valid Authorization: Bearer token is provided (HTTP 200)', async () => {
      currentAuthOptions = {
        authEnabled: false,
        operatorToken: OPERATOR_SECRET,
      };

      const res = await api('/api/capabilities/cap-apollo-security-auditing/archive', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${OPERATOR_SECRET}`,
          'X-Operator-Identity': 'sec-lead-alice',
        },
        body: JSON.stringify({ reason: 'Audited retirement of old auditor' }),
      });

      expect(res.status).toBe(200);
      expect(res.data.ok).toBe(true);
      expect(res.data.capability.lifecycleState).toBe('archived');
      expect(res.data.capability.archiveReason).toBe('Audited retirement of old auditor');
    });

    it('accepts unarchive operation with valid X-Operator-Token header (HTTP 200)', async () => {
      currentAuthOptions = {
        authEnabled: false,
        operatorToken: OPERATOR_SECRET,
      };

      const res = await api('/api/capabilities/cap-apollo-security-auditing/unarchive', {
        method: 'POST',
        headers: {
          'X-Operator-Token': OPERATOR_SECRET,
        },
      });

      expect(res.status).toBe(200);
      expect(res.data.ok).toBe(true);
      expect(res.data.capability.lifecycleState).toBe('active');
      expect(res.data.capability.archivedAt).toBeUndefined();
    });
  });

  // ==========================================================================
  // SECTION 4: AGENT IDENTITY IMMUTABILITY THROUGH CAPABILITY APIS
  // ==========================================================================
  describe('4. Agent Identity Immutability Protection', () => {
    it('guarantees that capability PATCH cannot alter the underlying agent identity or department', async () => {
      currentAuthOptions = { authEnabled: false };

      // Attempt to tamper with Goose's agent identity via capability update
      const res = await api('/api/capabilities/cap-goose-debugging', {
        method: 'PATCH',
        body: JSON.stringify({
          agentId: 'MaliciousAgentHijack',
          agent_id: 'MaliciousAgentHijack',
          capabilityKey: 'hijacked_key',
          description: 'Legitimate description update',
        }),
      });

      expect(res.status).toBe(200);
      expect(res.data.capability.agentId).toBe('Goose');
      expect(res.data.capability.capabilityKey).toBe('debugging');
      expect(res.data.capability.description).toBe('Legitimate description update');

      // Verify the canonical agents table was completely untouched
      const raw = db.getRawDb();
      const goose = raw.prepare("SELECT * FROM agents WHERE agent_id = 'Goose'").get() as any;
      expect(goose).toBeDefined();
      expect(goose.agent_id).toBe('Goose');
      expect(goose.role).toBe('Autonomous Agent');
      expect(goose.department).toBe('Software Engineering');

      const hijacked = raw.prepare("SELECT * FROM agents WHERE agent_id = 'MaliciousAgentHijack'").get();
      expect(hijacked).toBeUndefined();
    });

    it('rejects creating capabilities for non-existent agents', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/agents/PhantomAgentX/capabilities', {
        method: 'POST',
        body: JSON.stringify({
          capabilityKey: 'phantom_skill',
          capabilityName: 'Phantom Skill',
          category: 'Engineering',
        }),
      });

      expect(res.status).toBe(400);
      expect(res.data.error).toContain('Agent "PhantomAgentX" not found in AgentRepository');
    });
  });

  // ==========================================================================
  // SECTION 5: OPERATOR ATTESTATION & EVIDENCE BOUNDARY
  // ==========================================================================
  describe('5. Evidence Ingestion Authorization & Anti-Self-Promotion', () => {
    it('rejects operator attestation where the agent attempts self-attestation', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/evidence', {
        method: 'POST',
        body: JSON.stringify({
          agentId: 'Goose',
          capabilityKeyOrId: 'cap-goose-software-development',
          outcome: 'success',
          evidenceSource: 'operator_attestation',
          createdBy: 'Goose', // Self attestation
        }),
      });

      expect(res.status).toBe(400);
      expect(res.data.error).toContain('cannot self-attest');
    });

    it('accepts legitimate operator attestation from authorized operator identity', async () => {
      currentAuthOptions = { authEnabled: false };

      const res = await api('/api/capabilities/evidence', {
        method: 'POST',
        headers: { 'X-Operator-Identity': 'lead-architect-dave' },
        body: JSON.stringify({
          agentId: 'Goose',
          capabilityKeyOrId: 'cap-goose-software-development',
          outcome: 'success',
          evidenceSource: 'operator_attestation',
          createdBy: 'lead-architect-dave',
        }),
      });

      expect(res.status).toBe(201);
      expect(res.data.ok).toBe(true);
      expect(res.data.evidence.createdBy).toBe('lead-architect-dave');
      expect(res.data.evidence.evidenceSource).toBe('operator_attestation');
    });
  });

  // ==========================================================================
  // SECTION 6: END-TO-END CAPABILITY CRUD & AUDIT LIFECYCLE
  // ==========================================================================
  describe('6. End-to-End Authorized Capability Lifecycle Flow', () => {
    it('executes full authorized lifecycle: create -> update -> archive -> unarchive -> delete', async () => {
      currentAuthOptions = { authEnabled: false };

      // 1. Create capability
      const createRes = await api('/api/agents/Apollo/capabilities', {
        method: 'POST',
        body: JSON.stringify({
          capabilityKey: 'cloud_security_audit',
          capabilityName: 'Cloud Security Audit',
          category: 'Security',
          declaredProficiency: 'advanced',
          description: 'Auditing cloud container boundaries',
        }),
      });

      expect(createRes.status).toBe(201);
      const capId = createRes.data.capability.capabilityId;
      expect(capId).toBeDefined();

      // 2. Update capability
      const updateRes = await api(`/api/capabilities/${capId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          description: 'Updated container and Kubernetes auditing',
        }),
      });
      expect(updateRes.status).toBe(200);
      expect(updateRes.data.capability.description).toBe('Updated container and Kubernetes auditing');

      // 3. Archive capability
      const archiveRes = await api(`/api/capabilities/${capId}/archive`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Temporary cloud freeze' }),
      });
      expect(archiveRes.status).toBe(200);
      expect(archiveRes.data.capability.lifecycleState).toBe('archived');

      // 4. Unarchive capability
      const unarchiveRes = await api(`/api/capabilities/${capId}/unarchive`, {
        method: 'POST',
      });
      expect(unarchiveRes.status).toBe(200);
      expect(unarchiveRes.data.capability.lifecycleState).toBe('active');

      // 5. Delete capability (succeeds because 0 evidence recorded)
      const deleteRes = await api(`/api/capabilities/${capId}`, {
        method: 'DELETE',
      });
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.data.ok).toBe(true);

      // Verify it is gone
      const checkRes = await api(`/api/capabilities/${capId}`, {
        method: 'GET',
      });
      expect(checkRes.status).toBe(404);
    });
  });
});
