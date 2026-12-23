/**
 * ADE Headquarters Database Schema (Phase 5)
 *
 * Full DDL script for normalized, relational SQLite persistence.
 * Versioned via schema_migrations table.
 */

export const SCHEMA_VERSION = 7;

export const INITIAL_SCHEMA_SQL = `
-- Schema Migrations Tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- ============================================================================
-- 1. AGENT MANAGEMENT
-- ============================================================================

CREATE TABLE IF NOT EXISTS departments (
  name TEXT PRIMARY KEY,
  color TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS agents (
  agent_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  department TEXT NOT NULL REFERENCES departments(name) ON UPDATE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_instances (
  instance_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  runtime TEXT NOT NULL,
  process_id INTEGER NOT NULL,
  parent_process_id INTEGER,
  profile_label TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0,
  runtime_profile_id TEXT,
  workspace_path TEXT,
  project_name TEXT,
  registered_at TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  source TEXT NOT NULL DEFAULT 'discovery'
);

CREATE INDEX IF NOT EXISTS idx_agent_instances_agent ON agent_instances(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_instances_status ON agent_instances(status);

-- ============================================================================
-- 2. TASK MANAGEMENT
-- ============================================================================

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  assigned_agent_id TEXT,
  assigned_instance_id TEXT,
  assigned_pid INTEGER,
  required_runtime TEXT,
  required_department TEXT,
  required_role TEXT,
  workspace_path TEXT,
  project_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  duration_ms INTEGER,
  created_by TEXT NOT NULL DEFAULT 'user',
  requires_approval INTEGER NOT NULL DEFAULT 0,
  approval_id TEXT,
  parent_task_id TEXT,
  delegation_depth INTEGER NOT NULL DEFAULT 0,
  dispatch_mode TEXT NOT NULL DEFAULT 'automatic',
  assignment_reason TEXT,
  execution_command TEXT,
  result_summary TEXT,
  error_summary TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  worker_pid INTEGER,
  resident_pid INTEGER,
  current_execution_id TEXT,
  execution_profile_id TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0,
  required_runtime_profile_id TEXT,
  bound_runtime_profile_id TEXT,
  routing_decision_rationale TEXT,
  os_user_context_id TEXT,
  runner_endpoint TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_agent ON tasks(assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_department ON tasks(required_department);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  dependency_task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, dependency_task_id)
);

CREATE INDEX IF NOT EXISTS idx_task_deps_dep ON task_dependencies(dependency_task_id);

CREATE TABLE IF NOT EXISTS task_approvals (
  approval_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  action_type TEXT NOT NULL,
  action_details TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  status TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_task_approvals_task ON task_approvals(task_id);
CREATE INDEX IF NOT EXISTS idx_task_approvals_status ON task_approvals(status);

-- ============================================================================
-- 3. EXECUTION MANAGEMENT
-- ============================================================================

CREATE TABLE IF NOT EXISTS executions (
  execution_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  resident_pid INTEGER,
  worker_pid INTEGER,
  execution_profile_id TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0,
  runtime TEXT NOT NULL,
  workspace_path TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  duration_ms INTEGER,
  exit_code INTEGER,
  status TEXT NOT NULL,
  execution_command TEXT,
  result_summary TEXT,
  error_summary TEXT,
  bound_runtime_profile_id TEXT,
  runner_endpoint TEXT,
  os_user_context_id TEXT,
  mission_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_executions_task ON executions(task_id);
CREATE INDEX IF NOT EXISTS idx_executions_agent ON executions(agent_id);
CREATE INDEX IF NOT EXISTS idx_executions_started_at ON executions(started_at);
CREATE INDEX IF NOT EXISTS idx_executions_status ON executions(status);

CREATE TABLE IF NOT EXISTS execution_artifacts (
  artifact_id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL REFERENCES executions(execution_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  artifact_path TEXT NOT NULL,
  artifact_name TEXT NOT NULL,
  size_bytes INTEGER,
  sha256 TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exec_artifacts_task ON execution_artifacts(task_id);
CREATE INDEX IF NOT EXISTS idx_exec_artifacts_exec ON execution_artifacts(execution_id);

-- ============================================================================
-- 4. COLLABORATION (MESSAGING & HANDOFFS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS messages (
  message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_agent_id TEXT NOT NULL,
  sender_agent_name TEXT NOT NULL,
  recipient_agent_id TEXT,
  recipient_agent_name TEXT,
  recipient_team TEXT,
  parent_message_id TEXT,
  task_id TEXT,
  parent_task_id TEXT,
  message_type TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  status TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_agent_id);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_agent_id);
CREATE INDEX IF NOT EXISTS idx_messages_task ON messages(task_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);

CREATE TABLE IF NOT EXISTS message_artifact_refs (
  message_id TEXT NOT NULL REFERENCES messages(message_id) ON DELETE CASCADE,
  artifact_reference TEXT NOT NULL,
  PRIMARY KEY (message_id, artifact_reference)
);

CREATE TABLE IF NOT EXISTS handoffs (
  handoff_id TEXT PRIMARY KEY,
  current_task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  parent_task_id TEXT,
  source_agent_id TEXT NOT NULL,
  source_agent_name TEXT,
  destination_agent_id TEXT NOT NULL,
  destination_agent_name TEXT,
  objective TEXT,
  completed_work TEXT NOT NULL,
  remaining_work TEXT NOT NULL,
  workspace_path TEXT,
  status TEXT NOT NULL,
  handoff_timestamp TEXT NOT NULL,
  accepted_at TEXT,
  rejected_at TEXT,
  rejection_reason TEXT,
  expected_deliverable TEXT
);

CREATE INDEX IF NOT EXISTS idx_handoffs_task ON handoffs(current_task_id);
CREATE INDEX IF NOT EXISTS idx_handoffs_source ON handoffs(source_agent_id);
CREATE INDEX IF NOT EXISTS idx_handoffs_dest ON handoffs(destination_agent_id);

CREATE TABLE IF NOT EXISTS handoff_constraints (
  handoff_id TEXT NOT NULL REFERENCES handoffs(handoff_id) ON DELETE CASCADE,
  constraint_text TEXT NOT NULL,
  PRIMARY KEY (handoff_id, constraint_text)
);

CREATE TABLE IF NOT EXISTS handoff_artifact_paths (
  handoff_id TEXT NOT NULL REFERENCES handoffs(handoff_id) ON DELETE CASCADE,
  artifact_path TEXT NOT NULL,
  PRIMARY KEY (handoff_id, artifact_path)
);

-- ============================================================================
-- 5. KNOWLEDGE MANAGEMENT (SHARED MEMORY)
-- ============================================================================

CREATE TABLE IF NOT EXISTS memories (
  memory_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  owner_agent_id TEXT,
  owner_agent_name TEXT,
  department TEXT,
  project_name TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  content_reference TEXT,
  source_task_id TEXT,
  source_message_id TEXT,
  is_hypothesis INTEGER NOT NULL DEFAULT 0,
  confidence REAL,
  approval_status TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope);
CREATE INDEX IF NOT EXISTS idx_memories_status ON memories(approval_status);
CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project_name);
CREATE INDEX IF NOT EXISTS idx_memories_owner ON memories(owner_agent_id);

CREATE TABLE IF NOT EXISTS memory_tags (
  memory_id TEXT NOT NULL REFERENCES memories(memory_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (memory_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_memory_tags_tag ON memory_tags(tag);

-- ============================================================================
-- 6. QUALITY MANAGEMENT (PEER REVIEWS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS reviews (
  review_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  reviewer_agent_id TEXT NOT NULL,
  reviewer_agent_name TEXT NOT NULL,
  author_agent_id TEXT NOT NULL,
  author_agent_name TEXT NOT NULL,
  verdict TEXT NOT NULL,
  summary TEXT NOT NULL,
  follow_up_task_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reviews_task ON reviews(task_id);
CREATE INDEX IF NOT EXISTS idx_reviews_author ON reviews(author_agent_id);
CREATE INDEX IF NOT EXISTS idx_reviews_reviewer ON reviews(reviewer_agent_id);

CREATE TABLE IF NOT EXISTS review_findings (
  finding_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews(review_id) ON DELETE CASCADE,
  title TEXT,
  severity TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT,
  recommendation TEXT,
  artifact_reference TEXT
);

CREATE INDEX IF NOT EXISTS idx_review_findings_review ON review_findings(review_id);

CREATE TABLE IF NOT EXISTS review_artifact_refs (
  review_id TEXT NOT NULL REFERENCES reviews(review_id) ON DELETE CASCADE,
  artifact_reference TEXT NOT NULL,
  PRIMARY KEY (review_id, artifact_reference)
);

-- ============================================================================
-- 7. HISTORICAL TELEMETRY & AUDIT LOGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS telemetry_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  agent_id TEXT,
  instance_id TEXT,
  resident_pid INTEGER,
  worker_pid INTEGER,
  execution_id TEXT,
  task_id TEXT,
  runtime TEXT,
  profile_label TEXT,
  workspace_path TEXT,
  tool_name TEXT,
  status TEXT,
  duration_ms INTEGER,
  exit_code INTEGER,
  metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_telemetry_type ON telemetry_events(event_type);
CREATE INDEX IF NOT EXISTS idx_telemetry_agent ON telemetry_events(agent_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_task ON telemetry_events(task_id);

CREATE TABLE IF NOT EXISTS audit_events (
  audit_id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_events(target_type, target_id);
`;

/* eslint-disable pixel-agents/no-inline-colors */
export const SEED_DEPARTMENTS_SQL = `
INSERT OR IGNORE INTO departments (name, color, description) VALUES
  ('Executive / Orchestration', '#F59E0B', 'Strategic orchestration, coordination, and administrative sign-off'),
  ('Software Engineering', '#3B82F6', 'Core application development, architecture implementation, and bug fixes'),
  ('Research & Analysis', '#8B5CF6', 'Deep codebase investigations, literature analysis, and technical benchmarks'),
  ('UI/UX Design', '#EC4899', 'Pixel-art design, webview user experience, and interactive components'),
  ('Data Science', '#14B8A6', 'Telemetry processing, statistical metrics, and predictive evaluation'),
  ('Quality Assurance', '#10B981', 'Automated testing, regression suites, and end-to-end acceptance checks'),
  ('Security', '#EF4444', 'Security auditing, sandbox verification, credential governance, and CVE reviews'),
  ('DevOps / Infrastructure', '#F97316', 'Deployment pipelines, service daemons, and system-level operations'),
  ('General Operations', '#6B7280', 'Task tracking, housekeeping, resource monitoring, and team scheduling');
`;

export const SCHEMA_V2_SQL = `
-- ============================================================================
-- 8. RUNTIME PROFILES & MULTI-ACCOUNT ISOLATION (Phase 6A)
-- ============================================================================

CREATE TABLE IF NOT EXISTS runtime_profiles (
  runtime_profile_id TEXT PRIMARY KEY,
  display_label TEXT NOT NULL,
  provider TEXT NOT NULL,
  authentication_method TEXT NOT NULL,
  isolation_method TEXT NOT NULL,
  os_user_context_id TEXT,
  executable_path TEXT,
  runner_endpoint TEXT,
  runner_auth_token TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  verification_method TEXT,
  verified_account_identity TEXT,
  last_verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'offline',
  allowed_workspace_paths TEXT,
  associated_agent_ids TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runtime_profiles_status ON runtime_profiles(status);
CREATE INDEX IF NOT EXISTS idx_runtime_profiles_verif ON runtime_profiles(verification_status);

INSERT OR IGNORE INTO runtime_profiles (
  runtime_profile_id, display_label, provider, authentication_method, isolation_method,
  os_user_context_id, executable_path, verification_status, verification_method,
  verified_account_identity, last_verified_at, status, allowed_workspace_paths,
  associated_agent_ids, created_at, updated_at
) VALUES (
  'profile-host-default',
  'Host Default (Account Production Alpha)',
  'antigravity',
  'google-oauth',
  'single-host',
  'gilberto-pc\\berto',
  'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe',
  'verified',
  'windows-credential-manager (LegacyGeneric:target=gemini:antigravity)',
  'host-operator@example.com',
  datetime('now'),
  'online',
  '["C:\\\\Users\\\\berto\\\\Downloads\\\\Portofolio\\\\ADE CLI","C:\\\\Users\\\\berto\\\\Downloads\\\\Portofolio\\\\ADE\\\\sandbox"]',
  '["Atlas Supreme","Athena","Apollo"]',
  datetime('now'),
  datetime('now')
);

INSERT OR IGNORE INTO runtime_profiles (
  runtime_profile_id, display_label, provider, authentication_method, isolation_method,
  os_user_context_id, executable_path, verification_status, verification_method,
  verified_account_identity, last_verified_at, status, allowed_workspace_paths,
  associated_agent_ids, created_at, updated_at
) VALUES (
  'profile-research-isolated',
  'Secondary Isolated Runner (Research)',
  'antigravity',
  'google-oauth',
  'windows-user',
  'gilberto-pc\\ade-research-runner',
  NULL,
  'unverified',
  'pending-independent-runner-registration',
  NULL,
  NULL,
  'offline',
  '["C:\\\\Users\\\\berto\\\\Downloads\\\\Portofolio\\\\ADE CLI\\\\scratch"]',
  '["Athena"]',
  datetime('now'),
  datetime('now')
);

INSERT OR IGNORE INTO runtime_profiles (
  runtime_profile_id, display_label, provider, authentication_method, isolation_method,
  os_user_context_id, executable_path, verification_status, verification_method,
  verified_account_identity, last_verified_at, status, allowed_workspace_paths,
  associated_agent_ids, created_at, updated_at
) VALUES (
  'profile-api-gemini',
  'Gemini Enterprise API Key Runtime',
  'antigravity',
  'gemini-api-key',
  'process-environment',
  'gilberto-pc\\berto',
  'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe',
  'unverified',
  'environment-api-key',
  NULL,
  NULL,
  'offline',
  '["C:\\\\Users\\\\berto\\\\Downloads\\\\Portofolio\\\\ADE CLI\\\\scratch"]',
  '["Goose"]',
  datetime('now'),
  datetime('now')
);
`;

export const SCHEMA_V4_SQL = `
-- ============================================================================
-- 9. CANONICAL AGENT DIRECTORY & SEAT PERSISTENCE (Phase 6A.6)
-- ============================================================================

INSERT INTO agents (agent_id, role, department, seat_id, palette, hue_shift, created_at, updated_at) VALUES
  ('Atlas Supreme', 'Chief AI Architect', 'Executive / Orchestration', 'seat-1', 0, 0, datetime('now'), datetime('now')),
  ('Athena', 'Research Analyst', 'Research & Analysis', 'seat-2', 1, 0, datetime('now'), datetime('now')),
  ('Apollo', 'Security Auditor', 'Security', 'seat-3', 2, 0, datetime('now'), datetime('now')),
  ('Goose', 'Autonomous Agent', 'Software Engineering', 'seat-4', 3, 0, datetime('now'), datetime('now'))
ON CONFLICT(agent_id) DO UPDATE SET
  role = excluded.role,
  department = excluded.department,
  seat_id = COALESCE(agents.seat_id, excluded.seat_id),
  palette = COALESCE(agents.palette, excluded.palette),
  hue_shift = COALESCE(agents.hue_shift, excluded.hue_shift),
  updated_at = datetime('now');
`;

export const SCHEMA_V5_SQL = `
-- ============================================================================
-- 10. AGENT CAPABILITY & SKILL REGISTRY (Phase 6B.1)
-- ============================================================================

CREATE TABLE IF NOT EXISTS agent_capabilities (
  capability_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  capability_key TEXT NOT NULL,
  capability_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  declared_proficiency TEXT NOT NULL DEFAULT 'intermediate',
  evidence_based_proficiency TEXT NOT NULL DEFAULT 'unrated',
  verification_state TEXT NOT NULL DEFAULT 'declared',
  evidence_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  metadata_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (agent_id, capability_key)
);

CREATE INDEX IF NOT EXISTS idx_agent_capabilities_agent ON agent_capabilities(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_capabilities_key ON agent_capabilities(capability_key);
CREATE INDEX IF NOT EXISTS idx_agent_capabilities_cat ON agent_capabilities(category);
CREATE INDEX IF NOT EXISTS idx_agent_capabilities_state ON agent_capabilities(verification_state);

CREATE TABLE IF NOT EXISTS skill_execution_history (
  history_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  capability_id TEXT NOT NULL REFERENCES agent_capabilities(capability_id) ON UPDATE CASCADE ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(task_id) ON DELETE SET NULL,
  execution_id TEXT REFERENCES executions(execution_id) ON DELETE SET NULL,
  outcome TEXT NOT NULL,
  review_result TEXT,
  evidence_source TEXT NOT NULL,
  observed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_skill_hist_agent ON skill_execution_history(agent_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_cap ON skill_execution_history(capability_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_task ON skill_execution_history(task_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_exec ON skill_execution_history(execution_id);
`;

export const SEED_CAPABILITIES_SQL = `
-- Canonical Initial Capability Profiles (Declared baseline, not empirically demonstrated)
INSERT OR IGNORE INTO agent_capabilities (
  capability_id, agent_id, capability_key, capability_name, category, description,
  declared_proficiency, evidence_based_proficiency, verification_state, evidence_count, version,
  metadata_json, created_at, updated_at
) VALUES
  -- Atlas Supreme (Executive / Orchestration)
  ('cap-atlas-mission-planning', 'Atlas Supreme', 'mission_planning', 'Mission Planning', 'Orchestration', 'Autonomous decomposition and structuring of high-level missions into executable task DAGs.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-atlas-task-decomposition', 'Atlas Supreme', 'task_decomposition', 'Task Decomposition', 'Orchestration', 'Decomposing complex engineering and operational objectives into atomic subtasks.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-atlas-agent-delegation', 'Atlas Supreme', 'agent_delegation', 'Agent Delegation', 'Orchestration', 'Assigning subtasks to specialized agents based on capability profiles and runtime compatibility.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-atlas-result-synthesis', 'Atlas Supreme', 'result_synthesis', 'Result Synthesis', 'Orchestration', 'Synthesizing multi-agent deliverables, findings, and execution artifacts into unified reports.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-atlas-workflow-orchestration', 'Atlas Supreme', 'workflow_orchestration', 'Workflow Orchestration', 'Orchestration', 'Managing end-to-end multi-agent execution workflows and lifecycle state transitions.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),

  -- Athena (Research & Analysis)
  ('cap-athena-academic-research', 'Athena', 'academic_research', 'Academic Research', 'Research', 'Deep academic, scientific, and technical research across literature and domain databases.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-athena-literature-analysis', 'Athena', 'literature_analysis', 'Literature Analysis', 'Research', 'Systematic review, paper extraction, and comparative analysis of scientific literature.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-athena-data-analysis', 'Athena', 'data_analysis', 'Data Analysis', 'Research', 'Quantitative analysis of datasets, benchmarks, telemetry, and experimental results.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-athena-evidence-synthesis', 'Athena', 'evidence_synthesis', 'Evidence Synthesis', 'Research', 'Aggregating multi-source evidence and structuring empirical findings.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-athena-research-reporting', 'Athena', 'research_reporting', 'Research Reporting', 'Research', 'Authoring comprehensive technical reports, whitepapers, and investigation summaries.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),

  -- Apollo (Security & Quality)
  ('cap-apollo-security-auditing', 'Apollo', 'security_auditing', 'Security Auditing', 'Security', 'Comprehensive security review of codebases, architectures, and execution environments.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-apollo-threat-modeling', 'Apollo', 'threat_modeling', 'Threat Modeling', 'Security', 'Identifying threat vectors, privilege boundaries, and access control vulnerabilities.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-apollo-code-review', 'Apollo', 'code_review', 'Code Review', 'Quality', 'Rigorous static and dynamic code inspection for correctness, reliability, and security.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-apollo-quality-assurance', 'Apollo', 'quality_assurance', 'Quality Assurance', 'Quality', 'Test plan verification, regression suite auditing, and quality gate enforcement.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-apollo-risk-analysis', 'Apollo', 'risk_analysis', 'Risk Analysis', 'Security', 'Evaluating operational and architectural risks in multi-agent workflows.', 'advanced', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),

  -- Goose (Software Engineering)
  ('cap-goose-software-development', 'Goose', 'software_development', 'Software Development', 'Engineering', 'Full-stack code implementation, feature development, and architecture execution.', 'intermediate', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-goose-debugging', 'Goose', 'debugging', 'Debugging', 'Engineering', 'Root-cause investigation and remediation of runtime errors and edge cases.', 'intermediate', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-goose-refactoring', 'Goose', 'refactoring', 'Refactoring', 'Engineering', 'Structural code improvements, modernizing legacy modules, and technical debt reduction.', 'intermediate', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-goose-test-automation', 'Goose', 'test_automation', 'Test Automation', 'Engineering', 'Authoring automated unit, integration, and regression test suites.', 'intermediate', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now')),
  ('cap-goose-implementation', 'Goose', 'implementation', 'Implementation', 'Engineering', 'Translating architectural specifications into robust, production-grade code.', 'intermediate', 'unrated', 'declared', 0, 1, '{}', datetime('now'), datetime('now'));
`;

export const SCHEMA_V6_SQL = `
-- ============================================================================
-- 11. CAPABILITY EVIDENCE GOVERNANCE & LIFECYCLE (Phase 6B.1.2)
-- ============================================================================

CREATE TABLE IF NOT EXISTS skill_execution_history_v6 (
  history_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  capability_id TEXT NOT NULL REFERENCES agent_capabilities(capability_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  task_id TEXT REFERENCES tasks(task_id) ON DELETE SET NULL,
  execution_id TEXT REFERENCES executions(execution_id) ON DELETE SET NULL,
  review_id TEXT REFERENCES reviews(review_id) ON DELETE SET NULL,
  outcome TEXT NOT NULL,
  review_result TEXT,
  evidence_source TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  created_by TEXT,
  observed_at TEXT NOT NULL
);

INSERT OR IGNORE INTO skill_execution_history_v6 (
  history_id, agent_id, capability_id, task_id, execution_id, review_id,
  outcome, review_result, evidence_source, idempotency_key, created_by, observed_at
)
SELECT
  history_id, agent_id, capability_id, task_id, execution_id, NULL,
  outcome, review_result, evidence_source, NULL, 'system', observed_at
FROM skill_execution_history;

DROP TABLE skill_execution_history;

ALTER TABLE skill_execution_history_v6 RENAME TO skill_execution_history;

CREATE INDEX IF NOT EXISTS idx_skill_hist_agent ON skill_execution_history(agent_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_cap ON skill_execution_history(capability_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_task ON skill_execution_history(task_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_exec ON skill_execution_history(execution_id);
CREATE INDEX IF NOT EXISTS idx_skill_hist_review ON skill_execution_history(review_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_hist_idempotency ON skill_execution_history(idempotency_key);
`;

export const SCHEMA_V7_SQL = `
-- ============================================================================
-- 12. DAG ORCHESTRATION METADATA (Phase 6B.2.1)
-- ============================================================================

-- Native Task DAG metadata extensions for multi-stage mission orchestration
-- Extends tasks table without duplicating parent-child hierarchy

ALTER TABLE tasks ADD COLUMN is_mission INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN plan_id TEXT;
ALTER TABLE tasks ADD COLUMN plan_schema_version INTEGER DEFAULT 1;
ALTER TABLE tasks ADD COLUMN dag_stage INTEGER DEFAULT 0;
ALTER TABLE tasks ADD COLUMN topological_depth INTEGER DEFAULT 0;
ALTER TABLE tasks ADD COLUMN dag_state TEXT DEFAULT 'planning';
ALTER TABLE tasks ADD COLUMN dag_manifest_json TEXT DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN mission_budget_tokens INTEGER DEFAULT 100000;
ALTER TABLE tasks ADD COLUMN mission_deadline TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_is_mission ON tasks(is_mission);
CREATE INDEX IF NOT EXISTS idx_tasks_dag_state ON tasks(dag_state);
CREATE INDEX IF NOT EXISTS idx_tasks_plan_id ON tasks(plan_id);
`;


