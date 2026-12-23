/**
 * Persistent Agent Identity Registry
 *
 * Implements atomic persistence, PID-to-instance mapping, heartbeat tracking,
 * multi-account display labeling, department assignment, and stale record pruning.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  type ADEAgentIdentity,
  CURRENT_SCHEMA_VERSION,
  sanitizeIdentity,
  STANDARD_DEPARTMENTS,
  STANDARD_ROLES,
  validateIdentity,
} from '../../shared/identity.js';

export interface IdentityRegistryOptions {
  storageDir?: string;
  storageFileName?: string;
  filePath?: string;
  heartbeatStaleMs?: number;
}

export class IdentityRegistry {
  private readonly storageDir: string;
  private readonly storageFilePath: string;
  private readonly heartbeatStaleMs: number;
  private identities = new Map<string, ADEAgentIdentity>();
  private pidToInstanceId = new Map<number, string>();

  constructor(options: IdentityRegistryOptions = {}) {
    if (options.filePath) {
      this.storageFilePath = path.resolve(options.filePath);
      this.storageDir = path.dirname(this.storageFilePath);
    } else {
      this.storageDir = path.resolve(options.storageDir || path.join(os.homedir(), '.agent-office'));
      this.storageFilePath = path.join(this.storageDir, options.storageFileName || 'identities.json');
    }
    this.heartbeatStaleMs = options.heartbeatStaleMs ?? 30000;
    this.load();
  }

  /**
   * Checks whether an agent's heartbeat is considered stale.
   */
  public isHeartbeatStale(identity: ADEAgentIdentity, now = Date.now()): boolean {
    if (!identity.lastHeartbeatAt) return true;
    const last = new Date(identity.lastHeartbeatAt).getTime();
    return now - last > this.heartbeatStaleMs;
  }

  /**
   * Loads identities from persistent JSON store.
   */
  public load(): void {
    this.identities.clear();
    this.pidToInstanceId.clear();

    if (!fs.existsSync(this.storageFilePath)) {
      return;
    }

    try {
      const raw = fs.readFileSync(this.storageFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        schemaVersion?: number;
        identities?: Record<string, ADEAgentIdentity>;
      };

      if (parsed && typeof parsed.identities === 'object' && parsed.identities !== null) {
        for (const [id, record] of Object.entries(parsed.identities)) {
          if (!record || typeof record !== 'object') continue;
          const clean = sanitizeIdentity(record);
          this.identities.set(id, clean);
          if (clean.processId > 0) {
            this.pidToInstanceId.set(clean.processId, clean.instanceId);
          }
        }
      }
    } catch (err) {
      console.warn(`[IdentityRegistry] Warning: could not parse ${this.storageFilePath}:`, err);
    }
  }

  /**
   * Persists identities atomically to disk (write to tmp file, then atomic rename).
   */
  public save(): void {
    try {
      fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
      const tmpPath = path.join(
        this.storageDir,
        `identities.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
      );

      const payload = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        identities: Object.fromEntries(this.identities.entries()),
      };

      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });

      // Atomic replace
      try {
        fs.renameSync(tmpPath, this.storageFilePath);
      } catch {
        // Fallback for Windows cross-volume or lock edge-case
        fs.copyFileSync(tmpPath, this.storageFilePath);
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup error
        }
      }
    } catch (err) {
      console.error(`[IdentityRegistry] Failed to save identities to ${this.storageFilePath}:`, err);
    }
  }

  /**
   * Registers or updates an agent identity.
   */
  public register(candidate: Partial<ADEAgentIdentity> & { processId: number }): {
    identity: ADEAgentIdentity;
    created: boolean;
  } {
    const pid = Number(candidate.processId);
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new Error('Invalid processId: must be a positive integer');
    }

    // Default instance ID if none provided
    const runtime = (candidate.runtime || 'antigravity').toLowerCase() as ADEAgentIdentity['runtime'];
    const instanceId =
      candidate.instanceId?.trim() ||
      this.pidToInstanceId.get(pid) ||
      `ade-${runtime}-${pid}-${Date.now().toString(36)}`;

    const existing = this.identities.get(instanceId);
    const created = !existing;

    // Default role & department based on provider/source if not specified
    const defaultRole =
      candidate.role?.trim() ||
      existing?.role ||
      (runtime === 'codex'
        ? 'Lead Architect'
        : runtime === 'antigravity'
          ? 'Implementation Worker'
          : runtime === 'goose'
            ? 'Autonomous Agent'
            : 'General Assistant');

    const defaultDepartment =
      candidate.department?.trim() ||
      existing?.department ||
      (runtime === 'codex'
        ? 'Executive / Orchestration'
        : runtime === 'antigravity'
          ? 'Software Engineering'
          : 'Software Engineering');

    let defaultAgentName = candidate.agentName?.trim() || existing?.agentName;
    if (!defaultAgentName) {
      if (runtime === 'antigravity') defaultAgentName = 'Atlas Supreme';
      else if (runtime === 'goose') defaultAgentName = 'Goose';
      else if (runtime === 'codex') defaultAgentName = 'Athena';
      else defaultAgentName = 'Implementation Worker';
    } else {
      // Strip any accidental PID suffix like "Goose 1234" or "Atlas (1234)"
      if (/^Goose(\s+\d+|\s*\(\d+\))?$/i.test(defaultAgentName)) {
        defaultAgentName = 'Goose';
      } else if (/^Atlas(\s+Supreme|\s*\(\d+\))?$/i.test(defaultAgentName)) {
        defaultAgentName = 'Atlas Supreme';
      }
    }

    const now = new Date().toISOString();

    const rawIdentity: ADEAgentIdentity = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      instanceId,
      agentName: defaultAgentName,
      runtime,
      processId: pid,
      parentProcessId: candidate.parentProcessId ?? existing?.parentProcessId,
      role: defaultRole,
      department: defaultDepartment,
      profileLabel: candidate.profileLabel !== undefined ? candidate.profileLabel : existing?.profileLabel,
      workspacePath: candidate.workspacePath || existing?.workspacePath,
      projectName: candidate.projectName || existing?.projectName || (candidate.workspacePath ? path.basename(candidate.workspacePath) : undefined),
      sessionId: candidate.sessionId || existing?.sessionId,
      registeredAt: existing?.registeredAt || now,
      lastHeartbeatAt: now,
      source: candidate.source || existing?.source || 'discovery',
      metadata: { ...(existing?.metadata || {}), ...(candidate.metadata || {}) },
    };

    const validation = validateIdentity(rawIdentity);
    if (!validation.valid) {
      throw new Error(`Invalid agent identity: ${validation.errors.join('; ')}`);
    }

    const clean = sanitizeIdentity(rawIdentity);

    // If this PID was bound to a different instanceId, unbind old PID association
    const previousInstanceForPid = this.pidToInstanceId.get(pid);
    if (previousInstanceForPid && previousInstanceForPid !== instanceId) {
      const prev = this.identities.get(previousInstanceForPid);
      if (prev && prev.processId === pid) {
        prev.processId = 0; // Mark disconnected
      }
    }

    this.identities.set(instanceId, clean);
    this.pidToInstanceId.set(pid, instanceId);

    this.save();
    return { identity: clean, created };
  }

  /**
   * Updates an existing agent identity.
   */
  public update(
    instanceId: string,
    updates: Partial<Pick<ADEAgentIdentity, 'agentName' | 'role' | 'department' | 'profileLabel' | 'workspacePath' | 'projectName'>>,
  ): ADEAgentIdentity | undefined {
    const existing = this.identities.get(instanceId);
    if (!existing) return undefined;

    if (updates.agentName !== undefined) {
      existing.agentName = String(updates.agentName).trim().slice(0, 64) || existing.agentName;
    }
    if (updates.role !== undefined) {
      existing.role = String(updates.role).trim().slice(0, 64) || existing.role;
    }
    if (updates.department !== undefined) {
      existing.department = String(updates.department).trim().slice(0, 64) || existing.department;
    }
    if (updates.profileLabel !== undefined) {
      existing.profileLabel = updates.profileLabel.trim() ? updates.profileLabel.trim().slice(0, 64) : undefined;
    }
    if (updates.workspacePath !== undefined) {
      existing.workspacePath = updates.workspacePath.trim() || undefined;
    }
    if (updates.projectName !== undefined) {
      existing.projectName = updates.projectName.trim() || undefined;
    }

    existing.lastHeartbeatAt = new Date().toISOString();
    const clean = sanitizeIdentity(existing);
    this.identities.set(instanceId, clean);
    this.save();
    return clean;
  }

  /**
   * Records a heartbeat for an agent instance.
   */
  public heartbeat(instanceId: string, processId?: number): ADEAgentIdentity | undefined {
    const existing = this.identities.get(instanceId);
    if (!existing) return undefined;

    existing.lastHeartbeatAt = new Date().toISOString();
    if (processId !== undefined && processId > 0) {
      existing.processId = processId;
      this.pidToInstanceId.set(processId, instanceId);
    }

    this.save();
    return existing;
  }

  /**
   * Deregisters an agent. By default preserves persistent record, unbinding active PID.
   */
  public deregister(instanceId: string, options: { deleteRecord?: boolean } = {}): boolean {
    const existing = this.identities.get(instanceId);
    if (!existing) return false;

    if (existing.processId > 0 && this.pidToInstanceId.get(existing.processId) === instanceId) {
      this.pidToInstanceId.delete(existing.processId);
    }

    if (options.deleteRecord) {
      this.identities.delete(instanceId);
    } else {
      existing.processId = 0; // Unbind PID to avoid PID reuse collision
    }

    this.save();
    return true;
  }

  /**
   * Retrieves identity by instance ID.
   */
  public get(instanceId: string): ADEAgentIdentity | undefined {
    return this.identities.get(instanceId);
  }

  /**
   * Retrieves identity by active OS process ID.
   */
  public getByPid(pid: number): ADEAgentIdentity | undefined {
    const instanceId = this.pidToInstanceId.get(pid);
    if (!instanceId) return undefined;
    const identity = this.identities.get(instanceId);
    if (identity && identity.processId === pid) {
      return identity;
    }
    return undefined;
  }

  /**
   * Prunes stale active PID associations if processes have exited.
   * Preserves manual / ade-cli persistent identity records so user configurations survive.
   */
  public cleanupStale(runningPids: Set<number>): void {
    let changed = false;

    for (const [pid, instanceId] of [...this.pidToInstanceId.entries()]) {
      if (!runningPids.has(pid)) {
        this.pidToInstanceId.delete(pid);
        const identity = this.identities.get(instanceId);
        if (identity) {
          if (identity.source === 'discovery') {
            // Ephemeral discovered agents can be retired
            this.identities.delete(instanceId);
            changed = true;
          } else {
            // Managed ade-cli / manual agents unbind PID so PID reuse won't inherit stale identity
            if (identity.processId === pid) {
              identity.processId = 0;
              changed = true;
            }
          }
        }
      }
    }

    if (changed) {
      this.save();
    }
  }

  /**
   * Lists all identities.
   */
  public list(options: { activeOnly?: boolean; runningPids?: Set<number> } = {}): ADEAgentIdentity[] {
    const all = [...this.identities.values()];
    if (options.activeOnly) {
      return all.filter((item) => {
        if (item.processId <= 0) return false;
        if (options.runningPids && !options.runningPids.has(item.processId)) return false;
        return true;
      });
    }
    return all;
  }

  /**
   * Returns list of supported standard departments and roles.
   */
  public getMetadataSchema(): {
    departments: readonly string[];
    roles: readonly string[];
  } {
    return {
      departments: STANDARD_DEPARTMENTS,
      roles: STANDARD_ROLES,
    };
  }
}
