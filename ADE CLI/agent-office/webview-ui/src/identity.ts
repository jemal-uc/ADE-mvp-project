/**
 * Webview-side Identity contract exports and helpers.
 * Keeps strict type alignment with shared/identity.ts.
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
  instanceId: string;
  agentName: string;
  runtime: AgentRuntime;
  processId: number;
  parentProcessId?: number;
  role: string;
  department: string;
  profileLabel?: string;
  workspacePath?: string;
  projectName?: string;
  sessionId?: string;
  registeredAt: string;
  lastHeartbeatAt?: string;
  source: RegistrationSource;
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
