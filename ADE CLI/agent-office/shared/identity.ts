/**
 * ADE Agent Identity & Department Contract (Phase 2)
 *
 * Defines the shared contract for agent identities, multi-account metadata,
 * and department classifications between ADE CLI and Agent Office.
 */

export type AgentRuntime =
  | 'antigravity'
  | 'goose'
  | 'codex'
  | 'claude'
  | 'opencode'
  | 'grok'
  | 'other';

export type RegistrationSource = 'ade-cli' | 'manual' | 'discovery';

export interface ADEAgentIdentity {
  schemaVersion: number;

  /** Stable identifier for the agent instance that persists across restarts */
  instanceId: string;

  /** Display name (e.g. "Atlas", "Athena", "Apollo") */
  agentName: string;

  /** Underlying runtime provider */
  runtime: AgentRuntime;

  /** Current OS Process ID */
  processId: number;

  /** Parent Process ID if spawned by an orchestrator */
  parentProcessId?: number;

  /** Functional role within the team (e.g. "Lead Architect", "Implementer") */
  role: string;

  /** Department assignment (e.g. "Software Engineering", "Security") */
  department: string;

  /** Safe display-only multi-account profile label (e.g. "Account A", "Personal", "Work") */
  profileLabel?: string;

  /** Sanitized workspace path */
  workspacePath?: string;

  /** Project / workspace display name */
  projectName?: string;

  /** Active session / conversation identifier */
  sessionId?: string;

  /** Bound or registered runtime profile ID (e.g. "profile-host-default", "profile-research-isolated") */
  runtimeProfileId?: string;

  /** Registration timestamp (ISO string) */
  registeredAt: string;

  /** Last active heartbeat timestamp (ISO string) */
  lastHeartbeatAt?: string;

  /** Origin of the identity record */
  source: RegistrationSource;

  /** Optional display metadata (strictly non-sensitive) */
  metadata?: Record<string, unknown>;
}

export const CURRENT_SCHEMA_VERSION = 1;

export const STANDARD_DEPARTMENTS = [
  'Executive / Orchestration',
  'Software Engineering',
  'Research & Analysis',
  'UI/UX Design',
  'Data Science',
  'Quality Assurance',
  'Security',
  'DevOps / Infrastructure',
  'General Operations',
] as const;

export type StandardDepartment = (typeof STANDARD_DEPARTMENTS)[number];

export const DEPARTMENT_COLORS: Record<string, string> = {
  'Executive / Orchestration': '#F59E0B', // Amber
  'Software Engineering': '#3B82F6',     // Blue
  'Research & Analysis': '#8B5CF6',      // Purple
  'UI/UX Design': '#EC4899',             // Pink
  'Data Science': '#14B8A6',             // Teal
  'Quality Assurance': '#10B981',        // Emerald
  'Security': '#EF4444',                 // Red
  'DevOps / Infrastructure': '#F97316',  // Orange
  'General Operations': '#6B7280',       // Slate
};

export const DEFAULT_DEPARTMENT = 'Software Engineering';
export const DEFAULT_ROLE = 'Implementation Worker';

export const STANDARD_ROLES = [
  'Lead Architect',
  'Implementation Worker',
  'Code Reviewer',
  'Security Auditor',
  'Research Analyst',
  'UI/UX Specialist',
  'DevOps Engineer',
  'Orchestrator',
  'General Assistant',
] as const;

export type StandardRole = (typeof STANDARD_ROLES)[number];

/**
 * Returns a hex color for any department, using standard palette or deterministic hash.
 */
export function getDepartmentColor(department: string): string {
  if (DEPARTMENT_COLORS[department]) {
    return DEPARTMENT_COLORS[department];
  }
  let hash = 0;
  for (let i = 0; i < department.length; i++) {
    hash = (hash << 5) - hash + department.charCodeAt(i);
    hash |= 0;
  }
  const fallbackHues = ['#06B6D4', '#6366F1', '#D946EF', '#84CC16', '#EAB308'];
  return fallbackHues[Math.abs(hash) % fallbackHues.length];
}

/**
 * Keys prohibited from entering registry metadata to avoid token / credential exposure.
 */
const FORBIDDEN_METADATA_KEYS = [
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'secret',
  'auth',
  'authorization',
  'cookie',
  'cookies',
  'key',
  'apikey',
  'credential',
  'credentials',
  'prompt',
  'transcript',
];

/**
 * Validates an identity candidate against the schema rules.
 */
export function validateIdentity(candidate: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!candidate || typeof candidate !== 'object') {
    return { valid: false, errors: ['Candidate must be an object'] };
  }

  const obj = candidate as Record<string, unknown>;

  if (typeof obj.instanceId !== 'string' || !obj.instanceId.trim()) {
    errors.push('instanceId must be a non-empty string');
  }

  if (typeof obj.agentName !== 'string' || !obj.agentName.trim()) {
    errors.push('agentName must be a non-empty string');
  }

  const validRuntimes = ['antigravity', 'goose', 'codex', 'claude', 'opencode', 'grok', 'other'];
  if (typeof obj.runtime !== 'string' || !validRuntimes.includes(obj.runtime.toLowerCase())) {
    errors.push(`runtime must be one of: ${validRuntimes.join(', ')}`);
  }

  if (typeof obj.processId !== 'number' || !Number.isInteger(obj.processId) || obj.processId <= 0) {
    errors.push('processId must be a positive integer');
  }

  if (typeof obj.role !== 'string' || !obj.role.trim()) {
    errors.push('role must be a non-empty string');
  }

  if (typeof obj.department !== 'string' || !obj.department.trim()) {
    errors.push('department must be a non-empty string');
  }

  const validSources = ['ade-cli', 'manual', 'discovery'];
  if (typeof obj.source !== 'string' || !validSources.includes(obj.source)) {
    errors.push(`source must be one of: ${validSources.join(', ')}`);
  }

  // Security check: ensure no credentials in metadata
  if (obj.metadata && typeof obj.metadata === 'object') {
    const metaKeys = Object.keys(obj.metadata).map((k) => k.toLowerCase());
    for (const forbidden of FORBIDDEN_METADATA_KEYS) {
      if (metaKeys.some((k) => k.includes(forbidden))) {
        errors.push(`Metadata contains prohibited sensitive key matching "${forbidden}"`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Sanitizes an identity record, ensuring no sensitive credentials or tokens are saved.
 */
export function sanitizeIdentity(identity: ADEAgentIdentity): ADEAgentIdentity {
  const cleanMetadata: Record<string, unknown> = {};
  if (identity.metadata && typeof identity.metadata === 'object') {
    for (const [key, value] of Object.entries(identity.metadata)) {
      const lower = key.toLowerCase();
      if (!FORBIDDEN_METADATA_KEYS.some((f) => lower.includes(f))) {
        cleanMetadata[key] = value;
      }
    }
  }

  return {
    schemaVersion: identity.schemaVersion || CURRENT_SCHEMA_VERSION,
    instanceId: String(identity.instanceId).trim(),
    agentName: String(identity.agentName).trim().slice(0, 64),
    runtime: (identity.runtime || 'other').toLowerCase() as AgentRuntime,
    processId: Number(identity.processId),
    parentProcessId: identity.parentProcessId ? Number(identity.parentProcessId) : undefined,
    role: String(identity.role).trim().slice(0, 64),
    department: String(identity.department).trim().slice(0, 64),
    profileLabel: identity.profileLabel ? String(identity.profileLabel).trim().slice(0, 64) : undefined,
    runtimeProfileId: identity.runtimeProfileId ? String(identity.runtimeProfileId).trim().slice(0, 64) : undefined,
    workspacePath: identity.workspacePath ? String(identity.workspacePath).trim() : undefined,
    projectName: identity.projectName ? String(identity.projectName).trim().slice(0, 64) : undefined,
    sessionId: identity.sessionId ? String(identity.sessionId).trim().slice(0, 128) : undefined,
    registeredAt: identity.registeredAt || new Date().toISOString(),
    lastHeartbeatAt: identity.lastHeartbeatAt || new Date().toISOString(),
    source: identity.source || 'discovery',
    metadata: Object.keys(cleanMetadata).length > 0 ? cleanMetadata : undefined,
  };
}
