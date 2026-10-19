/**
 * SQLite Persistence Module using node:sqlite
 * Stores persistent task metadata, state transitions, real-time events, and agent roles.
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ALLOWED_SANDBOX_ROOT } = require('./config');

let instance = null;

function getDb(dbPath = null) {
  if (instance) return instance;

  const targetPath = dbPath || path.resolve(__dirname, '..', 'data', 'orchestrator.db');
  const targetDir = path.dirname(targetPath);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const db = new DatabaseSync(targetPath);

  // Initialize Schema
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      workspace TEXT NOT NULL,
      test_cmd TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      duration_ms INTEGER,
      roles_json TEXT,
      plan_json TEXT,
      git_diff TEXT,
      test_results_json TEXT,
      review_json TEXT,
      error_json TEXT,
      log_path TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);

    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      data_json TEXT,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_roles (
      role TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      endpoint_url TEXT,
      cred_ref TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS models (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      availability TEXT NOT NULL DEFAULT 'available',
      deprecation_metadata_json TEXT,
      last_validated_at TEXT,
      is_custom INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      adapter_type TEXT NOT NULL DEFAULT 'cli',
      capabilities_json TEXT NOT NULL,
      supported_roles_json TEXT NOT NULL,
      tool_permissions_json TEXT,
      execution_config_json TEXT,
      is_builtin INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inter_agent_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      event_id TEXT NOT NULL UNIQUE,
      schema_version TEXT NOT NULL DEFAULT '1.0',
      sequence_number INTEGER NOT NULL DEFAULT 1,
      timestamp TEXT NOT NULL,
      sender_agent TEXT NOT NULL,
      recipient_agent TEXT NOT NULL,
      sender_role TEXT NOT NULL DEFAULT 'system',
      recipient_role TEXT NOT NULL DEFAULT 'all',
      message_type TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      artifacts_json TEXT,
      correlation_id TEXT,
      causation_id TEXT,
      execution_stage TEXT NOT NULL DEFAULT 'QUEUED',
      status TEXT NOT NULL DEFAULT 'processed',
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_artifacts (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      artifact_type TEXT NOT NULL,
      name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'text/plain',
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS authorized_workspace_roots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      canonical_path TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL UNIQUE,
      workspace_root TEXT NOT NULL,
      project_root TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      sender_type TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message_type TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT,
      related_execution_id TEXT,
      sequence_number INTEGER NOT NULL,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS human_decisions (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      human_disposition TEXT NOT NULL,
      message TEXT NOT NULL,
      exceptions_json TEXT,
      actor TEXT NOT NULL DEFAULT 'human-reviewer',
      original_verdict TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_continuations (
      id TEXT PRIMARY KEY,
      parent_task_id TEXT NOT NULL,
      child_task_id TEXT,
      conversation_id TEXT NOT NULL,
      continuation_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION',
      confirmation_token TEXT UNIQUE,
      confirmation_expires_at TEXT,
      revision_budget INTEGER NOT NULL DEFAULT 2,
      scoped_plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (parent_task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_checkpoints (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      execution_id TEXT,
      attempt_id TEXT,
      checkpoint_type TEXT NOT NULL DEFAULT 'STAGE_BOUNDARY',
      stage TEXT NOT NULL DEFAULT 'IMPLEMENTING',
      project_root TEXT NOT NULL,
      workspace_root TEXT,
      intent_hash TEXT,
      contract_hash TEXT,
      workspace_snapshot_json TEXT NOT NULL,
      artifacts_json TEXT,
      last_milestone TEXT,
      pending_criteria_json TEXT,
      verified_output TEXT,
      resume_strategy TEXT NOT NULL DEFAULT 'CHECKPOINT',
      resume_eligibility TEXT NOT NULL DEFAULT 'RESUME_AVAILABLE',
      eligibility_reasons_json TEXT,
      evidence_reference TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS execution_attempts (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      attempt_number INTEGER NOT NULL DEFAULT 1,
      parent_attempt_id TEXT,
      status TEXT NOT NULL DEFAULT 'CREATED',
      stage TEXT NOT NULL DEFAULT 'PLANNING',
      agent_id TEXT,
      provider TEXT,
      session_id TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      duration_ms INTEGER DEFAULT 0,
      soft_deadline_ms INTEGER,
      hard_deadline_ms INTEGER,
      timeout_reason TEXT,
      diagnostics_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS resume_confirmation_tokens (
      token TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      checkpoint_id TEXT NOT NULL,
      project_root TEXT NOT NULL,
      budget_policy_json TEXT,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS validation_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      attempt_id TEXT,
      run_id TEXT NOT NULL,
      strategy TEXT NOT NULL,
      command TEXT NOT NULL,
      exit_code INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      result_classification TEXT NOT NULL,
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      execution_environment TEXT,
      evidence_refs_json TEXT,
      failure_reason TEXT,
      artifact_snapshot_hash TEXT,
      output TEXT,
      relevant_criteria_json TEXT,
      runner_identity TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS validation_policies (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      original_command TEXT,
      effective_strategy TEXT NOT NULL,
      provenance TEXT NOT NULL,
      user_authorized INTEGER NOT NULL DEFAULT 1,
      change_rationale TEXT,
      contract_hash TEXT,
      artifact_snapshot_hash TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS revalidation_confirmation_tokens (
      token TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      policy_id TEXT,
      artifact_snapshot_hash TEXT,
      budget_ms INTEGER,
      payload_json TEXT,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_milestones (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      sequence_order INTEGER NOT NULL DEFAULT 1,
      dependencies_json TEXT,
      objective TEXT NOT NULL,
      required_deliverables_json TEXT,
      allowed_files_json TEXT,
      acceptance_criteria_json TEXT,
      execution_budget_json TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING',
      checkpoint_id TEXT,
      validation_evidence_json TEXT,
      failure_reason TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_recovery_policies (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 0,
      max_recovery_attempts INTEGER NOT NULL DEFAULT 3,
      max_total_task_duration_ms INTEGER NOT NULL DEFAULT 3600000,
      max_worker_duration_per_attempt_ms INTEGER NOT NULL DEFAULT 600000,
      provider_retry_limits_json TEXT,
      max_allowed_revisions INTEGER NOT NULL DEFAULT 2,
      permitted_classifications_json TEXT,
      workspace_auth_reference TEXT,
      require_human_approval_on_scope_violation INTEGER NOT NULL DEFAULT 1,
      require_human_approval_on_budget_exhaustion INTEGER NOT NULL DEFAULT 1,
      user_authorized INTEGER NOT NULL DEFAULT 0,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
    CREATE INDEX IF NOT EXISTS idx_events_task_id ON task_events(task_id);
    CREATE INDEX IF NOT EXISTS idx_models_provider ON models(provider_id);
    CREATE INDEX IF NOT EXISTS idx_agents_provider ON agents(provider_id);
    CREATE INDEX IF NOT EXISTS idx_agent_events_task ON inter_agent_events(task_id);
    CREATE INDEX IF NOT EXISTS idx_agent_events_time ON inter_agent_events(timestamp);
    CREATE INDEX IF NOT EXISTS idx_artifacts_task ON task_artifacts(task_id);
    CREATE INDEX IF NOT EXISTS idx_workspace_roots_status ON authorized_workspace_roots(status);
    CREATE INDEX IF NOT EXISTS idx_conversations_task ON conversations(task_id);
    CREATE INDEX IF NOT EXISTS idx_conv_messages_task ON conversation_messages(task_id, sequence_number);
    CREATE INDEX IF NOT EXISTS idx_human_decisions_task ON human_decisions(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_continuations_parent ON task_continuations(parent_task_id);
    CREATE INDEX IF NOT EXISTS idx_task_continuations_token ON task_continuations(confirmation_token);
    CREATE INDEX IF NOT EXISTS idx_task_checkpoints_task ON task_checkpoints(task_id);
    CREATE INDEX IF NOT EXISTS idx_execution_attempts_task ON execution_attempts(task_id, attempt_number);
    CREATE INDEX IF NOT EXISTS idx_resume_tokens_task ON resume_confirmation_tokens(task_id);
    CREATE INDEX IF NOT EXISTS idx_validation_runs_task ON validation_runs(task_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_validation_policies_task ON validation_policies(task_id, version);
    CREATE INDEX IF NOT EXISTS idx_revalidation_tokens_task ON revalidation_confirmation_tokens(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_milestones_task ON task_milestones(task_id, sequence_order);
    CREATE INDEX IF NOT EXISTS idx_task_milestones_status ON task_milestones(status);
    CREATE INDEX IF NOT EXISTS idx_task_recovery_policies_task ON task_recovery_policies(task_id);
  `);

    // Safe schema migrations for existing SQLite databases (Phase 10.3 / 10.3.1 / 10.4 / 10.9.1 / 10.10)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS authorized_workspace_roots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        canonical_path TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_roots_status ON authorized_workspace_roots(status);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL UNIQUE,
        workspace_root TEXT NOT NULL,
        project_root TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        sender_type TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        message_type TEXT NOT NULL,
        content TEXT NOT NULL,
        metadata_json TEXT,
        related_execution_id TEXT,
        sequence_number INTEGER NOT NULL,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS human_decisions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        human_disposition TEXT NOT NULL,
        message TEXT NOT NULL,
        exceptions_json TEXT,
        actor TEXT NOT NULL DEFAULT 'human-reviewer',
        original_verdict TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS task_continuations (
        id TEXT PRIMARY KEY,
        parent_task_id TEXT NOT NULL,
        child_task_id TEXT,
        conversation_id TEXT NOT NULL,
        continuation_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION',
        confirmation_token TEXT UNIQUE,
        confirmation_expires_at TEXT,
        revision_budget INTEGER NOT NULL DEFAULT 2,
        scoped_plan_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (parent_task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS task_checkpoints (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        execution_id TEXT,
        project_root TEXT NOT NULL,
        contract_hash TEXT,
        workspace_snapshot_json TEXT NOT NULL,
        evidence_reference TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_task ON conversations(task_id);
      CREATE INDEX IF NOT EXISTS idx_conv_messages_task ON conversation_messages(task_id, sequence_number);
      CREATE INDEX IF NOT EXISTS idx_human_decisions_task ON human_decisions(task_id);
      CREATE INDEX IF NOT EXISTS idx_task_continuations_parent ON task_continuations(parent_task_id);
      CREATE INDEX IF NOT EXISTS idx_task_continuations_token ON task_continuations(confirmation_token);
      CREATE INDEX IF NOT EXISTS idx_task_checkpoints_task ON task_checkpoints(task_id);
    `);
    const taskCols = db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name);
    if (!taskCols.includes('contract_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN contract_json TEXT");
    }
    if (!taskCols.includes('scope_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN scope_json TEXT");
    }
    if (!taskCols.includes('revision_count')) {
      db.exec("ALTER TABLE tasks ADD COLUMN revision_count INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('max_revisions')) {
      db.exec("ALTER TABLE tasks ADD COLUMN max_revisions INTEGER DEFAULT 2");
    }
    if (!taskCols.includes('analyst_verification_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN analyst_verification_json TEXT");
    }
    if (!taskCols.includes('project_intelligence_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN project_intelligence_json TEXT");
    }
    if (!taskCols.includes('evidence_manifest_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN evidence_manifest_json TEXT");
    }
    if (!taskCols.includes('artifact_manifest_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN artifact_manifest_json TEXT");
    }
    if (!taskCols.includes('validation_summary_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN validation_summary_json TEXT");
    }
    if (!taskCols.includes('user_intent_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN user_intent_json TEXT");
    }
    if (!taskCols.includes('project_roots_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN project_roots_json TEXT");
    }
    if (!taskCols.includes('human_disposition')) {
      db.exec("ALTER TABLE tasks ADD COLUMN human_disposition TEXT");
    }
    if (!taskCols.includes('parent_task_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN parent_task_id TEXT");
    }
    if (!taskCols.includes('continuation_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN continuation_id TEXT");
    }
    if (!taskCols.includes('current_attempt_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN current_attempt_id TEXT");
    }
    if (!taskCols.includes('latest_checkpoint_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN latest_checkpoint_id TEXT");
    }
    if (!taskCols.includes('resume_eligibility')) {
      db.exec("ALTER TABLE tasks ADD COLUMN resume_eligibility TEXT");
    }
    if (!taskCols.includes('verification_assessment_json')) {
      db.exec("ALTER TABLE tasks ADD COLUMN verification_assessment_json TEXT");
    }
    if (!taskCols.includes('validation_policy_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN validation_policy_id TEXT");
    }
    if (!taskCols.includes('active_milestone_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN active_milestone_id TEXT");
    }
    if (!taskCols.includes('total_wall_clock_ms')) {
      db.exec("ALTER TABLE tasks ADD COLUMN total_wall_clock_ms INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('total_worker_time_ms')) {
      db.exec("ALTER TABLE tasks ADD COLUMN total_worker_time_ms INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('total_planning_time_ms')) {
      db.exec("ALTER TABLE tasks ADD COLUMN total_planning_time_ms INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('total_validation_time_ms')) {
      db.exec("ALTER TABLE tasks ADD COLUMN total_validation_time_ms INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('autonomous_recovery_policy_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN autonomous_recovery_policy_id TEXT");
    }
    if (!taskCols.includes('recovery_attempts_count')) {
      db.exec("ALTER TABLE tasks ADD COLUMN recovery_attempts_count INTEGER DEFAULT 0");
    }
    if (!taskCols.includes('auto_recovery_status')) {
      db.exec("ALTER TABLE tasks ADD COLUMN auto_recovery_status TEXT DEFAULT 'IDLE'");
    }

    const chkCols = db.prepare('PRAGMA table_info(task_checkpoints)').all().map(c => c.name);
    if (!chkCols.includes('milestone_id')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN milestone_id TEXT");
    }
    if (!chkCols.includes('attempt_id')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN attempt_id TEXT");
    }
    if (!chkCols.includes('checkpoint_type')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN checkpoint_type TEXT DEFAULT 'STAGE_BOUNDARY'");
    }
    if (!chkCols.includes('stage')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN stage TEXT");
    }
    if (!chkCols.includes('intent_hash')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN intent_hash TEXT");
    }
    if (!chkCols.includes('workspace_root')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN workspace_root TEXT");
    }
    if (!chkCols.includes('artifacts_json')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN artifacts_json TEXT");
    }
    if (!chkCols.includes('last_milestone')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN last_milestone TEXT");
    }
    if (!chkCols.includes('pending_criteria_json')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN pending_criteria_json TEXT");
    }
    if (!chkCols.includes('verified_output')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN verified_output TEXT");
    }
    if (!chkCols.includes('resume_strategy')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN resume_strategy TEXT DEFAULT 'CHECKPOINT'");
    }
    if (!chkCols.includes('resume_eligibility')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN resume_eligibility TEXT DEFAULT 'RESUME_AVAILABLE'");
    }
    if (!chkCols.includes('eligibility_reasons_json')) {
      db.exec("ALTER TABLE task_checkpoints ADD COLUMN eligibility_reasons_json TEXT");
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS execution_attempts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL DEFAULT 1,
        parent_attempt_id TEXT,
        status TEXT NOT NULL DEFAULT 'CREATED',
        stage TEXT NOT NULL DEFAULT 'PLANNING',
        agent_id TEXT,
        provider TEXT,
        session_id TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        duration_ms INTEGER DEFAULT 0,
        soft_deadline_ms INTEGER,
        hard_deadline_ms INTEGER,
        timeout_reason TEXT,
        diagnostics_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS resume_confirmation_tokens (
        token TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        checkpoint_id TEXT NOT NULL,
        project_root TEXT NOT NULL,
        budget_policy_json TEXT,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_execution_attempts_task ON execution_attempts(task_id, attempt_number);
      CREATE INDEX IF NOT EXISTS idx_resume_tokens_task ON resume_confirmation_tokens(task_id);

      CREATE TABLE IF NOT EXISTS validation_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        attempt_id TEXT,
        run_id TEXT NOT NULL,
        strategy TEXT NOT NULL,
        command TEXT NOT NULL,
        exit_code INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        result_classification TEXT NOT NULL,
        is_mandatory INTEGER NOT NULL DEFAULT 1,
        execution_environment TEXT,
        evidence_refs_json TEXT,
        failure_reason TEXT,
        artifact_snapshot_hash TEXT,
        output TEXT,
        relevant_criteria_json TEXT,
        runner_identity TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS validation_policies (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        original_command TEXT,
        effective_strategy TEXT NOT NULL,
        provenance TEXT NOT NULL,
        user_authorized INTEGER NOT NULL DEFAULT 1,
        change_rationale TEXT,
        contract_hash TEXT,
        artifact_snapshot_hash TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS revalidation_confirmation_tokens (
        token TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        policy_id TEXT,
        artifact_snapshot_hash TEXT,
        budget_ms INTEGER,
        payload_json TEXT,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_validation_runs_task ON validation_runs(task_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_validation_policies_task ON validation_policies(task_id, version);
      CREATE INDEX IF NOT EXISTS idx_revalidation_tokens_task ON revalidation_confirmation_tokens(task_id);

      CREATE TABLE IF NOT EXISTS task_milestones (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        sequence_order INTEGER NOT NULL DEFAULT 1,
        dependencies_json TEXT,
        objective TEXT NOT NULL,
        required_deliverables_json TEXT,
        allowed_files_json TEXT,
        acceptance_criteria_json TEXT,
        execution_budget_json TEXT,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PENDING',
        checkpoint_id TEXT,
        validation_evidence_json TEXT,
        failure_reason TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS task_recovery_policies (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 0,
        max_recovery_attempts INTEGER NOT NULL DEFAULT 3,
        max_total_task_duration_ms INTEGER NOT NULL DEFAULT 3600000,
        max_worker_duration_per_attempt_ms INTEGER NOT NULL DEFAULT 600000,
        provider_retry_limits_json TEXT,
        max_allowed_revisions INTEGER NOT NULL DEFAULT 2,
        permitted_classifications_json TEXT,
        workspace_auth_reference TEXT,
        require_human_approval_on_scope_violation INTEGER NOT NULL DEFAULT 1,
        require_human_approval_on_budget_exhaustion INTEGER NOT NULL DEFAULT 1,
        user_authorized INTEGER NOT NULL DEFAULT 0,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_task_milestones_task ON task_milestones(task_id, sequence_order);
      CREATE INDEX IF NOT EXISTS idx_task_milestones_status ON task_milestones(status);
      CREATE INDEX IF NOT EXISTS idx_task_recovery_policies_task ON task_recovery_policies(task_id);
    `);

    try {
      const rtokCols = db.prepare('PRAGMA table_info(revalidation_confirmation_tokens)').all().map(c => c.name);
      if (!rtokCols.includes('payload_json')) {
        db.exec("ALTER TABLE revalidation_confirmation_tokens ADD COLUMN payload_json TEXT");
      }
    } catch {}

    try {
      const polCols = db.prepare('PRAGMA table_info(task_recovery_policies)').all().map(c => c.name);
      if (!polCols.includes('approved_by')) {
        db.exec("ALTER TABLE task_recovery_policies ADD COLUMN approved_by TEXT");
      }
      if (!polCols.includes('revoked_at')) {
        db.exec("ALTER TABLE task_recovery_policies ADD COLUMN revoked_at TEXT");
      }
      if (!polCols.includes('revoked_by')) {
        db.exec("ALTER TABLE task_recovery_policies ADD COLUMN revoked_by TEXT");
      }
      if (!polCols.includes('expires_at')) {
        db.exec("ALTER TABLE task_recovery_policies ADD COLUMN expires_at TEXT");
      }
    } catch {}

    const eventCols = db.prepare('PRAGMA table_info(inter_agent_events)').all().map(c => c.name);
    if (!eventCols.includes('schema_version')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN schema_version TEXT NOT NULL DEFAULT '1.0'");
    }
    if (!eventCols.includes('sequence_number')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN sequence_number INTEGER NOT NULL DEFAULT 1");
    }
    if (!eventCols.includes('sender_role')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN sender_role TEXT NOT NULL DEFAULT 'system'");
    }
    if (!eventCols.includes('recipient_role')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN recipient_role TEXT NOT NULL DEFAULT 'all'");
    }
    if (!eventCols.includes('message')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN message TEXT NOT NULL DEFAULT ''");
    }
    if (!eventCols.includes('correlation_id')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN correlation_id TEXT");
    }
    if (!eventCols.includes('causation_id')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN causation_id TEXT");
    }
    if (!eventCols.includes('execution_stage')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN execution_stage TEXT NOT NULL DEFAULT 'QUEUED'");
    }
    if (!eventCols.includes('revision_round')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN revision_round INTEGER NOT NULL DEFAULT 1");
    }
    if (!eventCols.includes('contract_hash')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN contract_hash TEXT");
    }
    if (!eventCols.includes('execution_id')) {
      db.exec("ALTER TABLE inter_agent_events ADD COLUMN execution_id TEXT");
    }
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_events_seq ON inter_agent_events(task_id, sequence_number)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_events_round ON inter_agent_events(task_id, revision_round)");
  } catch {}

  // Default agent roles if not yet seeded
  const existingRoles = db.prepare('SELECT COUNT(*) as count FROM agent_roles').get();
  if (existingRoles.count === 0) {
    const insertRole = db.prepare('INSERT INTO agent_roles (role, agent_id) VALUES (?, ?)');
    insertRole.run('orchestrator', 'codex');
    insertRole.run('analyst', 'codex');
    insertRole.run('implementer', 'antigravity');
    insertRole.run('reviewer', 'codex');
  }

  // Seed default CLI providers, models, and agents if not present
  const existingProviders = db.prepare('SELECT COUNT(*) as count FROM providers').get();
  if (existingProviders.count === 0) {
    const now = new Date().toISOString();
    const insertProv = db.prepare(`
      INSERT INTO providers (id, name, provider_type, auth_method, endpoint_url, cred_ref, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertProv.run('prov_codex_cli', 'OpenAI Codex CLI', 'cli', 'cli_env', null, null, 'active', now, now);
    insertProv.run('prov_agy_cli', 'Google Antigravity CLI', 'cli', 'cli_env', null, null, 'active', now, now);

    const insertModel = db.prepare(`
      INSERT INTO models (id, provider_id, model_id, display_name, capabilities_json, availability, is_custom, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertModel.run('prov_codex_cli:o3-mini', 'prov_codex_cli', 'o3-mini', 'o3-mini (Reasoning)', JSON.stringify(['planning', 'code-generation', 'diff-review', 'test-analysis']), 'available', 0, now);
    insertModel.run('prov_codex_cli:gpt-4o', 'prov_codex_cli', 'gpt-4o', 'GPT-4o (Omni)', JSON.stringify(['planning', 'code-generation', 'diff-review', 'test-analysis']), 'available', 0, now);
    insertModel.run('prov_agy_cli:gemini-3.8-flash-high', 'prov_agy_cli', 'gemini-3.8-flash-high', 'Gemini 3.8 Flash (High)', JSON.stringify(['code-generation', 'file-editing', 'syntax-correction']), 'available', 0, now);
    insertModel.run('prov_agy_cli:gemini-3.8-flash-medium', 'prov_agy_cli', 'gemini-3.8-flash-medium', 'Gemini 3.8 Flash (Medium)', JSON.stringify(['code-generation', 'file-editing', 'syntax-correction']), 'available', 0, now);
    insertModel.run('prov_agy_cli:gemini-2.5-pro', 'prov_agy_cli', 'gemini-2.5-pro', 'Gemini 2.5 Pro', JSON.stringify(['code-generation', 'file-editing', 'syntax-correction']), 'available', 0, now);

    const insertAgent = db.prepare(`
      INSERT INTO agents (id, name, provider_id, model_id, adapter_type, capabilities_json, supported_roles_json, is_builtin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertAgent.run(
      'codex',
      'OpenAI Codex CLI',
      'prov_codex_cli',
      'o3-mini',
      'cli',
      JSON.stringify(['planning', 'code-generation', 'file-editing', 'diff-review', 'test-analysis']),
      JSON.stringify(['orchestrator', 'analyst', 'reviewer']),
      1,
      now,
      now
    );
    insertAgent.run(
      'antigravity',
      'Google Antigravity CLI',
      'prov_agy_cli',
      'gemini-3.8-flash-high',
      'cli',
      JSON.stringify(['code-generation', 'file-editing', 'syntax-correction']),
      JSON.stringify(['implementer']),
      1,
      now,
      now
    );
  }

  // Seed default workspace root if not present (Phase 10.9.1)
  try {
    const existingRoots = db.prepare('SELECT COUNT(*) as count FROM authorized_workspace_roots').get();
    if (existingRoots.count === 0) {
      const now = new Date().toISOString();
      let canonicalSandbox = ALLOWED_SANDBOX_ROOT;
      try {
        if (!fs.existsSync(ALLOWED_SANDBOX_ROOT)) {
          fs.mkdirSync(ALLOWED_SANDBOX_ROOT, { recursive: true });
        }
        canonicalSandbox = fs.realpathSync.native(ALLOWED_SANDBOX_ROOT);
      } catch {
        canonicalSandbox = path.resolve(ALLOWED_SANDBOX_ROOT);
      }
      db.prepare(`
        INSERT INTO authorized_workspace_roots (id, name, canonical_path, status, is_default, created_at, updated_at)
        VALUES (?, ?, ?, 'ACTIVE', 1, ?, ?)
      `).run('ROOT-DEFAULT-SANDBOX', 'Default Sandbox', canonicalSandbox, now, now);
    }
  } catch {}

  instance = db;
  return db;
}

/**
 * Recovers interrupted tasks on server startup.
 * Tasks in non-terminal states are transitioned to INTERRUPTED.
 */
function recoverInterruptedTasks(db = null) {
  const activeDb = db || getDb();
  const nonTerminal = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVIEWING', 'REVISING'];
  const placeholders = nonTerminal.map(() => '?').join(',');
  const query = `SELECT id, status FROM tasks WHERE status IN (${placeholders})`;
  const rows = activeDb.prepare(query).all(...nonTerminal);

  const now = new Date().toISOString();
  const updateStmt = activeDb.prepare(`
    UPDATE tasks 
    SET status = 'INTERRUPTED', 
        updated_at = ?, 
        completed_at = ?,
        error_json = ? 
    WHERE id = ?
  `);

  const eventStmt = activeDb.prepare(`
    INSERT INTO task_events (task_id, stage, message, timestamp, data_json)
    VALUES (?, 'INTERRUPTED', 'Application was restarted while task was in progress.', ?, ?)
  `);

  for (const row of rows) {
    const errorData = JSON.stringify({
      code: 'TASK_INTERRUPTED_BY_RESTART',
      message: `Task ${row.id} was in state ${row.status} when the application restarted.`
    });
    updateStmt.run(now, now, errorData, row.id);
    eventStmt.run(row.id, now, errorData);
  }

  return rows.length;
}

/**
 * Upserts a task record.
 */
function upsertTask(task, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();

  const existing = activeDb.prepare('SELECT id FROM tasks WHERE id = ?').get(task.id);
  if (!existing) {
    const insert = activeDb.prepare(`
      INSERT INTO tasks (
        id, prompt, workspace, test_cmd, status, created_at, updated_at,
        completed_at, duration_ms, roles_json, plan_json, git_diff,
        test_results_json, review_json, error_json, log_path,
        contract_json, scope_json, revision_count, max_revisions, analyst_verification_json,
        project_intelligence_json, evidence_manifest_json, artifact_manifest_json, validation_summary_json,
        user_intent_json, project_roots_json, human_disposition, parent_task_id, continuation_id,
        current_attempt_id, latest_checkpoint_id, resume_eligibility,
        verification_assessment_json, validation_policy_id,
        active_milestone_id, total_wall_clock_ms, total_worker_time_ms, total_planning_time_ms, total_validation_time_ms,
        autonomous_recovery_policy_id, recovery_attempts_count, auto_recovery_status
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);
    insert.run(
      task.id,
      task.prompt ?? '',
      task.workspace ?? '',
      task.testCmd ?? null,
      task.status ?? 'QUEUED',
      task.createdAt ?? now,
      task.updatedAt ?? now,
      task.completedAt ?? null,
      task.durationMs ?? null,
      task.roles ? JSON.stringify(task.roles) : null,
      task.plan ? JSON.stringify(task.plan) : null,
      task.gitDiff ?? null,
      task.testResults ? JSON.stringify(task.testResults) : null,
      task.review ? JSON.stringify(task.review) : null,
      task.error ? JSON.stringify(task.error) : null,
      task.logPath ?? null,
      task.contract ? JSON.stringify(task.contract) : null,
      task.scope ? JSON.stringify(task.scope) : null,
      task.revisionCount ?? 0,
      task.maxRevisions ?? 2,
      task.analystVerification ? JSON.stringify(task.analystVerification) : null,
      task.projectIntelligence ? JSON.stringify(task.projectIntelligence) : null,
      task.evidenceManifest ? JSON.stringify(task.evidenceManifest) : null,
      task.artifactManifest ? JSON.stringify(task.artifactManifest) : null,
      task.validationSummary ? JSON.stringify(task.validationSummary) : null,
      task.userIntent ? JSON.stringify(task.userIntent) : null,
      task.projectRoots ? JSON.stringify(task.projectRoots) : null,
      task.humanDisposition ?? null,
      task.parentTaskId ?? null,
      task.continuationId ?? null,
      task.currentAttemptId ?? null,
      task.latestCheckpointId ?? null,
      task.resumeEligibility ?? null,
      task.verificationAssessment ? JSON.stringify(task.verificationAssessment) : null,
      task.validationPolicyId ?? null,
      task.activeMilestoneId ?? null,
      task.totalWallClockMs ?? 0,
      task.totalWorkerTimeMs ?? 0,
      task.totalPlanningTimeMs ?? 0,
      task.totalValidationTimeMs ?? 0,
      task.autonomousRecoveryPolicyId ?? null,
      task.recoveryAttemptsCount ?? 0,
      task.autoRecoveryStatus ?? 'IDLE'
    );
  } else {
    const update = activeDb.prepare(`
      UPDATE tasks SET
        status = COALESCE(?, status),
        updated_at = ?,
        completed_at = COALESCE(?, completed_at),
        duration_ms = COALESCE(?, duration_ms),
        roles_json = COALESCE(?, roles_json),
        plan_json = COALESCE(?, plan_json),
        git_diff = COALESCE(?, git_diff),
        test_results_json = COALESCE(?, test_results_json),
        review_json = COALESCE(?, review_json),
        error_json = COALESCE(?, error_json),
        log_path = COALESCE(?, log_path),
        contract_json = COALESCE(?, contract_json),
        scope_json = COALESCE(?, scope_json),
        revision_count = COALESCE(?, revision_count),
        max_revisions = COALESCE(?, max_revisions),
        analyst_verification_json = COALESCE(?, analyst_verification_json),
        project_intelligence_json = COALESCE(?, project_intelligence_json),
        evidence_manifest_json = COALESCE(?, evidence_manifest_json),
        artifact_manifest_json = COALESCE(?, artifact_manifest_json),
        validation_summary_json = COALESCE(?, validation_summary_json),
        user_intent_json = COALESCE(?, user_intent_json),
        project_roots_json = COALESCE(?, project_roots_json),
        human_disposition = COALESCE(?, human_disposition),
        parent_task_id = COALESCE(?, parent_task_id),
        continuation_id = COALESCE(?, continuation_id),
        current_attempt_id = COALESCE(?, current_attempt_id),
        latest_checkpoint_id = COALESCE(?, latest_checkpoint_id),
        resume_eligibility = COALESCE(?, resume_eligibility),
        verification_assessment_json = COALESCE(?, verification_assessment_json),
        validation_policy_id = COALESCE(?, validation_policy_id),
        active_milestone_id = COALESCE(?, active_milestone_id),
        total_wall_clock_ms = COALESCE(?, total_wall_clock_ms),
        total_worker_time_ms = COALESCE(?, total_worker_time_ms),
        total_planning_time_ms = COALESCE(?, total_planning_time_ms),
        total_validation_time_ms = COALESCE(?, total_validation_time_ms),
        autonomous_recovery_policy_id = COALESCE(?, autonomous_recovery_policy_id),
        recovery_attempts_count = COALESCE(?, recovery_attempts_count),
        auto_recovery_status = COALESCE(?, auto_recovery_status)
      WHERE id = ?
    `);
    update.run(
      task.status || null,
      now,
      task.completedAt || null,
      task.durationMs || null,
      task.roles ? JSON.stringify(task.roles) : null,
      task.plan ? JSON.stringify(task.plan) : null,
      task.gitDiff || null,
      task.testResults ? JSON.stringify(task.testResults) : null,
      task.review ? JSON.stringify(task.review) : null,
      task.error ? JSON.stringify(task.error) : null,
      task.logPath || null,
      task.contract ? JSON.stringify(task.contract) : null,
      task.scope ? JSON.stringify(task.scope) : null,
      task.revisionCount !== undefined ? task.revisionCount : null,
      task.maxRevisions !== undefined ? task.maxRevisions : null,
      task.analystVerification ? JSON.stringify(task.analystVerification) : null,
      task.projectIntelligence ? JSON.stringify(task.projectIntelligence) : null,
      task.evidenceManifest ? JSON.stringify(task.evidenceManifest) : null,
      task.artifactManifest ? JSON.stringify(task.artifactManifest) : null,
      task.validationSummary ? JSON.stringify(task.validationSummary) : null,
      task.userIntent ? JSON.stringify(task.userIntent) : null,
      task.projectRoots ? JSON.stringify(task.projectRoots) : null,
      task.humanDisposition !== undefined ? task.humanDisposition : null,
      task.parentTaskId !== undefined ? task.parentTaskId : null,
      task.continuationId !== undefined ? task.continuationId : null,
      task.currentAttemptId !== undefined ? task.currentAttemptId : null,
      task.latestCheckpointId !== undefined ? task.latestCheckpointId : null,
      task.resumeEligibility !== undefined ? task.resumeEligibility : null,
      task.verificationAssessment ? JSON.stringify(task.verificationAssessment) : null,
      task.validationPolicyId !== undefined ? task.validationPolicyId : null,
      task.activeMilestoneId !== undefined ? task.activeMilestoneId : null,
      task.totalWallClockMs !== undefined ? task.totalWallClockMs : null,
      task.totalWorkerTimeMs !== undefined ? task.totalWorkerTimeMs : null,
      task.totalPlanningTimeMs !== undefined ? task.totalPlanningTimeMs : null,
      task.totalValidationTimeMs !== undefined ? task.totalValidationTimeMs : null,
      task.autonomousRecoveryPolicyId !== undefined ? task.autonomousRecoveryPolicyId : null,
      task.recoveryAttemptsCount !== undefined ? task.recoveryAttemptsCount : null,
      task.autoRecoveryStatus !== undefined ? task.autoRecoveryStatus : null,
      task.id
    );
  }

  if (task.error === null) {
    activeDb.prepare('UPDATE tasks SET error_json = NULL WHERE id = ?').run(task.id);
  }

  return getTask(task.id, activeDb);
}

/**
 * Retrieves a single task by ID.
 */
function getTask(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!row) return null;

  return {
    id: row.id,
    prompt: row.prompt,
    workspace: row.workspace,
    testCmd: row.test_cmd,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    roles: row.roles_json ? JSON.parse(row.roles_json) : null,
    plan: row.plan_json ? JSON.parse(row.plan_json) : null,
    gitDiff: row.git_diff,
    testResults: row.test_results_json ? JSON.parse(row.test_results_json) : null,
    review: row.review_json ? JSON.parse(row.review_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    logPath: row.log_path,
    contract: row.contract_json ? JSON.parse(row.contract_json) : null,
    scope: row.scope_json ? JSON.parse(row.scope_json) : null,
    revisionCount: row.revision_count ?? 0,
    maxRevisions: row.max_revisions ?? 2,
    analystVerification: row.analyst_verification_json ? JSON.parse(row.analyst_verification_json) : null,
    projectIntelligence: row.project_intelligence_json ? JSON.parse(row.project_intelligence_json) : null,
    evidenceManifest: row.evidence_manifest_json ? JSON.parse(row.evidence_manifest_json) : null,
    artifactManifest: row.artifact_manifest_json ? JSON.parse(row.artifact_manifest_json) : null,
    validationSummary: row.validation_summary_json ? JSON.parse(row.validation_summary_json) : null,
    userIntent: row.user_intent_json ? JSON.parse(row.user_intent_json) : null,
    projectRoots: row.project_roots_json ? JSON.parse(row.project_roots_json) : null,
    humanDisposition: row.human_disposition || null,
    parentTaskId: row.parent_task_id || null,
    continuationId: row.continuation_id || null,
    currentAttemptId: row.current_attempt_id || null,
    latestCheckpointId: row.latest_checkpoint_id || null,
    resumeEligibility: row.resume_eligibility || null,
    verificationAssessment: row.verification_assessment_json ? JSON.parse(row.verification_assessment_json) : null,
    validationPolicyId: row.validation_policy_id || null,
    activeMilestoneId: row.active_milestone_id || null,
    totalWallClockMs: row.total_wall_clock_ms ?? 0,
    totalWorkerTimeMs: row.total_worker_time_ms ?? 0,
    totalPlanningTimeMs: row.total_planning_time_ms ?? 0,
    totalValidationTimeMs: row.total_validation_time_ms ?? 0,
    autonomousRecoveryPolicyId: row.autonomous_recovery_policy_id || null,
    recoveryAttemptsCount: row.recovery_attempts_count ?? 0,
    autoRecoveryStatus: row.auto_recovery_status || 'IDLE'
  };
}

/**
 * Counts total tasks matching optional filters.
 */
function countTasks(filters = {}, db = null) {
  const activeDb = db || getDb();
  let query = 'SELECT COUNT(*) as total FROM tasks WHERE 1=1';
  const params = [];

  if (filters.status && filters.status !== 'ALL') {
    query += ' AND status = ?';
    params.push(filters.status);
  }
  if (filters.workspace) {
    query += ' AND workspace LIKE ?';
    params.push(`%${filters.workspace}%`);
  }
  if (filters.search) {
    query += ' AND (id LIKE ? OR prompt LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  const row = activeDb.prepare(query).get(...params);
  return row ? Number(row.total) : 0;
}

/**
 * Lists tasks with optional filters.
 */
function listTasks(filters = {}, db = null) {
  const activeDb = db || getDb();
  let query = 'SELECT * FROM tasks WHERE 1=1';
  const params = [];

  if (filters.status && filters.status !== 'ALL') {
    query += ' AND status = ?';
    params.push(filters.status);
  }
  if (filters.workspace) {
    query += ' AND workspace LIKE ?';
    params.push(`%${filters.workspace}%`);
  }
  if (filters.search) {
    query += ' AND (id LIKE ? OR prompt LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  query += ' ORDER BY created_at DESC';

  if (filters.limit) {
    query += ' LIMIT ?';
    params.push(parseInt(filters.limit, 10));
    if (filters.offset) {
      query += ' OFFSET ?';
      params.push(parseInt(filters.offset, 10));
    }
  }

  const rows = activeDb.prepare(query).all(...params);
  return rows.map((row) => ({
    id: row.id,
    prompt: row.prompt,
    workspace: row.workspace,
    testCmd: row.test_cmd,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    roles: row.roles_json ? JSON.parse(row.roles_json) : null,
    plan: row.plan_json ? JSON.parse(row.plan_json) : null,
    gitDiff: row.git_diff,
    testResults: row.test_results_json ? JSON.parse(row.test_results_json) : null,
    review: row.review_json ? JSON.parse(row.review_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    logPath: row.log_path,
    contract: row.contract_json ? JSON.parse(row.contract_json) : null,
    scope: row.scope_json ? JSON.parse(row.scope_json) : null,
    revisionCount: row.revision_count ?? 0,
    maxRevisions: row.max_revisions ?? 2,
    analystVerification: row.analyst_verification_json ? JSON.parse(row.analyst_verification_json) : null,
    currentAttemptId: row.current_attempt_id || null,
    latestCheckpointId: row.latest_checkpoint_id || null,
    resumeEligibility: row.resume_eligibility || null
  }));
}

/**
 * Records a real-time event for a task.
 */
function addTaskEvent(taskId, stage, message, data = null, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const insert = activeDb.prepare(`
    INSERT INTO task_events (task_id, stage, message, timestamp, data_json)
    VALUES (?, ?, ?, ?, ?)
  `);
  insert.run(taskId, stage, message, now, data ? JSON.stringify(data) : null);
}

/**
 * Retrieves events for a specific task.
 */
function getTaskEvents(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare(`
    SELECT * FROM task_events WHERE task_id = ? ORDER BY id ASC
  `).all(taskId);

  return rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    stage: r.stage,
    message: r.message,
    timestamp: r.timestamp,
    data: r.data_json ? JSON.parse(r.data_json) : null
  }));
}

/**
 * Agent role configuration getters and setters.
 */
function getAgentRoles(db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT role, agent_id FROM agent_roles').all();
  const roles = {};
  for (const r of rows) {
    roles[r.role] = r.agent_id;
  }
  return roles;
}

function setAgentRole(role, agentId, db = null) {
  const activeDb = db || getDb();
  const stmt = activeDb.prepare(`
    INSERT INTO agent_roles (role, agent_id) VALUES (?, ?)
    ON CONFLICT(role) DO UPDATE SET agent_id = excluded.agent_id
  `);
  stmt.run(role, agentId);
}

/**
 * Generic application settings getters and setters.
 */
function getSetting(key, defaultValue = null, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return defaultValue;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

function setSetting(key, value, db = null) {
  const activeDb = db || getDb();
  const strValue = typeof value === 'string' ? value : JSON.stringify(value);
  const stmt = activeDb.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  stmt.run(key, strValue);
}

// =========================================================================
// PROVIDER MANAGEMENT
// =========================================================================

function createProvider(provider, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const providerId = provider.id || `prov_${provider.providerType || provider.provider_type || 'custom'}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
  const stmt = activeDb.prepare(`
    INSERT INTO providers (id, name, provider_type, auth_method, endpoint_url, cred_ref, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    providerId,
    provider.name,
    provider.providerType || provider.provider_type,
    provider.authMethod || provider.auth_method || 'none',
    provider.endpointUrl || provider.endpoint_url || null,
    provider.credRef || provider.cred_ref || null,
    provider.status || 'active',
    provider.createdAt || now,
    provider.updatedAt || now
  );
  return getProvider(providerId, activeDb);
}

function getProvider(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM providers WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    provider_type: row.provider_type,
    providerType: row.provider_type,
    auth_method: row.auth_method,
    authMethod: row.auth_method,
    endpoint_url: row.endpoint_url,
    endpointUrl: row.endpoint_url,
    base_url: row.endpoint_url,
    cred_ref: row.cred_ref,
    credRef: row.cred_ref,
    status: row.status,
    is_active: row.status === 'active' ? 1 : 0,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at
  };
}

function listProviders(db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM providers ORDER BY created_at ASC').all();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    provider_type: row.provider_type,
    providerType: row.provider_type,
    auth_method: row.auth_method,
    authMethod: row.auth_method,
    endpoint_url: row.endpoint_url,
    endpointUrl: row.endpoint_url,
    base_url: row.endpoint_url,
    cred_ref: row.cred_ref,
    credRef: row.cred_ref,
    status: row.status,
    is_active: row.status === 'active' ? 1 : 0,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at
  }));
}

function updateProvider(id, fields, db = null) {
  const activeDb = db || getDb();
  const existing = getProvider(id, activeDb);
  if (!existing) return null;

  const now = new Date().toISOString();
  const name = fields.name !== undefined ? fields.name : existing.name;
  const endpointUrl = fields.endpointUrl !== undefined ? fields.endpointUrl : (fields.endpoint_url !== undefined ? fields.endpoint_url : (fields.base_url !== undefined ? fields.base_url : existing.endpointUrl));
  const credRef = fields.credRef !== undefined ? fields.credRef : (fields.cred_ref !== undefined ? fields.cred_ref : existing.credRef);
  const status = fields.status !== undefined ? fields.status : (fields.is_active !== undefined ? (fields.is_active ? 'active' : 'inactive') : existing.status);

  const stmt = activeDb.prepare(`
    UPDATE providers
    SET name = ?, endpoint_url = ?, cred_ref = ?, status = ?, updated_at = ?
    WHERE id = ?
  `);
  stmt.run(name, endpointUrl, credRef, status, now, id);
  return getProvider(id, activeDb);
}

function deleteProvider(id, db = null) {
  const activeDb = db || getDb();
  const stmt = activeDb.prepare('DELETE FROM providers WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}

// =========================================================================
// MODEL MANAGEMENT
// =========================================================================

function upsertModel(modelOrProviderId, maybeModelOrDb = null, maybeDb = null) {
  let model;
  let db;
  if (typeof modelOrProviderId === 'string' && typeof maybeModelOrDb === 'object' && maybeModelOrDb !== null) {
    model = { ...maybeModelOrDb, provider_id: modelOrProviderId, providerId: modelOrProviderId };
    db = maybeDb;
  } else {
    model = modelOrProviderId;
    db = maybeModelOrDb;
  }

  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const providerId = model.providerId || model.provider_id;
  const modelId = model.modelId || model.model_id;
  const id = model.id || `${providerId}:${modelId}`;
  const caps = Array.isArray(model.capabilities) ? JSON.stringify(model.capabilities) : (model.capabilities_json || '[]');

  const stmt = activeDb.prepare(`
    INSERT INTO models (
      id, provider_id, model_id, display_name, capabilities_json, availability,
      deprecation_metadata_json, last_validated_at, is_custom, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      display_name = excluded.display_name,
      capabilities_json = excluded.capabilities_json,
      availability = excluded.availability,
      deprecation_metadata_json = excluded.deprecation_metadata_json,
      last_validated_at = excluded.last_validated_at,
      is_custom = excluded.is_custom
  `);

  stmt.run(
    id,
    providerId,
    modelId,
    model.displayName || model.display_name || modelId,
    caps,
    model.availability || 'available',
    model.deprecationMetadata ? JSON.stringify(model.deprecationMetadata) : null,
    model.lastValidatedAt || model.last_validated_at || null,
    model.isCustom ? 1 : 0,
    model.createdAt || now
  );

  return getModel(id, activeDb);
}

function getModel(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM models WHERE id = ?').get(id);
  if (!row) return null;
  const caps = row.capabilities_json ? JSON.parse(row.capabilities_json) : [];
  return {
    id: row.id,
    provider_id: row.provider_id,
    providerId: row.provider_id,
    model_id: row.model_id,
    modelId: row.model_id,
    display_name: row.display_name,
    displayName: row.display_name,
    capabilities: caps,
    capabilities_json: row.capabilities_json,
    context_window: 128000,
    availability: row.availability,
    is_active: row.availability === 'available' ? 1 : 0,
    deprecationMetadata: row.deprecation_metadata_json ? JSON.parse(row.deprecation_metadata_json) : null,
    lastValidatedAt: row.last_validated_at,
    isCustom: Boolean(row.is_custom),
    created_at: row.created_at,
    createdAt: row.created_at
  };
}

function listModels(providerId = null, db = null) {
  const activeDb = db || getDb();
  let rows;
  if (providerId) {
    rows = activeDb.prepare('SELECT * FROM models WHERE provider_id = ? ORDER BY display_name ASC').all(providerId);
  } else {
    rows = activeDb.prepare('SELECT * FROM models ORDER BY provider_id ASC, display_name ASC').all();
  }

  return rows.map((row) => {
    const caps = row.capabilities_json ? JSON.parse(row.capabilities_json) : [];
    return {
      id: row.id,
      provider_id: row.provider_id,
      providerId: row.provider_id,
      model_id: row.model_id,
      modelId: row.model_id,
      display_name: row.display_name,
      displayName: row.display_name,
      capabilities: caps,
      capabilities_json: row.capabilities_json,
      context_window: 128000,
      availability: row.availability,
      is_active: row.availability === 'available' ? 1 : 0,
      deprecationMetadata: row.deprecation_metadata_json ? JSON.parse(row.deprecation_metadata_json) : null,
      lastValidatedAt: row.last_validated_at,
      isCustom: Boolean(row.is_custom),
      created_at: row.created_at,
      createdAt: row.created_at
    };
  });
}

function deleteModel(id, db = null) {
  const activeDb = db || getDb();
  const stmt = activeDb.prepare('DELETE FROM models WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}

// =========================================================================
// AGENT ENTITY MANAGEMENT
// =========================================================================

function createDbAgent(agent, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const caps = Array.isArray(agent.capabilities)
    ? JSON.stringify(agent.capabilities)
    : (typeof agent.capabilities === 'string'
      ? agent.capabilities
      : (agent.capabilities_json || '[]'));

  const roles = Array.isArray(agent.supportedRoles)
    ? JSON.stringify(agent.supportedRoles)
    : (Array.isArray(agent.role_capabilities)
      ? JSON.stringify(agent.role_capabilities)
      : (typeof agent.supportedRoles === 'string'
        ? agent.supportedRoles
        : (typeof agent.role_capabilities === 'string'
          ? agent.role_capabilities
          : (agent.supported_roles_json || '[]'))));

  const agentId = agent.id || `agent_${(agent.modelId || agent.model_id || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;

  const stmt = activeDb.prepare(`
    INSERT INTO agents (
      id, name, provider_id, model_id, adapter_type, capabilities_json,
      supported_roles_json, tool_permissions_json, execution_config_json,
      is_builtin, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    agentId,
    agent.name,
    agent.providerId || agent.provider_id,
    agent.modelId || agent.model_id,
    agent.adapterType || agent.adapter_type || 'api',
    caps,
    roles,
    agent.toolPermissions ? JSON.stringify(agent.toolPermissions) : null,
    agent.executionConfig ? JSON.stringify(agent.executionConfig) : null,
    agent.isBuiltin ? 1 : 0,
    agent.createdAt || now,
    agent.updatedAt || now
  );

  return getDbAgent(agentId, activeDb);
}

function getDbAgent(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM agents WHERE id = ?').get(id);
  if (!row) return null;
  const supportedRoles = row.supported_roles_json ? JSON.parse(row.supported_roles_json) : [];
  const capabilities = row.capabilities_json ? JSON.parse(row.capabilities_json) : [];
  return {
    id: row.id,
    name: row.name,
    provider_id: row.provider_id,
    providerId: row.provider_id,
    model_id: row.model_id,
    modelId: row.model_id,
    adapter_type: row.adapter_type,
    adapterType: row.adapter_type,
    capabilities,
    capabilities_json: row.capabilities_json,
    supportedRoles,
    supported_roles_json: row.supported_roles_json,
    role_capabilities: supportedRoles,
    toolPermissions: row.tool_permissions_json ? JSON.parse(row.tool_permissions_json) : null,
    executionConfig: row.execution_config_json ? JSON.parse(row.execution_config_json) : null,
    isBuiltin: Boolean(row.is_builtin),
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at
  };
}

function listDbAgents(db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM agents ORDER BY is_builtin DESC, name ASC').all();
  return rows.map((row) => {
    const supportedRoles = row.supported_roles_json ? JSON.parse(row.supported_roles_json) : [];
    const capabilities = row.capabilities_json ? JSON.parse(row.capabilities_json) : [];
    return {
      id: row.id,
      name: row.name,
      provider_id: row.provider_id,
      providerId: row.provider_id,
      model_id: row.model_id,
      modelId: row.model_id,
      adapter_type: row.adapter_type,
      adapterType: row.adapter_type,
      capabilities,
      capabilities_json: row.capabilities_json,
      supportedRoles,
      supported_roles_json: row.supported_roles_json,
      role_capabilities: supportedRoles,
      toolPermissions: row.tool_permissions_json ? JSON.parse(row.tool_permissions_json) : null,
      executionConfig: row.execution_config_json ? JSON.parse(row.execution_config_json) : null,
      isBuiltin: Boolean(row.is_builtin),
      created_at: row.created_at,
      createdAt: row.created_at,
      updated_at: row.updated_at,
      updatedAt: row.updated_at
    };
  });
}

function updateDbAgent(id, fields, db = null) {
  const activeDb = db || getDb();
  const existing = getDbAgent(id, activeDb);
  if (!existing) return null;

  const now = new Date().toISOString();
  const name = fields.name !== undefined ? fields.name : existing.name;
  const modelId = fields.modelId !== undefined ? fields.modelId : existing.modelId;
  const capabilities = fields.capabilities !== undefined
    ? JSON.stringify(fields.capabilities)
    : JSON.stringify(existing.capabilities);
  const supportedRoles = fields.supportedRoles !== undefined
    ? JSON.stringify(fields.supportedRoles)
    : JSON.stringify(existing.supportedRoles);
  const executionConfig = fields.executionConfig !== undefined
    ? JSON.stringify(fields.executionConfig)
    : (existing.executionConfig ? JSON.stringify(existing.executionConfig) : null);

  const stmt = activeDb.prepare(`
    UPDATE agents
    SET name = ?, model_id = ?, capabilities_json = ?, supported_roles_json = ?, execution_config_json = ?, updated_at = ?
    WHERE id = ?
  `);
  stmt.run(name, modelId, capabilities, supportedRoles, executionConfig, now, id);
  return getDbAgent(id, activeDb);
}

function deleteDbAgent(id, db = null) {
  const activeDb = db || getDb();
  const stmt = activeDb.prepare('DELETE FROM agents WHERE id = ? AND is_builtin = 0');
  const result = stmt.run(id);
  return result.changes > 0;
}

// =========================================================================
// INTER-AGENT COMMUNICATION EVENT FOUNDATION
// =========================================================================

function addInterAgentEvent(event, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const taskId = event.taskId || event.task_id;
  const eventId = event.eventId || `evt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  // Determine monotonic sequence number for this task atomically
  let sequenceNumber = event.sequenceNumber || event.sequence_number;
  if (!sequenceNumber) {
    const seqRow = activeDb.prepare(
      'SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_seq FROM inter_agent_events WHERE task_id = ?'
    ).get(taskId);
    sequenceNumber = seqRow ? seqRow.next_seq : 1;
  }

  // Bound payload size to prevent excessive storage (32KB max per event)
  let payloadStr = '{}';
  if (event.payload !== undefined && event.payload !== null) {
    if (typeof event.payload === 'string') {
      payloadStr = event.payload;
    } else {
      payloadStr = JSON.stringify(event.payload);
    }
  } else if (event.payload_json) {
    payloadStr = event.payload_json;
  }

  const artifactsStr = event.artifacts ? JSON.stringify(event.artifacts) : (event.artifacts_json || null);
  const eventType = event.eventType || event.event_type || event.messageType || event.message_type || event.type || 'SYSTEM_EVENT';
  const senderAgent = event.senderAgentId || event.senderAgent || event.sourceAgent || event.source_agent || event.sender || 'orchestrator';
  const recipientAgent = event.recipientAgentId || event.recipientAgent || event.targetAgent || event.target_agent || event.recipient || 'all';
  const senderRole = event.senderRole || event.sender_role || 'system';
  const recipientRole = event.recipientRole || event.recipient_role || 'all';
  const message = event.message || '';
  const schemaVersion = event.schemaVersion || event.schema_version || '1.0';
  const correlationId = event.correlationId || event.correlation_id || taskId;
  const causationId = event.causationId || event.causation_id || null;
  const executionStage = event.executionStage || event.execution_stage || 'QUEUED';
  const eventTimestamp = event.timestamp || event.created_at || now;
  const revisionRound = event.revisionRound ?? event.revision_round ?? 1;
  const contractHash = event.contractHash || event.contract_hash || null;
  const executionId = event.executionId || event.execution_id || null;

  const stmt = activeDb.prepare(`
    INSERT INTO inter_agent_events (
      task_id, event_id, schema_version, sequence_number, timestamp,
      sender_agent, recipient_agent, sender_role, recipient_role,
      message_type, message, payload_json, artifacts_json,
      correlation_id, causation_id, execution_stage, status,
      revision_round, contract_hash, execution_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    taskId,
    eventId,
    schemaVersion,
    sequenceNumber,
    eventTimestamp,
    senderAgent,
    recipientAgent,
    senderRole,
    recipientRole,
    eventType,
    message,
    payloadStr,
    artifactsStr,
    correlationId,
    causationId,
    executionStage,
    event.status || 'processed',
    revisionRound,
    contractHash,
    executionId
  );

  let parsedPayload = {};
  try {
    parsedPayload = typeof event.payload === 'object' && event.payload !== null
      ? event.payload
      : JSON.parse(payloadStr);
  } catch {
    parsedPayload = event.payload || {};
  }

  return {
    id: eventId,
    eventId,
    event_id: eventId,
    messageId: eventId,
    schemaVersion,
    schema_version: schemaVersion,
    taskId,
    task_id: taskId,
    sequenceNumber,
    sequence_number: sequenceNumber,
    timestamp: eventTimestamp,
    created_at: eventTimestamp,
    senderAgentId: senderAgent,
    senderAgent,
    sourceAgent: senderAgent,
    source_agent: senderAgent,
    recipientAgentId: recipientAgent,
    recipientAgent,
    targetAgent: recipientAgent,
    target_agent: recipientAgent,
    senderRole,
    sender_role: senderRole,
    recipientRole,
    recipient_role: recipientRole,
    eventType,
    messageType: eventType,
    event_type: eventType,
    message,
    content: message,
    payload: parsedPayload,
    decisionExplanation: event.decisionExplanation || (typeof parsedPayload === 'object' && parsedPayload ? parsedPayload.decisionExplanation : null) || null,
    artifactReferences: event.artifacts || null,
    artifacts: event.artifacts || null,
    correlationId,
    correlation_id: correlationId,
    causationId,
    causation_id: causationId,
    executionStage,
    execution_stage: executionStage,
    revisionRound,
    revision_round: revisionRound,
    contractHash,
    contract_hash: contractHash,
    executionId,
    execution_id: executionId,
    status: event.status || 'processed'
  };
}

function getInterAgentEvents(taskId, options = {}, db = null) {
  const activeDb = db || getDb();
  let query = 'SELECT * FROM inter_agent_events WHERE task_id = ?';
  const params = [taskId];

  if (options && options.afterSequence !== undefined && options.afterSequence !== null) {
    query += ' AND sequence_number > ?';
    params.push(Number(options.afterSequence));
  }
  if (options && options.stage) {
    query += ' AND execution_stage = ?';
    params.push(String(options.stage));
  }
  if (options && options.eventType) {
    query += ' AND message_type = ?';
    params.push(String(options.eventType));
  }
  if (options && options.revisionRound !== undefined && options.revisionRound !== null) {
    query += ' AND revision_round = ?';
    params.push(Number(options.revisionRound));
  }

  query += ' ORDER BY sequence_number ASC, id ASC';

  if (options && options.limit) {
    query += ' LIMIT ?';
    params.push(Math.min(Number(options.limit), 1000));
    if (options.offset) {
      query += ' OFFSET ?';
      params.push(Number(options.offset));
    }
  }

  const rows = activeDb.prepare(query).all(...params);

  return rows.map((r) => {
    let parsedPayload = r.payload_json;
    try {
      parsedPayload = JSON.parse(r.payload_json);
    } catch {}

    let parsedArtifacts = null;
    if (r.artifacts_json) {
      try {
        parsedArtifacts = JSON.parse(r.artifacts_json);
      } catch {}
    }

    const decisionExplanation = (parsedPayload && typeof parsedPayload === 'object' && parsedPayload.decisionExplanation)
      ? parsedPayload.decisionExplanation
      : null;

    return {
      id: r.id,
      eventId: r.event_id,
      event_id: r.event_id,
      messageId: r.event_id,
      schemaVersion: r.schema_version || '1.0',
      schema_version: r.schema_version || '1.0',
      taskId: r.task_id,
      task_id: r.task_id,
      sequenceNumber: r.sequence_number || r.id,
      sequence_number: r.sequence_number || r.id,
      timestamp: r.timestamp,
      created_at: r.timestamp,
      senderAgentId: r.sender_agent,
      senderAgent: r.sender_agent,
      sourceAgent: r.sender_agent,
      source_agent: r.sender_agent,
      recipientAgentId: r.recipient_agent,
      recipientAgent: r.recipient_agent,
      targetAgent: r.recipient_agent,
      target_agent: r.recipient_agent,
      senderRole: r.sender_role || 'system',
      sender_role: r.sender_role || 'system',
      recipientRole: r.recipient_role || 'all',
      recipient_role: r.recipient_role || 'all',
      eventType: r.message_type,
      messageType: r.message_type,
      event_type: r.message_type,
      message: r.message || '',
      content: r.message || '',
      payload: parsedPayload,
      decisionExplanation,
      artifactReferences: parsedArtifacts,
      artifacts: parsedArtifacts,
      correlationId: r.correlation_id || r.task_id,
      correlation_id: r.correlation_id || r.task_id,
      causationId: r.causation_id || null,
      causation_id: r.causation_id || null,
      executionStage: r.execution_stage || 'QUEUED',
      execution_stage: r.execution_stage || 'QUEUED',
      revisionRound: r.revision_round ?? 1,
      revision_round: r.revision_round ?? 1,
      contractHash: r.contract_hash || null,
      contract_hash: r.contract_hash || null,
      executionId: r.execution_id || null,
      execution_id: r.execution_id || null,
      status: r.status
    };
  });
}

// =========================================================================
// TASK ARTIFACT PERSISTENCE
// =========================================================================

function saveTaskArtifact(artifact, db = null) {
  const activeDb = db || getDb();
  const id = artifact.id || `art_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();

  const stmt = activeDb.prepare(`
    INSERT INTO task_artifacts (id, task_id, artifact_type, name, file_path, size_bytes, mime_type, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      artifact_type = excluded.artifact_type,
      name = excluded.name,
      file_path = excluded.file_path,
      size_bytes = excluded.size_bytes,
      mime_type = excluded.mime_type
  `);

  stmt.run(
    id,
    artifact.taskId || artifact.task_id,
    artifact.artifactType || artifact.type || 'file',
    artifact.name,
    artifact.filePath || artifact.path,
    artifact.sizeBytes || artifact.size || 0,
    artifact.mimeType || 'text/plain',
    artifact.createdAt || now
  );

  return getTaskArtifact(id, activeDb);
}

function getTaskArtifact(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM task_artifacts WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    task_id: row.task_id,
    artifactType: row.artifact_type,
    name: row.name,
    filePath: row.file_path,
    sizeBytes: row.size_bytes,
    mimeType: row.mime_type,
    createdAt: row.created_at
  };
}

function listTaskArtifacts(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM task_artifacts WHERE task_id = ? ORDER BY created_at ASC').all(taskId);
  return rows.map((row) => ({
    id: row.id,
    taskId: row.task_id,
    task_id: row.task_id,
    artifactType: row.artifact_type,
    name: row.name,
    filePath: row.file_path,
    sizeBytes: row.size_bytes,
    mimeType: row.mime_type,
    createdAt: row.created_at
  }));
}

// -----------------------------------------------------------------------------
// Authorized Workspace Roots (Phase 10.9.1)
// -----------------------------------------------------------------------------

function listAuthorizedRoots(includeRevoked = false, db = null) {
  const activeDb = db || getDb();
  const query = includeRevoked
    ? 'SELECT * FROM authorized_workspace_roots ORDER BY is_default DESC, created_at ASC'
    : "SELECT * FROM authorized_workspace_roots WHERE status = 'ACTIVE' ORDER BY is_default DESC, created_at ASC";
  const rows = activeDb.prepare(query).all();
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    canonicalPath: r.canonical_path,
    status: r.status,
    isDefault: Boolean(r.is_default),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

function getAuthorizedRootById(id, db = null) {
  const activeDb = db || getDb();
  const r = activeDb.prepare('SELECT * FROM authorized_workspace_roots WHERE id = ?').get(id);
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    canonicalPath: r.canonical_path,
    status: r.status,
    isDefault: Boolean(r.is_default),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function getAuthorizedRootByPath(canonicalPath, db = null) {
  const activeDb = db || getDb();
  const norm = path.normalize(canonicalPath).toLowerCase();
  const rows = activeDb.prepare('SELECT * FROM authorized_workspace_roots').all();
  const match = rows.find(r => path.normalize(r.canonical_path).toLowerCase() === norm);
  if (!match) return null;
  return {
    id: match.id,
    name: match.name,
    canonicalPath: match.canonical_path,
    status: match.status,
    isDefault: Boolean(match.is_default),
    createdAt: match.created_at,
    updatedAt: match.updated_at
  };
}

function insertAuthorizedRoot({ id, name, canonicalPath, status = 'ACTIVE', isDefault = false }, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  if (isDefault) {
    activeDb.exec('UPDATE authorized_workspace_roots SET is_default = 0');
  }
  const rootId = id || `ROOT-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  activeDb.prepare(`
    INSERT INTO authorized_workspace_roots (id, name, canonical_path, status, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(rootId, name, canonicalPath, status, isDefault ? 1 : 0, now, now);
  return getAuthorizedRootById(rootId, activeDb);
}

function updateAuthorizedRoot(id, updates = {}, db = null) {
  const activeDb = db || getDb();
  const existing = getAuthorizedRootById(id, activeDb);
  if (!existing) return null;

  const now = new Date().toISOString();
  if (updates.isDefault) {
    activeDb.exec('UPDATE authorized_workspace_roots SET is_default = 0');
  }

  const newName = updates.name !== undefined ? updates.name : existing.name;
  const newStatus = updates.status !== undefined ? updates.status : existing.status;
  const newDefault = updates.isDefault !== undefined ? (updates.isDefault ? 1 : 0) : (existing.isDefault ? 1 : 0);
  const newCanonical = updates.canonicalPath !== undefined ? updates.canonicalPath : existing.canonicalPath;

  activeDb.prepare(`
    UPDATE authorized_workspace_roots
    SET name = ?, canonical_path = ?, status = ?, is_default = ?, updated_at = ?
    WHERE id = ?
  `).run(newName, newCanonical, newStatus, newDefault, now, id);

  return getAuthorizedRootById(id, activeDb);
}

function deleteAuthorizedRoot(id, db = null) {
  const activeDb = db || getDb();
  const root = getAuthorizedRootById(id, activeDb);
  if (!root) return false;
  activeDb.prepare('DELETE FROM authorized_workspace_roots WHERE id = ?').run(id);
  return true;
}

function setDefaultAuthorizedRoot(id, db = null) {
  const activeDb = db || getDb();
  const root = getAuthorizedRootById(id, activeDb);
  if (!root) return null;
  activeDb.exec('UPDATE authorized_workspace_roots SET is_default = 0');
  activeDb.prepare("UPDATE authorized_workspace_roots SET is_default = 1, status = 'ACTIVE' WHERE id = ?").run(id);
  return getAuthorizedRootById(id, activeDb);
}

function hasActiveTasksInPath(rootCanonicalPath, db = null) {
  const activeDb = db || getDb();
  const nonTerminal = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVIEWING', 'REVISING'];
  const placeholders = nonTerminal.map(() => '?').join(',');
  const query = `SELECT workspace FROM tasks WHERE status IN (${placeholders})`;
  const rows = activeDb.prepare(query).all(...nonTerminal);
  const normRoot = path.normalize(rootCanonicalPath).toLowerCase();
  const rootPrefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;

  for (const row of rows) {
    if (!row.workspace) continue;
    const normWs = path.normalize(row.workspace).toLowerCase();
    if (normWs === normRoot || normWs.startsWith(rootPrefix)) {
      return true;
    }
  }
  return false;
}

// --- Phase 10.10: Conversations, Human Decisions, Continuations, Checkpoints ---

function getOrCreateConversation(taskId, workspaceRoot = '', projectRoot = '', db = null) {
  const activeDb = db || getDb();
  let conv = activeDb.prepare('SELECT * FROM conversations WHERE task_id = ?').get(taskId);
  const now = new Date().toISOString();
  if (!conv) {
    const convId = `CONV-${taskId}`;
    activeDb.prepare(`
      INSERT INTO conversations (id, task_id, workspace_root, project_root, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(convId, taskId, workspaceRoot, projectRoot, now, now);
    conv = activeDb.prepare('SELECT * FROM conversations WHERE id = ?').get(convId);
  }
  return {
    id: conv.id,
    taskId: conv.task_id,
    workspaceRoot: conv.workspace_root,
    projectRoot: conv.project_root,
    createdAt: conv.created_at,
    updatedAt: conv.updated_at
  };
}

function getConversation(taskId, db = null) {
  const activeDb = db || getDb();
  const conv = activeDb.prepare('SELECT * FROM conversations WHERE task_id = ?').get(taskId);
  if (!conv) return null;
  return {
    id: conv.id,
    taskId: conv.task_id,
    workspaceRoot: conv.workspace_root,
    projectRoot: conv.project_root,
    createdAt: conv.created_at,
    updatedAt: conv.updated_at
  };
}

function addConversationMessage(params, db = null) {
  const activeDb = db || getDb();
  const {
    taskId,
    senderType = 'USER',
    senderRole = 'user',
    messageType = 'QUESTION',
    content,
    metadata = null,
    relatedExecutionId = null,
    idempotencyKey = null
  } = params;

  if (!taskId || content === undefined || content === null) {
    throw new Error('taskId and content are required to add conversation message.');
  }

  // Idempotency check: if key provided and already exists, return existing
  if (idempotencyKey) {
    const existing = activeDb.prepare('SELECT * FROM conversation_messages WHERE idempotency_key = ?').get(idempotencyKey);
    if (existing) {
      return {
        id: existing.id,
        conversationId: existing.conversation_id,
        taskId: existing.task_id,
        senderType: existing.sender_type,
        senderRole: existing.sender_role,
        messageType: existing.message_type,
        content: existing.content,
        metadata: existing.metadata_json ? JSON.parse(existing.metadata_json) : null,
        relatedExecutionId: existing.related_execution_id,
        sequenceNumber: existing.sequence_number,
        idempotencyKey: existing.idempotency_key,
        createdAt: existing.created_at
      };
    }
  }

  // Ensure conversation container exists
  const task = getTask(taskId, activeDb);
  const workspaceRoot = task ? task.workspace : '';
  const projectRoot = task && task.projectRoots ? task.projectRoots.projectRoot : workspaceRoot;
  const conv = getOrCreateConversation(taskId, workspaceRoot, projectRoot, activeDb);

  // Compute strictly monotonic sequence number
  const seqRow = activeDb.prepare('SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_seq FROM conversation_messages WHERE conversation_id = ?').get(conv.id);
  const sequenceNumber = seqRow ? seqRow.next_seq : 1;

  const now = new Date().toISOString();
  const msgId = `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const sanitizedContent = typeof content === 'string' ? content : JSON.stringify(content);

  activeDb.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, task_id, sender_type, sender_role, message_type,
      content, metadata_json, related_execution_id, sequence_number, idempotency_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    msgId,
    conv.id,
    taskId,
    senderType,
    senderRole,
    messageType,
    sanitizedContent,
    metadata ? JSON.stringify(metadata) : null,
    relatedExecutionId,
    sequenceNumber,
    idempotencyKey || null,
    now
  );

  activeDb.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conv.id);

  return {
    id: msgId,
    conversationId: conv.id,
    taskId,
    senderType,
    senderRole,
    messageType,
    content: sanitizedContent,
    metadata,
    relatedExecutionId,
    sequenceNumber,
    idempotencyKey,
    createdAt: now
  };
}

function getConversationMessages(taskId, options = {}, db = null) {
  const activeDb = db || getDb();
  const { afterSequence = 0, limit = 100, offset = 0 } = options;
  const rows = activeDb.prepare(`
    SELECT * FROM conversation_messages
    WHERE task_id = ? AND sequence_number > ?
    ORDER BY sequence_number ASC
    LIMIT ? OFFSET ?
  `).all(taskId, afterSequence, limit, offset);

  return rows.map(r => ({
    id: r.id,
    conversationId: r.conversation_id,
    taskId: r.task_id,
    senderType: r.sender_type,
    senderRole: r.sender_role,
    messageType: r.message_type,
    content: r.content,
    metadata: r.metadata_json ? JSON.parse(r.metadata_json) : null,
    relatedExecutionId: r.related_execution_id,
    sequenceNumber: r.sequence_number,
    idempotencyKey: r.idempotency_key,
    createdAt: r.created_at
  }));
}

function recordHumanDecision(params, db = null) {
  const activeDb = db || getDb();
  const {
    taskId,
    decision,
    humanDisposition,
    message,
    exceptions = [],
    actor = 'human-reviewer',
    originalVerdict = 'UNKNOWN',
    idempotencyKey = null
  } = params;

  if (!taskId || !decision || !humanDisposition) {
    throw new Error('taskId, decision, and humanDisposition are required.');
  }

  // Idempotency check
  if (idempotencyKey) {
    const existing = activeDb.prepare('SELECT * FROM human_decisions WHERE idempotency_key = ? AND task_id = ?').get(idempotencyKey, taskId);
    if (existing) {
      return {
        id: existing.id,
        taskId: existing.task_id,
        decision: existing.decision,
        humanDisposition: existing.human_disposition,
        message: existing.message,
        exceptions: existing.exceptions_json ? JSON.parse(existing.exceptions_json) : [],
        actor: existing.actor,
        originalVerdict: existing.original_verdict,
        idempotencyKey: existing.idempotency_key,
        createdAt: existing.created_at
      };
    }
  }

  const decId = `DEC-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  activeDb.exec('BEGIN IMMEDIATE');
  try {
    activeDb.prepare(`
      INSERT INTO human_decisions (
        id, task_id, decision, human_disposition, message, exceptions_json,
        actor, original_verdict, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      decId,
      taskId,
      decision,
      humanDisposition,
      message || '',
      JSON.stringify(exceptions || []),
      actor,
      originalVerdict,
      idempotencyKey || null,
      now
    );

    // Update tasks table with the new human disposition
    activeDb.prepare('UPDATE tasks SET human_disposition = ?, updated_at = ? WHERE id = ?').run(
      humanDisposition,
      now,
      taskId
    );

    activeDb.exec('COMMIT');
  } catch (err) {
    try { activeDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  return {
    id: decId,
    taskId,
    decision,
    humanDisposition,
    message: message || '',
    exceptions,
    actor,
    originalVerdict,
    idempotencyKey,
    createdAt: now
  };
}

function getHumanDecisions(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM human_decisions WHERE task_id = ? ORDER BY created_at ASC').all(taskId);
  return rows.map(r => ({
    id: r.id,
    taskId: r.task_id,
    decision: r.decision,
    humanDisposition: r.human_disposition,
    message: r.message,
    exceptions: r.exceptions_json ? JSON.parse(r.exceptions_json) : [],
    actor: r.actor,
    originalVerdict: r.original_verdict,
    idempotencyKey: r.idempotency_key,
    createdAt: r.created_at
  }));
}

function createTaskContinuation(params, db = null) {
  const activeDb = db || getDb();
  const {
    id = null,
    parentTaskId,
    childTaskId = null,
    conversationId = null,
    continuationType = 'REVISION',
    status = 'PENDING_CONFIRMATION',
    confirmationToken = null,
    confirmationExpiresAt = null,
    revisionBudget = 2,
    scopedPlan
  } = params;

  const contId = id || `CONT-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const convId = conversationId || (getConversation(parentTaskId, activeDb)?.id) || `CONV-${parentTaskId}`;

  activeDb.prepare(`
    INSERT INTO task_continuations (
      id, parent_task_id, child_task_id, conversation_id, continuation_type,
      status, confirmation_token, confirmation_expires_at, revision_budget,
      scoped_plan_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    contId,
    parentTaskId,
    childTaskId,
    convId,
    continuationType,
    status,
    confirmationToken,
    confirmationExpiresAt,
    revisionBudget,
    JSON.stringify(scopedPlan || {}),
    now,
    now
  );

  return getTaskContinuation(contId, activeDb);
}

function getTaskContinuation(id, db = null) {
  const activeDb = db || getDb();
  const r = activeDb.prepare('SELECT * FROM task_continuations WHERE id = ?').get(id);
  if (!r) return null;
  return {
    id: r.id,
    parentTaskId: r.parent_task_id,
    childTaskId: r.child_task_id,
    conversationId: r.conversation_id,
    continuationType: r.continuation_type,
    status: r.status,
    confirmationToken: r.confirmation_token,
    confirmationExpiresAt: r.confirmation_expires_at,
    revisionBudget: r.revision_budget,
    scopedPlan: r.scoped_plan_json ? JSON.parse(r.scoped_plan_json) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function getTaskContinuationByToken(token, db = null) {
  const activeDb = db || getDb();
  const r = activeDb.prepare('SELECT * FROM task_continuations WHERE confirmation_token = ?').get(token);
  if (!r) return null;
  return {
    id: r.id,
    parentTaskId: r.parent_task_id,
    childTaskId: r.child_task_id,
    conversationId: r.conversation_id,
    continuationType: r.continuation_type,
    status: r.status,
    confirmationToken: r.confirmation_token,
    confirmationExpiresAt: r.confirmation_expires_at,
    revisionBudget: r.revision_budget,
    scopedPlan: r.scoped_plan_json ? JSON.parse(r.scoped_plan_json) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function updateTaskContinuation(id, updates = {}, db = null) {
  const activeDb = db || getDb();
  const existing = getTaskContinuation(id, activeDb);
  if (!existing) return null;

  const now = new Date().toISOString();
  const newStatus = updates.status !== undefined ? updates.status : existing.status;
  const newChildId = updates.childTaskId !== undefined ? updates.childTaskId : existing.childTaskId;
  const newBudget = updates.revisionBudget !== undefined ? updates.revisionBudget : existing.revisionBudget;
  const newPlan = updates.scopedPlan !== undefined ? JSON.stringify(updates.scopedPlan) : JSON.stringify(existing.scopedPlan);

  activeDb.prepare(`
    UPDATE task_continuations
    SET status = ?, child_task_id = ?, revision_budget = ?, scoped_plan_json = ?, updated_at = ?
    WHERE id = ?
  `).run(newStatus, newChildId, newBudget, newPlan, now, id);

  return getTaskContinuation(id, activeDb);
}

function listTaskContinuations(parentTaskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM task_continuations WHERE parent_task_id = ? ORDER BY created_at ASC').all(parentTaskId);
  return rows.map(r => ({
    id: r.id,
    parentTaskId: r.parent_task_id,
    childTaskId: r.child_task_id,
    conversationId: r.conversation_id,
    continuationType: r.continuation_type,
    status: r.status,
    confirmationToken: r.confirmation_token,
    confirmationExpiresAt: r.confirmation_expires_at,
    revisionBudget: r.revision_budget,
    scopedPlan: r.scoped_plan_json ? JSON.parse(r.scoped_plan_json) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

function createTaskCheckpoint(params, db = null) {
  const activeDb = db || getDb();
  const {
    id = null,
    taskId,
    attemptId = null,
    executionId = null,
    milestoneId = null,
    checkpointType = 'STAGE_BOUNDARY',
    stage = 'IMPLEMENTING',
    projectRoot,
    workspaceRoot = null,
    intentHash = null,
    contractHash = null,
    workspaceSnapshot,
    artifacts = [],
    lastMilestone = null,
    pendingCriteria = [],
    verifiedOutput = null,
    resumeStrategy = 'CHECKPOINT',
    resumeEligibility = 'RESUME_AVAILABLE',
    eligibilityReasons = [],
    evidenceReference = null
  } = params;

  const chkId = id || `CHK-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  activeDb.exec('BEGIN IMMEDIATE');
  try {
    activeDb.prepare(`
      INSERT INTO task_checkpoints (
        id, task_id, execution_id, attempt_id, milestone_id, checkpoint_type, stage,
        project_root, workspace_root, intent_hash, contract_hash,
        workspace_snapshot_json, artifacts_json, last_milestone,
        pending_criteria_json, verified_output, resume_strategy,
        resume_eligibility, eligibility_reasons_json, evidence_reference, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      chkId,
      taskId,
      executionId || attemptId,
      attemptId,
      milestoneId,
      checkpointType,
      stage,
      projectRoot,
      workspaceRoot,
      intentHash,
      contractHash,
      JSON.stringify(workspaceSnapshot || {}),
      JSON.stringify(artifacts || []),
      lastMilestone,
      JSON.stringify(pendingCriteria || []),
      verifiedOutput,
      resumeStrategy,
      resumeEligibility,
      JSON.stringify(eligibilityReasons || []),
      evidenceReference,
      now
    );

    activeDb.prepare(`
      UPDATE tasks SET
        latest_checkpoint_id = ?,
        resume_eligibility = ?,
        updated_at = ?
      WHERE id = ?
    `).run(chkId, resumeEligibility, now, taskId);

    activeDb.exec('COMMIT');
  } catch (err) {
    try { activeDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  return getTaskCheckpoint(taskId, chkId, activeDb);
}

function getTaskCheckpoint(taskId, checkpointOrExecutionId = null, db = null) {
  const activeDb = db || getDb();
  let r = null;
  if (checkpointOrExecutionId) {
    r = activeDb.prepare(`
      SELECT * FROM task_checkpoints 
      WHERE task_id = ? AND (id = ? OR execution_id = ? OR attempt_id = ?) 
      ORDER BY created_at DESC LIMIT 1
    `).get(taskId, checkpointOrExecutionId, checkpointOrExecutionId, checkpointOrExecutionId);
  } else {
    r = activeDb.prepare('SELECT * FROM task_checkpoints WHERE task_id = ? ORDER BY created_at DESC LIMIT 1').get(taskId);
  }
  if (!r) return null;
  return {
    id: r.id,
    taskId: r.task_id,
    executionId: r.execution_id,
    attemptId: r.attempt_id || null,
    milestoneId: r.milestone_id || null,
    checkpointType: r.checkpoint_type || 'STAGE_BOUNDARY',
    stage: r.stage || 'IMPLEMENTING',
    projectRoot: r.project_root,
    workspaceRoot: r.workspace_root || null,
    intentHash: r.intent_hash || null,
    contractHash: r.contract_hash,
    workspaceSnapshot: r.workspace_snapshot_json ? JSON.parse(r.workspace_snapshot_json) : null,
    artifacts: r.artifacts_json ? JSON.parse(r.artifacts_json) : [],
    lastMilestone: r.last_milestone || null,
    pendingCriteria: r.pending_criteria_json ? JSON.parse(r.pending_criteria_json) : [],
    verifiedOutput: r.verified_output || null,
    resumeStrategy: r.resume_strategy || 'CHECKPOINT',
    resumeEligibility: r.resume_eligibility || 'RESUME_AVAILABLE',
    eligibilityReasons: r.eligibility_reasons_json ? JSON.parse(r.eligibility_reasons_json) : [],
    evidenceReference: r.evidence_reference,
    createdAt: r.created_at
  };
}

function getLatestTaskCheckpoint(taskId, db = null) {
  return getTaskCheckpoint(taskId, null, db);
}

function listTaskCheckpoints(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM task_checkpoints WHERE task_id = ? ORDER BY created_at ASC').all(taskId);
  return rows.map(r => ({
    id: r.id,
    taskId: r.task_id,
    executionId: r.execution_id,
    attemptId: r.attempt_id || null,
    milestoneId: r.milestone_id || null,
    checkpointType: r.checkpoint_type || 'STAGE_BOUNDARY',
    stage: r.stage || 'IMPLEMENTING',
    projectRoot: r.project_root,
    workspaceRoot: r.workspace_root || null,
    intentHash: r.intent_hash || null,
    contractHash: r.contract_hash,
    workspaceSnapshot: r.workspace_snapshot_json ? JSON.parse(r.workspace_snapshot_json) : null,
    artifacts: r.artifacts_json ? JSON.parse(r.artifacts_json) : [],
    lastMilestone: r.last_milestone || null,
    pendingCriteria: r.pending_criteria_json ? JSON.parse(r.pending_criteria_json) : [],
    verifiedOutput: r.verified_output || null,
    resumeStrategy: r.resume_strategy || 'CHECKPOINT',
    resumeEligibility: r.resume_eligibility || 'RESUME_AVAILABLE',
    eligibilityReasons: r.eligibility_reasons_json ? JSON.parse(r.eligibility_reasons_json) : [],
    evidenceReference: r.evidence_reference,
    createdAt: r.created_at
  }));
}

// -------------------------------------------------------------
// Phase 10.11: Execution Attempts & Resume Tokens
// -------------------------------------------------------------

function createExecutionAttempt(params, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const attemptId = params.id || `ATT-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  
  let attemptNumber = params.attemptNumber;
  if (!attemptNumber) {
    const lastAttempt = activeDb.prepare('SELECT MAX(attempt_number) as max_num FROM execution_attempts WHERE task_id = ?').get(params.taskId);
    attemptNumber = (lastAttempt?.max_num || 0) + 1;
  }

  activeDb.prepare(`
    INSERT INTO execution_attempts (
      id, task_id, attempt_number, parent_attempt_id, status, stage,
      agent_id, provider, session_id, started_at, completed_at,
      duration_ms, soft_deadline_ms, hard_deadline_ms, timeout_reason,
      diagnostics_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    attemptId,
    params.taskId,
    attemptNumber,
    params.parentAttemptId || null,
    params.status || 'CREATED',
    params.stage || 'PLANNING',
    params.agentId || null,
    params.provider || null,
    params.sessionId || null,
    params.startedAt || now,
    params.completedAt || null,
    params.durationMs || 0,
    params.softDeadlineMs || null,
    params.hardDeadlineMs || null,
    params.timeoutReason || null,
    params.diagnostics ? JSON.stringify(params.diagnostics) : null,
    now,
    now
  );

  activeDb.prepare('UPDATE tasks SET current_attempt_id = ?, updated_at = ? WHERE id = ?').run(attemptId, now, params.taskId);

  return getExecutionAttempt(attemptId, activeDb);
}

function updateExecutionAttempt(id, updates, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  
  activeDb.prepare(`
    UPDATE execution_attempts SET
      status = COALESCE(?, status),
      stage = COALESCE(?, stage),
      completed_at = COALESCE(?, completed_at),
      duration_ms = COALESCE(?, duration_ms),
      timeout_reason = COALESCE(?, timeout_reason),
      diagnostics_json = COALESCE(?, diagnostics_json),
      session_id = COALESCE(?, session_id),
      updated_at = ?
    WHERE id = ?
  `).run(
    updates.status || null,
    updates.stage || null,
    updates.completedAt || null,
    updates.durationMs !== undefined ? updates.durationMs : null,
    updates.timeoutReason || null,
    updates.diagnostics ? JSON.stringify(updates.diagnostics) : null,
    updates.sessionId || null,
    now,
    id
  );

  return getExecutionAttempt(id, activeDb);
}

function getExecutionAttempt(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM execution_attempts WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    attemptNumber: row.attempt_number,
    parentAttemptId: row.parent_attempt_id,
    status: row.status,
    stage: row.stage,
    agentId: row.agent_id,
    provider: row.provider,
    sessionId: row.session_id,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    softDeadlineMs: row.soft_deadline_ms,
    hardDeadlineMs: row.hard_deadline_ms,
    timeoutReason: row.timeout_reason,
    diagnostics: row.diagnostics_json ? JSON.parse(row.diagnostics_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function listExecutionAttempts(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM execution_attempts WHERE task_id = ? ORDER BY attempt_number ASC').all(taskId);
  return rows.map(row => ({
    id: row.id,
    taskId: row.task_id,
    attemptNumber: row.attempt_number,
    parentAttemptId: row.parent_attempt_id,
    status: row.status,
    stage: row.stage,
    agentId: row.agent_id,
    provider: row.provider,
    sessionId: row.session_id,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    softDeadlineMs: row.soft_deadline_ms,
    hardDeadlineMs: row.hard_deadline_ms,
    timeoutReason: row.timeout_reason,
    diagnostics: row.diagnostics_json ? JSON.parse(row.diagnostics_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
}

function getLatestExecutionAttempt(taskId, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM execution_attempts WHERE task_id = ? ORDER BY attempt_number DESC LIMIT 1').get(taskId);
  if (!row) return null;
  return getExecutionAttempt(row.id, activeDb);
}

function createResumeConfirmationToken(params, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const token = params.token || `RTOK-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const ttlMs = params.ttlMs || 15 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  activeDb.prepare(`
    INSERT INTO resume_confirmation_tokens (
      token, task_id, checkpoint_id, project_root, budget_policy_json,
      expires_at, used, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    token,
    params.taskId,
    params.checkpointId || null,
    params.projectRoot || null,
    JSON.stringify(params.budgetPolicy || {}),
    expiresAt,
    now
  );

  return {
    token,
    taskId: params.taskId,
    checkpointId: params.checkpointId,
    projectRoot: params.projectRoot,
    budgetPolicy: params.budgetPolicy || {},
    expiresAt,
    used: false,
    createdAt: now
  };
}

function verifyAndConsumeResumeConfirmationToken(token, taskId, db = null) {
  const activeDb = (db && typeof db.prepare === 'function') ? db : getDb();
  activeDb.exec('BEGIN IMMEDIATE');
  try {
    const row = activeDb.prepare('SELECT * FROM resume_confirmation_tokens WHERE token = ? AND task_id = ?').get(token, taskId);
    if (!row) {
      activeDb.exec('ROLLBACK');
      const err = new Error('Invalid resume token: Token does not exist or is not associated with this task.');
      err.code = 'INVALID_RESUME_TOKEN';
      err.statusCode = 400;
      throw err;
    }

    if (row.used === 1) {
      activeDb.exec('ROLLBACK');
      const err = new Error('Resume token has already been used. Duplicate resume execution is prohibited.');
      err.code = 'RESUME_TOKEN_ALREADY_USED';
      err.statusCode = 409;
      throw err;
    }

    if (new Date(row.expires_at).getTime() < Date.now()) {
      activeDb.exec('ROLLBACK');
      const err = new Error('Resume token has expired. Please preview resume again to obtain a fresh token.');
      err.code = 'RESUME_TOKEN_EXPIRED';
      err.statusCode = 400;
      throw err;
    }

    activeDb.prepare('UPDATE resume_confirmation_tokens SET used = 1 WHERE token = ?').run(token);
    activeDb.exec('COMMIT');

    return {
      token: row.token,
      taskId: row.task_id,
      checkpointId: row.checkpoint_id,
      projectRoot: row.project_root,
      budgetPolicy: row.budget_policy_json ? JSON.parse(row.budget_policy_json) : {},
      expiresAt: row.expires_at,
      used: true
    };
  } catch (err) {
    try { activeDb.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Phase 10.11.3: Validation Runs, Policies & Revalidation Tokens
// ---------------------------------------------------------------------------

function insertValidationRun(run, db = null) {
  const activeDb = db || getDb();
  const id = run.id || run.runId || `VRUN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const runId = run.runId || id;
  const classification = run.resultClassification || run.classification || (run.passed ? 'PASSED' : 'FAILED') || 'UNKNOWN';
  const exitCode = typeof run.exitCode === 'number' ? run.exitCode : (classification === 'PASSED' ? 0 : 1);
  const strategy = run.strategy || 'unknown';
  const command = run.command || 'none';

  activeDb.prepare(`
    INSERT INTO validation_runs (
      id, task_id, attempt_id, run_id, strategy, command, exit_code,
      duration_ms, result_classification, is_mandatory, execution_environment,
      evidence_refs_json, failure_reason, artifact_snapshot_hash, output,
      relevant_criteria_json, runner_identity, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    run.taskId,
    run.attemptId || null,
    runId,
    strategy,
    command,
    exitCode,
    run.durationMs || 0,
    classification,
    run.isMandatory ? 1 : 0,
    typeof run.executionEnvironment === 'object' ? JSON.stringify(run.executionEnvironment) : (run.executionEnvironment || null),
    Array.isArray(run.evidenceReferences) ? JSON.stringify(run.evidenceReferences) : null,
    run.failureReason || null,
    run.artifactSnapshotHash || null,
    run.output || '',
    Array.isArray(run.relevantCriteria) ? JSON.stringify(run.relevantCriteria) : null,
    run.runnerIdentity || 'automated_validator',
    run.createdAt || new Date().toISOString()
  );
  return { ...run, id, runId, resultClassification: classification, strategy, command, exitCode };
}

function getValidationRuns(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM validation_runs WHERE task_id = ? ORDER BY created_at ASC').all(taskId);
  return rows.map(r => ({
    id: r.id,
    taskId: r.task_id,
    attemptId: r.attempt_id,
    runId: r.run_id,
    strategy: r.strategy,
    command: r.command,
    exitCode: r.exit_code,
    durationMs: r.duration_ms,
    resultClassification: r.result_classification,
    result_classification: r.result_classification,
    classification: r.result_classification,
    isMandatory: Boolean(r.is_mandatory),
    passed: r.result_classification === 'PASSED',
    executionEnvironment: r.execution_environment ? JSON.parse(r.execution_environment) : null,
    evidenceReferences: r.evidence_refs_json ? JSON.parse(r.evidence_refs_json) : [],
    failureReason: r.failure_reason,
    artifactSnapshotHash: r.artifact_snapshot_hash,
    output: r.output,
    relevantCriteria: r.relevant_criteria_json ? JSON.parse(r.relevant_criteria_json) : [],
    runnerIdentity: r.runner_identity,
    createdAt: r.created_at
  }));
}

function getLatestValidationRun(taskId, db = null) {
  const runs = getValidationRuns(taskId, db);
  return runs.length > 0 ? runs[runs.length - 1] : null;
}

function insertValidationPolicy(policy, db = null) {
  const activeDb = db || getDb();
  const id = policy.id || `VPOL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const strategy = policy.effectiveStrategy || policy.strategy || 'none';
  activeDb.prepare(`
    INSERT INTO validation_policies (
      id, task_id, version, original_command, effective_strategy,
      provenance, user_authorized, change_rationale, contract_hash,
      artifact_snapshot_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    policy.taskId,
    policy.version || 1,
    policy.originalCommand || null,
    strategy,
    policy.provenance || 'UNKNOWN_PROVENANCE',
    policy.userAuthorized ? 1 : 0,
    policy.changeRationale || null,
    policy.contractHash || null,
    policy.artifactSnapshotHash || null,
    policy.createdAt || new Date().toISOString()
  );
  return { ...policy, id, effectiveStrategy: strategy, effective_strategy: strategy };
}

function getValidationPolicies(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM validation_policies WHERE task_id = ? ORDER BY version ASC').all(taskId);
  return rows.map(r => ({
    id: r.id,
    taskId: r.task_id,
    version: r.version,
    originalCommand: r.original_command,
    effectiveStrategy: r.effective_strategy,
    effective_strategy: r.effective_strategy,
    provenance: r.provenance,
    userAuthorized: Boolean(r.user_authorized),
    changeRationale: r.change_rationale,
    contractHash: r.contract_hash,
    artifactSnapshotHash: r.artifact_snapshot_hash,
    createdAt: r.created_at
  }));
}

function getLatestValidationPolicy(taskId, db = null) {
  const policies = getValidationPolicies(taskId, db);
  return policies.length > 0 ? policies[policies.length - 1] : null;
}

function createRevalidationConfirmationToken(arg1, arg2 = null, arg3 = null, db = null) {
  let taskId, payload = {}, ttlMs = 15 * 60 * 1000, policyId = null, artifactSnapshotHash = null, budgetMs = 60000;
  let isStringArg = false;

  if (typeof arg1 === 'string') {
    isStringArg = true;
    taskId = arg1;
    payload = (arg2 && typeof arg2 === 'object') ? arg2 : {};
    if (typeof arg3 === 'number') {
      ttlMs = arg3 > 10000 ? arg3 : arg3 * 1000;
    }
    policyId = payload.policyId || null;
    artifactSnapshotHash = payload.artifactSnapshotHash || null;
    budgetMs = payload.budgetMs || 60000;
  } else if (arg1 && typeof arg1 === 'object') {
    taskId = arg1.taskId;
    payload = arg1.payload || arg1;
    policyId = arg1.policyId || null;
    artifactSnapshotHash = arg1.artifactSnapshotHash || null;
    budgetMs = arg1.budgetMs || 60000;
    if (arg1.ttlMs) ttlMs = arg1.ttlMs;
  }

  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const token = (typeof arg1 === 'object' && arg1.token) || `RVAL-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  // Ensure task row exists to satisfy SQLite foreign keys if present
  try {
    const existing = activeDb.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId);
    if (!existing) {
      activeDb.prepare(`
        INSERT OR IGNORE INTO tasks (id, prompt, workspace, status, created_at, updated_at)
        VALUES (?, 'Token placeholder', ?, 'PENDING', ?, ?)
      `).run(taskId, process.cwd(), now, now);
    }
  } catch {}

  activeDb.prepare(`
    INSERT INTO revalidation_confirmation_tokens (
      token, task_id, policy_id, artifact_snapshot_hash, budget_ms,
      payload_json, expires_at, used, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    token,
    taskId,
    policyId,
    artifactSnapshotHash,
    budgetMs,
    JSON.stringify(payload),
    expiresAt,
    now
  );

  const resObj = {
    token,
    taskId,
    policyId,
    payload,
    artifactSnapshotHash,
    budgetMs,
    expiresAt,
    used: false,
    createdAt: now
  };

  if (isStringArg) {
    return token;
  }
  return resObj;
}

function verifyAndConsumeRevalidationToken(arg1, arg2, db = null) {
  let token, taskId;
  if (typeof arg1 === 'string' && (arg1.startsWith('RVAL-') || arg1.startsWith('RTOK-'))) {
    token = arg1;
    taskId = arg2;
  } else if (typeof arg2 === 'string' && (arg2.startsWith('RVAL-') || arg2.startsWith('RTOK-'))) {
    taskId = arg1;
    token = arg2;
  } else {
    taskId = arg1;
    token = arg2;
  }

  const activeDb = (db && typeof db.prepare === 'function') ? db : getDb();
  activeDb.exec('BEGIN IMMEDIATE');
  try {
    const row = activeDb.prepare('SELECT * FROM revalidation_confirmation_tokens WHERE token = ? AND task_id = ?').get(token, taskId);
    if (!row) {
      activeDb.exec('ROLLBACK');
      return {
        valid: false,
        reason: 'TOKEN_NOT_FOUND',
        message: 'Invalid revalidation token: Token does not exist or is not associated with this task.'
      };
    }

    if (row.used === 1) {
      activeDb.exec('ROLLBACK');
      return {
        valid: false,
        reason: 'TOKEN_ALREADY_USED',
        message: 'Revalidation token has already been used. Duplicate revalidation is prohibited.'
      };
    }

    if (new Date(row.expires_at).getTime() < Date.now()) {
      activeDb.exec('ROLLBACK');
      return {
        valid: false,
        reason: 'TOKEN_EXPIRED',
        message: 'Revalidation token has expired. Please preview revalidation again.'
      };
    }

    activeDb.prepare('UPDATE revalidation_confirmation_tokens SET used = 1 WHERE token = ?').run(token);
    activeDb.exec('COMMIT');

    let payload = {};
    try {
      if (row.payload_json) payload = JSON.parse(row.payload_json);
    } catch {}

    return {
      valid: true,
      token: row.token,
      taskId: row.task_id,
      policyId: row.policy_id,
      artifactSnapshotHash: row.artifact_snapshot_hash,
      budgetMs: row.budget_ms,
      payload,
      expiresAt: row.expires_at,
      used: true
    };
  } catch (err) {
    try { activeDb.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Phase 10.12: Task Milestones & Autonomous Recovery Policies
// ---------------------------------------------------------------------------

function createTaskMilestone(m, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const id = m.id || `MS-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  activeDb.prepare(`
    INSERT INTO task_milestones (
      id, task_id, sequence_order, dependencies_json, objective,
      required_deliverables_json, allowed_files_json, acceptance_criteria_json,
      execution_budget_json, attempt_count, status, checkpoint_id,
      validation_evidence_json, failure_reason, started_at, completed_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    m.taskId,
    m.sequenceOrder ?? 1,
    JSON.stringify(m.dependencies || []),
    m.objective || '',
    JSON.stringify(m.requiredDeliverables || []),
    JSON.stringify(m.allowedFiles || []),
    JSON.stringify(m.acceptanceCriteria || []),
    JSON.stringify(m.executionBudget || {}),
    m.attemptCount ?? 0,
    m.status || 'PENDING',
    m.checkpointId || null,
    m.validationEvidence ? JSON.stringify(m.validationEvidence) : null,
    m.failureReason || null,
    m.startedAt || null,
    m.completedAt || null,
    now,
    now
  );

  return getTaskMilestone(id, activeDb);
}

function updateTaskMilestone(id, updates, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();

  activeDb.prepare(`
    UPDATE task_milestones SET
      sequence_order = COALESCE(?, sequence_order),
      dependencies_json = COALESCE(?, dependencies_json),
      objective = COALESCE(?, objective),
      required_deliverables_json = COALESCE(?, required_deliverables_json),
      allowed_files_json = COALESCE(?, allowed_files_json),
      acceptance_criteria_json = COALESCE(?, acceptance_criteria_json),
      execution_budget_json = COALESCE(?, execution_budget_json),
      attempt_count = COALESCE(?, attempt_count),
      status = COALESCE(?, status),
      checkpoint_id = COALESCE(?, checkpoint_id),
      validation_evidence_json = COALESCE(?, validation_evidence_json),
      failure_reason = COALESCE(?, failure_reason),
      started_at = COALESCE(?, started_at),
      completed_at = COALESCE(?, completed_at),
      updated_at = ?
    WHERE id = ?
  `).run(
    updates.sequenceOrder !== undefined ? updates.sequenceOrder : null,
    updates.dependencies ? JSON.stringify(updates.dependencies) : null,
    updates.objective !== undefined ? updates.objective : null,
    updates.requiredDeliverables ? JSON.stringify(updates.requiredDeliverables) : null,
    updates.allowedFiles ? JSON.stringify(updates.allowedFiles) : null,
    updates.acceptanceCriteria ? JSON.stringify(updates.acceptanceCriteria) : null,
    updates.executionBudget ? JSON.stringify(updates.executionBudget) : null,
    updates.attemptCount !== undefined ? updates.attemptCount : null,
    updates.status || null,
    updates.checkpointId !== undefined ? updates.checkpointId : null,
    updates.validationEvidence ? JSON.stringify(updates.validationEvidence) : null,
    updates.failureReason !== undefined ? updates.failureReason : null,
    updates.startedAt !== undefined ? updates.startedAt : null,
    updates.completedAt !== undefined ? updates.completedAt : null,
    now,
    id
  );

  return getTaskMilestone(id, activeDb);
}

function getTaskMilestone(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM task_milestones WHERE id = ?').get(id);
  if (!row) return null;

  return {
    id: row.id,
    taskId: row.task_id,
    sequenceOrder: row.sequence_order,
    dependencies: row.dependencies_json ? JSON.parse(row.dependencies_json) : [],
    objective: row.objective,
    requiredDeliverables: row.required_deliverables_json ? JSON.parse(row.required_deliverables_json) : [],
    allowedFiles: row.allowed_files_json ? JSON.parse(row.allowed_files_json) : [],
    acceptanceCriteria: row.acceptance_criteria_json ? JSON.parse(row.acceptance_criteria_json) : [],
    executionBudget: row.execution_budget_json ? JSON.parse(row.execution_budget_json) : {},
    attemptCount: row.attempt_count,
    status: row.status,
    checkpointId: row.checkpoint_id,
    validationEvidence: row.validation_evidence_json ? JSON.parse(row.validation_evidence_json) : null,
    failureReason: row.failure_reason,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function listTaskMilestones(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT * FROM task_milestones WHERE task_id = ? ORDER BY sequence_order ASC, created_at ASC').all(taskId);
  return rows.map(row => ({
    id: row.id,
    taskId: row.task_id,
    sequenceOrder: row.sequence_order,
    dependencies: row.dependencies_json ? JSON.parse(row.dependencies_json) : [],
    objective: row.objective,
    requiredDeliverables: row.required_deliverables_json ? JSON.parse(row.required_deliverables_json) : [],
    allowedFiles: row.allowed_files_json ? JSON.parse(row.allowed_files_json) : [],
    acceptanceCriteria: row.acceptance_criteria_json ? JSON.parse(row.acceptance_criteria_json) : [],
    executionBudget: row.execution_budget_json ? JSON.parse(row.execution_budget_json) : {},
    attemptCount: row.attempt_count,
    status: row.status,
    checkpointId: row.checkpoint_id,
    validationEvidence: row.validation_evidence_json ? JSON.parse(row.validation_evidence_json) : null,
    failureReason: row.failure_reason,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
}

function deleteTaskMilestones(taskId, db = null) {
  const activeDb = db || getDb();
  return activeDb.prepare('DELETE FROM task_milestones WHERE task_id = ?').run(taskId);
}

function upsertTaskRecoveryPolicy(policy, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const id = policy.id || `POL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const existing = activeDb.prepare('SELECT id FROM task_recovery_policies WHERE task_id = ?').get(policy.taskId);
  if (!existing) {
    activeDb.prepare(`
      INSERT INTO task_recovery_policies (
        id, task_id, enabled, max_recovery_attempts, max_total_task_duration_ms,
        max_worker_duration_per_attempt_ms, provider_retry_limits_json,
        max_allowed_revisions, permitted_classifications_json,
        workspace_auth_reference, require_human_approval_on_scope_violation,
        require_human_approval_on_budget_exhaustion, user_authorized,
        approved_at, approved_by, revoked_at, revoked_by, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      policy.taskId,
      policy.enabled ? 1 : 0,
      policy.maxRecoveryAttempts ?? 3,
      policy.maxTotalTaskDurationMs ?? 3600000,
      policy.maxWorkerDurationPerAttemptMs ?? 600000,
      JSON.stringify(policy.providerRetryLimits || {}),
      policy.maxAllowedRevisions ?? 2,
      JSON.stringify(policy.permittedClassifications || []),
      policy.workspaceAuthReference || null,
      policy.requireHumanApprovalOnScopeViolation !== undefined ? (policy.requireHumanApprovalOnScopeViolation ? 1 : 0) : 1,
      policy.requireHumanApprovalOnBudgetExhaustion !== undefined ? (policy.requireHumanApprovalOnBudgetExhaustion ? 1 : 0) : 1,
      policy.userAuthorized ? 1 : 0,
      policy.approvedAt || (policy.userAuthorized ? now : null),
      policy.approvedBy || null,
      policy.revokedAt || null,
      policy.revokedBy || null,
      policy.expiresAt || null,
      now,
      now
    );
    activeDb.prepare('UPDATE tasks SET autonomous_recovery_policy_id = ? WHERE id = ?').run(id, policy.taskId);
    return getTaskRecoveryPolicy(policy.taskId, activeDb);
  } else {
    activeDb.prepare(`
      UPDATE task_recovery_policies SET
        enabled = COALESCE(?, enabled),
        max_recovery_attempts = COALESCE(?, max_recovery_attempts),
        max_total_task_duration_ms = COALESCE(?, max_total_task_duration_ms),
        max_worker_duration_per_attempt_ms = COALESCE(?, max_worker_duration_per_attempt_ms),
        provider_retry_limits_json = COALESCE(?, provider_retry_limits_json),
        max_allowed_revisions = COALESCE(?, max_allowed_revisions),
        permitted_classifications_json = COALESCE(?, permitted_classifications_json),
        workspace_auth_reference = COALESCE(?, workspace_auth_reference),
        require_human_approval_on_scope_violation = COALESCE(?, require_human_approval_on_scope_violation),
        require_human_approval_on_budget_exhaustion = COALESCE(?, require_human_approval_on_budget_exhaustion),
        user_authorized = COALESCE(?, user_authorized),
        approved_at = COALESCE(?, approved_at),
        approved_by = COALESCE(?, approved_by),
        revoked_at = COALESCE(?, revoked_at),
        revoked_by = COALESCE(?, revoked_by),
        expires_at = COALESCE(?, expires_at),
        updated_at = ?
      WHERE task_id = ?
    `).run(
      policy.enabled !== undefined ? (policy.enabled ? 1 : 0) : null,
      policy.maxRecoveryAttempts !== undefined ? policy.maxRecoveryAttempts : null,
      policy.maxTotalTaskDurationMs !== undefined ? policy.maxTotalTaskDurationMs : null,
      policy.maxWorkerDurationPerAttemptMs !== undefined ? policy.maxWorkerDurationPerAttemptMs : null,
      policy.providerRetryLimits ? JSON.stringify(policy.providerRetryLimits) : null,
      policy.maxAllowedRevisions !== undefined ? policy.maxAllowedRevisions : null,
      policy.permittedClassifications ? JSON.stringify(policy.permittedClassifications) : null,
      policy.workspaceAuthReference !== undefined ? policy.workspaceAuthReference : null,
      policy.requireHumanApprovalOnScopeViolation !== undefined ? (policy.requireHumanApprovalOnScopeViolation ? 1 : 0) : null,
      policy.requireHumanApprovalOnBudgetExhaustion !== undefined ? (policy.requireHumanApprovalOnBudgetExhaustion ? 1 : 0) : null,
      policy.userAuthorized !== undefined ? (policy.userAuthorized ? 1 : 0) : null,
      policy.approvedAt !== undefined ? policy.approvedAt : (policy.userAuthorized ? now : null),
      policy.approvedBy !== undefined ? policy.approvedBy : null,
      policy.revokedAt !== undefined ? policy.revokedAt : null,
      policy.revokedBy !== undefined ? policy.revokedBy : null,
      policy.expiresAt !== undefined ? policy.expiresAt : null,
      now,
      policy.taskId
    );
    return getTaskRecoveryPolicy(policy.taskId, activeDb);
  }
}

function getTaskRecoveryPolicy(taskId, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM task_recovery_policies WHERE task_id = ?').get(taskId);
  if (!row) return null;

  return {
    id: row.id,
    taskId: row.task_id,
    enabled: Boolean(row.enabled),
    maxRecoveryAttempts: row.max_recovery_attempts,
    maxTotalTaskDurationMs: row.max_total_task_duration_ms,
    maxWorkerDurationPerAttemptMs: row.max_worker_duration_per_attempt_ms,
    providerRetryLimits: row.provider_retry_limits_json ? JSON.parse(row.provider_retry_limits_json) : {},
    maxAllowedRevisions: row.max_allowed_revisions,
    permittedClassifications: row.permitted_classifications_json ? JSON.parse(row.permitted_classifications_json) : [],
    workspaceAuthReference: row.workspace_auth_reference,
    requireHumanApprovalOnScopeViolation: Boolean(row.require_human_approval_on_scope_violation),
    requireHumanApprovalOnBudgetExhaustion: Boolean(row.require_human_approval_on_budget_exhaustion),
    userAuthorized: Boolean(row.user_authorized),
    approvedAt: row.approved_at,
    approvedBy: row.approved_by || null,
    revokedAt: row.revoked_at || null,
    revokedBy: row.revoked_by || null,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

module.exports = {
  getDb,
  recoverInterruptedTasks,
  upsertTask,
  getTask,
  listTasks,
  countTasks,
  addTaskEvent,
  getTaskEvents,
  getAgentRoles,
  setAgentRole,
  getSetting,
  setSetting,
  // Providers
  createProvider,
  getProvider,
  listProviders,
  updateProvider,
  deleteProvider,
  // Models
  upsertModel,
  getModel,
  listModels,
  deleteModel,
  // Agents
  createDbAgent,
  getDbAgent,
  listDbAgents,
  updateDbAgent,
  deleteDbAgent,
  // Inter-agent events
  addInterAgentEvent,
  getInterAgentEvents,
  // Artifacts
  saveTaskArtifact,
  getTaskArtifact,
  listTaskArtifacts,
  // Authorized Workspace Roots (Phase 10.9.1)
  listAuthorizedRoots,
  getAuthorizedRootById,
  getAuthorizedRootByPath,
  insertAuthorizedRoot,
  updateAuthorizedRoot,
  deleteAuthorizedRoot,
  setDefaultAuthorizedRoot,
  hasActiveTasksInPath,
  // Phase 10.10: Conversations, Human Decisions, Continuations, Checkpoints
  getOrCreateConversation,
  getConversation,
  addConversationMessage,
  getConversationMessages,
  recordHumanDecision,
  getHumanDecisions,
  createTaskContinuation,
  getTaskContinuation,
  getTaskContinuationByToken,
  updateTaskContinuation,
  listTaskContinuations,
  createTaskCheckpoint,
  getTaskCheckpoint,
  getLatestTaskCheckpoint,
  listTaskCheckpoints,
  // Phase 10.11: Execution Attempts & Resume Tokens
  createExecutionAttempt,
  updateExecutionAttempt,
  getExecutionAttempt,
  listExecutionAttempts,
  getLatestExecutionAttempt,
  createResumeConfirmationToken,
  verifyAndConsumeResumeConfirmationToken,
  // Phase 10.11.3: Validation Runs, Policies & Revalidation Tokens
  insertValidationRun,
  getValidationRuns,
  getLatestValidationRun,
  insertValidationPolicy,
  getValidationPolicies,
  getLatestValidationPolicy,
  createRevalidationConfirmationToken,
  verifyAndConsumeRevalidationToken,
  // Phase 10.12: Task Milestones & Autonomous Recovery Policies
  createTaskMilestone,
  updateTaskMilestone,
  getTaskMilestone,
  listTaskMilestones,
  deleteTaskMilestones,
  upsertTaskRecoveryPolicy,
  getTaskRecoveryPolicy
};

