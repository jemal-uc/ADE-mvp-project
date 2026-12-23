/**
 * ADE Orchestrator Web Client API Helper
 * Manages loopback API communication, CSRF headers, session tokens, and SSE streams.
 */

let sessionToken: string | null = null;

export interface TaskRecord {
  id: string;
  prompt: string;
  workspace: string;
  testCmd?: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  roles?: Record<string, string>;
  plan?: {
    targetFile: string;
    description: string;
    acceptanceCriteria: string[];
    technicalApproach?: string;
  } | null;
  gitDiff?: string | null;
  testResults?: {
    command: string;
    exitCode: number;
    passed: boolean;
    durationMs: number;
    output: string;
    status?: string;
  } | null;
  review?: {
    isApproved: boolean;
    reviewStatus: string;
    qaVerdict: string;
    criteriaEvaluations: Array<{
      criterion: string;
      satisfied: boolean;
      evidence: string;
    }>;
  } | null;
  error?: {
    code: string;
    message: string;
    classification?: string;
    terminationTrigger?: string;
    actualElapsedMs?: number;
    configuredHardDeadlineMs?: number;
    effectiveInactivityDeadlineMs?: number;
    startupGracePeriodMs?: number;
    hasPreservedFiles?: boolean;
    partialDiffBytes?: number;
    partialArtifactId?: string | null;
    checkpointId?: string;
    resumeEligibility?: string;
    resumeReasons?: string[];
    recommendedStrategy?: string;
  } | null;
  logPath?: string | null;
  revisionCount?: number;
  maxRevisions?: number;
  contract?: any;
  scope?: any;
  analystVerification?: {
    taskId: string;
    verdict: 'ALIGNED' | 'MISMATCH' | 'INSUFFICIENT_EVIDENCE' | string;
    aligned: boolean;
    decisionExplanation: {
      summary: string;
      rationale: string;
      evidence: string[];
      confidenceScore: number;
    };
    criteriaEvaluations?: Array<{
      criterion: string;
      satisfied: boolean;
      evidence: string;
    }>;
  } | null;
  projectIntelligence?: {
    profileId: string;
    profileName: string;
    platform: string;
    primaryLanguage: string;
    buildSystem: string;
    framework: string;
    isMonorepo: boolean;
    packagingFormat: string;
    requiredToolchains: string[];
    toolchainStatus: {
      isCompatible: boolean;
      missingToolchains: string[];
    };
    suggestedTestCommand?: string | null;
  } | null;
  evidenceManifest?: {
    taskId: string;
    revisionRound: number;
    projectProfile: string;
    summary: {
      totalRequirements: number;
      verifiedCount: number;
      partiallyVerifiedCount: number;
      unverifiedCount: number;
      blockedCount: number;
      overallCategory: string;
      canApproveTechnically: boolean;
      hasActionableCodeDefect: boolean;
      hasInfrastructureBlocker: boolean;
      remediationSummary?: string | null;
    };
    requirements: Array<{
      requirementId: string;
      description: string;
      validationMethod: string;
      observedResult?: string | null;
      coverageStatus: string;
      confidenceLimitations?: string | null;
      responsibleValidator?: string | null;
    }>;
  } | null;
  artifactManifest?: {
    manifestId: string;
    summary: {
      totalArtifacts: number;
      deliverablesCount: number;
      totalBytes: number;
      hasDeliverables: boolean;
    };
    artifacts: Array<{
      artifactId: string;
      fileName: string;
      filePath: string;
      sizeBytes: number;
      sha256: string;
      mimeType: string;
      artifactType: string;
      targetOs: string;
      targetArch: string;
      isDeliverable: boolean;
      signingStatus: string;
      verificationMethod: string;
    }>;
  } | null;
  validationSummary?: any;
  userIntent?: any;
  projectRoots?: {
    workspace: string;
    targetDirectory: string;
    projectRoot: string;
    relativeProjectDir: string;
    isMultiProject: boolean;
  } | null;
  events?: Array<{
    id: number;
    taskId: string;
    stage: string;
    message: string;
    data?: any;
    timestamp: string;
  }>;
  humanDisposition?: string | null;
  parentTaskId?: string | null;
  continuationId?: string | null;
  currentAttemptId?: string | null;
  latestCheckpointId?: string | null;
  resumeEligibility?: string | null;
  resumeEligibilityReasons?: string[];
  recommendedStrategy?: string;
  verificationAssessment?: {
    status: string;
    isConsistent: boolean;
    isTechnicallyVerified: boolean;
    blockers: string[];
    reasons: string[];
    actionRequired?: string | null;
    gateStatus?: string;
    failureReason?: string;
  } | null;
  validationPolicy?: any;
  latestValidationRun?: any;
  activeMilestoneId?: string | null;
  totalWallClockMs?: number;
  totalWorkerTimeMs?: number;
  totalPlanningTimeMs?: number;
  totalValidationTimeMs?: number;
  autonomousRecoveryPolicyId?: string | null;
  recoveryAttemptsCount?: number;
  autoRecoveryStatus?: string;
}

export interface TaskMilestone {
  id: string;
  taskId: string;
  sequenceOrder: number;
  dependencies: string[];
  objective: string;
  requiredDeliverables: string[];
  allowedFiles: string[];
  acceptanceCriteria: string[];
  executionBudget: Record<string, any>;
  attemptCount: number;
  status: 'PENDING' | 'READY' | 'RUNNING' | 'VERIFYING' | 'PASSED' | 'FAILED' | 'BLOCKED' | 'SKIPPED';
  checkpointId?: string | null;
  validationEvidence?: any;
  failureReason?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecoveryPolicy {
  id: string;
  taskId: string;
  enabled: boolean;
  maxRecoveryAttempts: number;
  maxTotalTaskDurationMs: number;
  maxWorkerDurationPerAttemptMs: number;
  providerRetryLimits: Record<string, number>;
  maxAllowedRevisions: number;
  permittedClassifications: string[];
  workspaceAuthReference?: string | null;
  requireHumanApprovalOnScopeViolation: boolean;
  requireHumanApprovalOnBudgetExhaustion: boolean;
  userAuthorized: boolean;
  authorizationStatus?: 'AUTHORIZED' | 'AUTHORIZATION_REQUIRED' | 'NOT_AUTHORIZED' | 'EXPIRED' | 'REVOKED';
  approvedAt?: string | null;
  approvedBy?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  provider?: string;
  model?: string;
  cliPath?: string;
  executable?: string;
  executableExists?: boolean;
  version?: string | null;
  ready?: boolean;
  authReady?: boolean;
  capabilities?: string[];
  supportedRoles: string[];
  assignedRoles?: string[];
  description?: string;
  readiness?: {
    ready: boolean;
    version?: string | null;
    authReady?: boolean;
    reason?: string;
  };
  lastExecution?: {
    taskId: string;
    status: string;
    completedAt?: string | null;
    durationMs?: number | null;
  } | null;
}

export interface AuthorizedRoot {
  id: string;
  name: string;
  canonicalPath: string;
  status: 'ACTIVE' | 'REVOKED' | string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  exists?: boolean;
  workspaceCount?: number;
}

export interface WorkspaceValidationResult {
  valid: boolean;
  canonicalPath?: string;
  name?: string;
  isGitRepo?: boolean;
  exists?: boolean;
  isWritable?: boolean;
  authorizedRoot?: {
    id: string;
    name: string;
    canonicalPath: string;
  } | null;
  error?: string;
  code?: string;
  suggestedRemediation?: string;
}

export interface WorkspaceInfo {
  name: string;
  path: string;
  rootId?: string;
  rootName?: string;
  isGitRepo: boolean;
  hasPackageJson: boolean;
  packageInfo?: {
    name?: string;
    version?: string;
    scripts?: string[];
  } | null;
}

export interface SystemHealth {
  status: string;
  service: string;
  version: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  uptimeSeconds: number;
  database: string;
  timestamp: string;
}

export interface Settings {
  version: string;
  sandboxRoot: string;
  codexPath: string;
  antigravityPath: string;
  planningTimeoutMs: number;
  workerTimeoutMs: number;
  reviewTimeoutMs: number;
  testTimeoutMs: number;
  autoRunTests: boolean;
}

export interface ProviderInfo {
  id: string;
  name: string;
  provider_type: string;
  base_url?: string;
  cred_ref?: string | null;
  has_secret: boolean;
  is_active: boolean;
  created_at?: string;
  modelsCount?: number;
}

export interface ModelInfo {
  id: number;
  provider_id: string;
  model_id: string;
  display_name: string;
  capabilities: string[];
  context_window: number;
  is_active: boolean;
  discovered_at: string;
}

export interface ArtifactReference {
  id: string;
  type: string;
  name: string;
  path?: string;
  sizeBytes?: number;
  mimeType?: string;
}

export interface InterAgentEvent {
  id: number;
  taskId: string;
  sequenceNumber: number;
  eventType: string;
  senderRole: string;
  recipientRole?: string | null;
  sourceAgent: string;
  targetAgent: string;
  message?: string;
  content?: string;
  messageId?: string;
  revisionRound?: number;
  contractHash?: string | null;
  executionId?: string | null;
  payload?: any;
  decisionExplanation?: {
    summary: string;
    rationale: string;
    evidence: string[];
    confidenceScore: number;
  } | null;
  artifactReferences?: ArtifactReference[];
  correlationId?: string;
  causationId?: string | null;
  executionStage?: string | null;
  schemaVersion?: string;
  createdAt: string;

  // Backward compatibility alias properties
  task_id?: string;
  event_type?: string;
  source_agent?: string;
  target_agent?: string;
  created_at?: string;
}

export interface TaskArtifact {
  id: string;
  taskId: string;
  artifactType: string;
  name: string;
  filePath: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
}

export interface ArtifactDetail {
  taskId: string;
  artifactId: string;
  artifact: TaskArtifact;
  content: string;
}

async function getHeaders(): Promise<HeadersInit> {
  if (!sessionToken) {
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        sessionToken = data.token;
      }
    } catch {}
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-requested-with': 'ade-orchestrator'
  };
  if (sessionToken) {
    headers['x-session-token'] = sessionToken;
  }
  return headers;
}

export async function fetchHealth(): Promise<SystemHealth> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed: ${res.statusText}`);
  return res.json();
}

export async function fetchSessionToken(): Promise<string> {
  const res = await fetch('/api/auth/session');
  const data = await res.json();
  sessionToken = data.token;
  return data.token;
}

export async function fetchAgents(): Promise<{
  agents: AgentInfo[];
  currentRoles: Record<string, string>;
  supportedRoles: string[];
}> {
  const res = await fetch('/api/agents');
  if (!res.ok) throw new Error('Failed to load agent registry.');
  return res.json();
}

export async function updateAgentRoles(roles: Record<string, string>): Promise<{
  success: boolean;
  currentRoles: Record<string, string>;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/agents/roles', {
    method: 'POST',
    headers,
    body: JSON.stringify({ roles })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to update agent roles.');
  }
  return res.json();
}

export async function fetchAuthorizedRoots(): Promise<{
  success: boolean;
  defaultRootId: string | null;
  roots: AuthorizedRoot[];
}> {
  const res = await fetch('/api/workspaces/roots');
  if (!res.ok) throw new Error('Failed to fetch authorized workspace roots.');
  return res.json();
}

export async function addAuthorizedRoot(payload: {
  path: string;
  name?: string;
  isDefault?: boolean;
}): Promise<{
  success: boolean;
  root: AuthorizedRoot;
  message: string;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/workspaces/roots', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || data.error || 'Failed to authorize workspace root.');
  }
  return data;
}

export async function removeAuthorizedRoot(id: string): Promise<{
  success: boolean;
  message: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/workspaces/roots/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({})
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || data.error || 'Failed to revoke workspace root.');
  }
  return data;
}

export async function setDefaultAuthorizedRoot(id: string): Promise<{
  success: boolean;
  root: AuthorizedRoot;
  message: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/workspaces/roots/${encodeURIComponent(id)}/default`, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || data.error || 'Failed to set default workspace root.');
  }
  return data;
}

export async function fetchWorkspaces(rootId?: string): Promise<{
  sandboxRoot: string;
  defaultRootId?: string | null;
  roots?: AuthorizedRoot[];
  workspaces: WorkspaceInfo[];
}> {
  const url = rootId ? `/api/workspaces?rootId=${encodeURIComponent(rootId)}` : '/api/workspaces';
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to fetch workspaces.');
  return res.json();
}

export async function validateWorkspace(workspacePath: string): Promise<WorkspaceValidationResult> {
  const headers = await getHeaders();
  const res = await fetch('/api/workspaces/validate', {
    method: 'POST',
    headers,
    body: JSON.stringify({ workspacePath })
  });
  return res.json();
}

export interface FetchTasksParams {
  status?: string;
  limit?: number;
  offset?: number;
  search?: string;
  workspace?: string;
}

export async function fetchTasks(
  paramsOrStatus?: string | FetchTasksParams
): Promise<{ tasks: TaskRecord[]; count: number; totalCount?: number; limit?: number; offset?: number }> {
  let url = '/api/tasks';
  const queryParams = new URLSearchParams();

  if (typeof paramsOrStatus === 'string') {
    if (paramsOrStatus && paramsOrStatus !== 'ALL') {
      queryParams.set('status', paramsOrStatus);
    }
  } else if (paramsOrStatus && typeof paramsOrStatus === 'object') {
    if (paramsOrStatus.status && paramsOrStatus.status !== 'ALL') {
      queryParams.set('status', paramsOrStatus.status);
    }
    if (paramsOrStatus.limit !== undefined) {
      queryParams.set('limit', String(paramsOrStatus.limit));
    }
    if (paramsOrStatus.offset !== undefined) {
      queryParams.set('offset', String(paramsOrStatus.offset));
    }
    if (paramsOrStatus.search && paramsOrStatus.search.trim()) {
      queryParams.set('search', paramsOrStatus.search.trim());
    }
    if (paramsOrStatus.workspace && paramsOrStatus.workspace.trim()) {
      queryParams.set('workspace', paramsOrStatus.workspace.trim());
    }
  }

  const queryString = queryParams.toString();
  if (queryString) {
    url += `?${queryString}`;
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to fetch tasks.');
  return res.json();
}

export async function fetchTaskDetail(id: string): Promise<{ task: TaskRecord }> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Failed to load task ${id}.`);
  return res.json();
}

export async function submitTask(params: {
  prompt: string;
  workspace: string;
  testCmd?: string;
  roles?: Record<string, string>;
  timeouts?: {
    planning?: number;
    worker?: number;
    review?: number;
    verification?: number;
  };
  maxRevisions?: number;
}): Promise<{ success: boolean; taskId: string; task: TaskRecord }> {
  const headers = await getHeaders();
  const res = await fetch('/api/tasks', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...params, async: true })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Task submission failed.');
  }
  return res.json();
}

export async function cancelTask(id: string, reason?: string): Promise<{ success: boolean; status: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to cancel task.');
  }
  return res.json();
}

export async function fetchSettings(): Promise<Settings> {
  const res = await fetch('/api/settings');
  if (!res.ok) throw new Error('Failed to load settings.');
  return res.json();
}

export async function updateSettings(settings: Partial<Settings>): Promise<{ success: boolean; settings: Settings }> {
  const headers = await getHeaders();
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers,
    body: JSON.stringify(settings)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to save settings.');
  }
  return res.json();
}

export function subscribeToTaskEvents(
  taskId: string,
  callbacks: {
    onHistory?: (events: any[], currentStatus: string) => void;
    onProgress?: (event: any) => void;
    onCancelled?: (data: any) => void;
    onTerminal?: (data: any) => void;
    onInterAgentEvent?: (event: InterAgentEvent) => void;
    onConversationMessage?: (message: ConversationMessage) => void;
    onError?: (err: any) => void;
  }
): () => void {
  const eventSource = new EventSource(`/api/tasks/${encodeURIComponent(taskId)}/events`);

  eventSource.addEventListener('history', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onHistory?.(data.events, data.currentStatus);
    } catch {}
  });

  eventSource.addEventListener('progress', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onProgress?.(data);
    } catch {}
  });

  eventSource.addEventListener('cancelled', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onCancelled?.(data);
    } catch {}
  });

  eventSource.addEventListener('terminal', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onTerminal?.(data);
    } catch {}
  });

  eventSource.addEventListener('inter-agent-event', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onInterAgentEvent?.(data);
    } catch {}
  });

  eventSource.addEventListener('conversation-message', (e: MessageEvent) => {
    try {
      const data = JSON.parse(e.data);
      callbacks.onConversationMessage?.(data);
    } catch {}
  });

  eventSource.onerror = (err) => {
    callbacks.onError?.(err);
  };

  return () => {
    eventSource.close();
  };
}

export async function fetchProviders(): Promise<{ providers: ProviderInfo[] }> {
  const res = await fetch('/api/providers');
  if (!res.ok) throw new Error('Failed to load providers.');
  return res.json();
}

export async function createProvider(data: {
  name: string;
  provider_type: string;
  base_url?: string;
  api_key?: string;
}): Promise<{ success: boolean; provider: ProviderInfo }> {
  const headers = await getHeaders();
  const res = await fetch('/api/providers', {
    method: 'POST',
    headers,
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to create provider.');
  }
  return res.json();
}

export async function testProviderConnection(id: string, apiKey?: string): Promise<{
  success: boolean;
  latencyMs: number;
  message: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ api_key: apiKey })
  });
  return res.json();
}

export async function updateProviderCredentials(id: string, apiKey: string): Promise<{
  success: boolean;
  cred_ref: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/${encodeURIComponent(id)}/credentials`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ api_key: apiKey })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to update credentials.');
  }
  return res.json();
}

export async function deleteProvider(id: string): Promise<{ success: boolean; deletedId: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to delete provider.');
  }
  return res.json();
}

export async function fetchProviderModels(id: string): Promise<{ providerId: string; models: ModelInfo[] }> {
  const res = await fetch(`/api/providers/${encodeURIComponent(id)}/models`);
  if (!res.ok) throw new Error('Failed to load models.');
  return res.json();
}

export async function refreshProviderModels(id: string): Promise<{ success: boolean; models: ModelInfo[] }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/${encodeURIComponent(id)}/models/refresh`, {
    method: 'POST',
    headers
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to refresh models.');
  }
  return res.json();
}

export async function createAgent(data: {
  id: string;
  name: string;
  provider_id: string;
  model_id: string;
  role_capabilities: string[];
  description?: string;
}): Promise<{ success: boolean; agent: AgentInfo }> {
  const headers = await getHeaders();
  const res = await fetch('/api/agents', {
    method: 'POST',
    headers,
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to create agent.');
  }
  return res.json();
}

export async function deleteAgent(id: string): Promise<{ success: boolean; deletedId: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/agents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to delete agent.');
  }
  return res.json();
}

export async function fetchInterAgentEvents(
  taskId: string,
  options?: {
    after?: number;
    stage?: string;
    eventType?: string;
    revisionRound?: number;
    limit?: number;
    offset?: number;
  }
): Promise<{
  taskId: string;
  count: number;
  events: InterAgentEvent[];
}> {
  const query = new URLSearchParams();
  if (options?.after !== undefined) query.set('after', String(options.after));
  if (options?.stage) query.set('stage', options.stage);
  if (options?.eventType) query.set('eventType', options.eventType);
  if (options?.revisionRound !== undefined) query.set('revisionRound', String(options.revisionRound));
  if (options?.limit !== undefined) query.set('limit', String(options.limit));
  if (options?.offset !== undefined) query.set('offset', String(options.offset));

  const qs = query.toString();
  const url = `/api/tasks/${encodeURIComponent(taskId)}/inter-agent-events${qs ? `?${qs}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to load inter-agent events.');
  return res.json();
}

export async function requestHumanReview(taskId: string, reason?: string): Promise<{ success: boolean; status: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/request-review`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const error: any = new Error(err.message || 'Failed to request human review.');
    error.statusCode = res.status;
    throw error;
  }
  return res.json();
}

export async function pauseRevisions(taskId: string, reason?: string): Promise<{ success: boolean; status: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/pause-revisions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const error: any = new Error(err.message || 'Failed to pause revisions.');
    error.statusCode = res.status;
    throw error;
  }
  return res.json();
}

export async function fetchTaskArtifacts(taskId: string): Promise<{
  taskId: string;
  count: number;
  artifacts: TaskArtifact[];
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/artifacts`);
  if (!res.ok) throw new Error('Failed to load task artifacts.');
  return res.json();
}

export async function fetchTaskArtifact(taskId: string, artifactId: string): Promise<ArtifactDetail> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/artifacts/${encodeURIComponent(artifactId)}`);
  if (!res.ok) throw new Error('Failed to load artifact detail.');
  return res.json();
}

export async function fetchEnvironmentCapabilities(): Promise<{ success: boolean; data: any }> {
  const res = await fetch('/api/environment/capabilities');
  if (!res.ok) throw new Error('Failed to load environment capabilities.');
  return res.json();
}

export async function fetchProfiles(): Promise<{ success: boolean; data: any[] }> {
  const res = await fetch('/api/profiles');
  if (!res.ok) throw new Error('Failed to load project profiles.');
  return res.json();
}

// =============================================================================
// Phase 10.10: Interactive Agent Chat, Human Approval & Continuations API
// =============================================================================

export interface ConversationMessage {
  id: string;
  conversationId: string;
  taskId: string;
  senderType: 'USER' | 'AGENT' | 'SYSTEM' | 'HUMAN_REVIEWER';
  senderRole: string;
  messageType: string;
  content: string;
  metadata?: any;
  relatedExecutionId?: string | null;
  sequenceNumber: number;
  idempotencyKey?: string | null;
  createdAt: string;
}

export interface TimelineItem {
  id: string;
  source: 'conversation' | 'inter_agent_event' | 'human_decision';
  timestamp: string;
  sequenceNumber: number;
  senderType: string;
  senderRole: string;
  messageType: string;
  content: string;
  metadata?: any;
  relatedExecutionId?: string | null;
}

export interface HumanDecisionRecord {
  id: string;
  taskId: string;
  decision: string;
  humanDisposition: string;
  message: string;
  exceptions: Array<{ criterion: string; evidence?: string } | string>;
  actor: string;
  originalVerdict: string;
  idempotencyKey?: string | null;
  createdAt: string;
}

export interface HumanReviewStatus {
  taskId: string;
  status: string;
  humanDisposition?: string | null;
  requiresReview: boolean;
  technicalVerdict: string;
  unmetCriteria: Array<{
    criterion: string;
    satisfied: boolean;
    evidence: string;
  }>;
  decisionHistory: HumanDecisionRecord[];
}

export interface TaskContinuationRecord {
  id: string;
  parentTaskId: string;
  childTaskId?: string | null;
  conversationId: string;
  continuationType: 'REVISION' | 'FOLLOW_UP_FEATURE';
  status: string;
  confirmationToken?: string | null;
  confirmationExpiresAt?: string | null;
  revisionBudget: number;
  scopedPlan: {
    parentTaskId: string;
    projectRoot: string;
    targetFiles: string[];
    userInstructions: string;
    technicalApproach: string;
    acceptanceCriteria: string[];
    baselineFileCount: number;
  };
  createdAt: string;
  updatedAt: string;
}

export async function fetchTaskConversation(
  taskId: string,
  options?: { limit?: number; offset?: number; after?: number }
): Promise<{
  taskId: string;
  count: number;
  timeline: TimelineItem[];
}> {
  const params = new URLSearchParams();
  if (options?.limit !== undefined) params.set('limit', String(options.limit));
  if (options?.offset !== undefined) params.set('offset', String(options.offset));
  if (options?.after !== undefined) params.set('after', String(options.after));

  const url = `/api/tasks/${encodeURIComponent(taskId)}/conversation${params.toString() ? `?${params.toString()}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to load task conversation timeline.');
  return res.json();
}

export async function sendConversationMessage(
  taskId: string,
  message: string,
  idempotencyKey?: string
): Promise<{
  success: boolean;
  taskId: string;
  intent: any;
  question?: ConversationMessage;
  answer?: ConversationMessage;
  userMessage?: ConversationMessage;
  coordinatorMessage?: ConversationMessage;
  continuation?: any;
  requiresConfirmation?: boolean;
  suggestedAction?: string;
  instructions?: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/conversation/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message, idempotencyKey })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to send conversation message.');
  }
  return res.json();
}

export async function askAgentQuestion(
  taskId: string,
  question: string,
  idempotencyKey?: string
): Promise<{
  success: boolean;
  taskId: string;
  question: ConversationMessage;
  answer: ConversationMessage;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ question, idempotencyKey })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to query Coordinator.');
  }
  return res.json();
}

export async function fetchHumanReviewStatus(taskId: string): Promise<HumanReviewStatus> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/human-review`);
  if (!res.ok) throw new Error('Failed to load human review status.');
  return res.json();
}

export async function approveTask(
  taskId: string,
  params: {
    withExceptions?: boolean;
    exceptions?: any[];
    message?: string;
    actor?: string;
    idempotencyKey?: string;
  }
): Promise<{
  success: boolean;
  taskId: string;
  decision: HumanDecisionRecord;
  task: TaskRecord;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/approve`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to approve task.');
  }
  return res.json();
}

export async function rejectTask(
  taskId: string,
  params: {
    message?: string;
    actor?: string;
    idempotencyKey?: string;
  }
): Promise<{
  success: boolean;
  taskId: string;
  decision: HumanDecisionRecord;
  task: TaskRecord;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/reject`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to reject task.');
  }
  return res.json();
}

export async function previewRevision(
  taskId: string,
  params: {
    instructions: string;
    isFollowUp?: boolean;
    revisionBudget?: number;
  }
): Promise<{
  success: boolean;
  continuationId: string;
  confirmationToken: string;
  expiresAt: string;
  scopedPlan: any;
  reusedProjectRoot: string;
  existingFilesCount: number;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/revisions/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to preview revision plan.');
  }
  return res.json();
}

export async function confirmRevision(
  taskId: string,
  token: string,
  asyncMode: boolean = true
): Promise<{
  success: boolean;
  continuationId: string;
  status: string;
  parentTaskId: string;
  childTaskId: string;
  childTask?: TaskRecord;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/revisions/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token, async: asyncMode })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to confirm revision.');
  }
  return res.json();
}

export async function cancelContinuation(
  taskId: string,
  tokenOrContinuationId: string
): Promise<{
  success: boolean;
  continuationId: string;
  status: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/revisions/cancel`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token: tokenOrContinuationId, continuationId: tokenOrContinuationId })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to cancel continuation.');
  }
  return res.json();
}

export async function fetchTaskContinuations(taskId: string): Promise<{
  parentTaskId: string;
  count: number;
  continuations: TaskContinuationRecord[];
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/continuations`);
  if (!res.ok) throw new Error('Failed to load task continuations.');
  return res.json();
}

// -------------------------------------------------------------
// PHASE 10.11: EXECUTION ATTEMPTS, CHECKPOINTS & RESUME APIS
// -------------------------------------------------------------

export interface ExecutionAttemptRecord {
  id: string;
  taskId: string;
  attemptNumber: number;
  parentAttemptId?: string | null;
  status: string;
  stage: string;
  agentId?: string | null;
  provider?: string | null;
  sessionId?: string | null;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  softDeadlineMs?: number | null;
  hardDeadlineMs?: number | null;
  timeoutReason?: string | null;
  diagnostics?: any;
}

export interface TaskCheckpointRecord {
  id: string;
  taskId: string;
  attemptId?: string | null;
  checkpointType: string;
  stage: string;
  timestamp: string;
  intentHash?: string | null;
  contractHash?: string | null;
  projectRoot: string;
  workspaceRoot: string;
  workspaceSnapshot?: any;
  contract?: any;
  artifacts?: any[];
  lastMilestone?: string | null;
  pendingCriteria?: any[];
  verifiedOutput?: any;
  resumeStrategy?: string | null;
  resumeEligibility?: string | null;
  eligibilityReasons?: string[];
}

export interface ResumeEligibilityResult {
  taskId: string;
  eligibility: 'RESUME_AVAILABLE' | 'RESUME_REQUIRES_RECONCILIATION' | 'RESUME_BLOCKED' | 'RESUME_UNSUPPORTED';
  canResume: boolean;
  reasons: string[];
  recommendedStrategy: string;
  projectRoot: string;
  preservedDeliverables: Array<{
    path: string;
    size: number;
    mtime: number;
    sha256?: string;
  }>;
  pendingCriteria: any[];
  latestCheckpoint?: TaskCheckpointRecord | null;
  latestAttempt?: ExecutionAttemptRecord | null;
}

export interface ResumePreviewResult {
  success: boolean;
  taskId: string;
  eligibility: string;
  checkpointId?: string | null;
  projectRoot: string;
  recommendedStrategy: string;
  preservedDeliverables: Array<{
    path: string;
    size: number;
    mtime: number;
  }>;
  pendingCriteria: any[];
  budget: {
    category: string;
    planningTimeoutMs: number;
    workerTimeoutMs: number;
    workerSoftDeadlineMs: number;
    noProgressTimeoutMs: number;
    softExtensionMs: number;
    maxSoftExtensions: number;
    verificationTimeoutMs: number;
    testTimeoutMs: number;
  };
  confirmationToken: string;
  confirmationExpiresAt: string;
  instructions: string;
}

export async function fetchTaskAttempts(taskId: string): Promise<{
  taskId: string;
  count: number;
  attempts: ExecutionAttemptRecord[];
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/attempts`);
  if (!res.ok) throw new Error('Failed to load task attempts.');
  return res.json();
}

export async function fetchTaskCheckpoints(taskId: string): Promise<{
  taskId: string;
  count: number;
  checkpoints: TaskCheckpointRecord[];
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/checkpoints`);
  if (!res.ok) throw new Error('Failed to load task checkpoints.');
  return res.json();
}

export async function fetchLatestCheckpoint(taskId: string): Promise<{
  taskId: string;
  checkpoint: TaskCheckpointRecord | null;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/checkpoints/latest`);
  if (!res.ok) throw new Error('Failed to load latest checkpoint.');
  return res.json();
}

export async function fetchResumeEligibility(taskId: string): Promise<{
  taskId: string;
  evaluation: ResumeEligibilityResult;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/resume-eligibility`);
  if (!res.ok) throw new Error('Failed to load resume eligibility.');
  return res.json();
}

export async function previewResume(
  taskId: string,
  params: {
    force?: boolean;
    timeouts?: Record<string, number>;
  } = {}
): Promise<ResumePreviewResult> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/resume/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to preview task resume.');
  }
  return res.json();
}

export async function confirmResume(
  taskId: string,
  token: string,
  options: {
    async?: boolean;
    force?: boolean;
  } = {}
): Promise<{
  success: boolean;
  taskId: string;
  attemptId: string;
  attemptNumber: number;
  status: string;
  message?: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/resume/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token, async: options.async !== false, force: options.force || false })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to confirm task resume.');
  }
  return res.json();
}

export async function cancelResume(taskId: string): Promise<{
  success: boolean;
  taskId: string;
  message: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/resume/cancel`, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to cancel resume.');
  }
  return res.json();
}

// -------------------------------------------------------------
// Provider Runtime Discovery & Preflight Recovery (Phase 10.11.1)
// -------------------------------------------------------------

export interface ProviderRuntime {
  providerId: 'codex' | 'antigravity';
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';
  executablePath: string | null;
  canonicalPath: string | null;
  source: 'USER_CONFIGURED' | 'ENV_VARIABLE' | 'SYSTEM_PATH' | 'KNOWN_INSTALLATION' | 'FALLBACK';
  version: string | null;
  checks: {
    installation: { ok: boolean; error?: string };
    version: { ok: boolean; version?: string; error?: string };
    authentication: { ok: boolean; status: string; error?: string };
    runtime: { ok: boolean; error?: string };
  };
  lastCheck: string;
  lastFailure: string | null;
  failureCode: string | null;
  autoDiscover: boolean;
}

export interface ProviderCandidate {
  path: string;
  version: string | null;
  mtimeMs?: number;
  isCurrent: boolean;
}

export interface ProviderAuditEvent {
  id: string;
  providerId: string;
  previousPath: string | null;
  newPath: string | null;
  source: string;
  versionBefore: string | null;
  versionAfter: string | null;
  healthOutcome: string;
  timestamp: string;
  changedBy: string;
}

export interface PreflightRecoveryPreview {
  ok: boolean;
  eligible: boolean;
  taskId: string;
  token?: string;
  expiresAt?: string;
  reason?: string;
  preview?: {
    prompt: string;
    workspace: string;
    targetPlatform: string;
    deliverableType: string;
    externalFilesCount: number;
    externalFiles: string[];
    providers: {
      codex: { path: string | null; version: string | null; status: string };
      antigravity: { path: string | null; version: string | null; status: string };
    };
    originalFailure: {
      code: string;
      message?: string;
      durationMs?: number;
    };
  };
}

export async function fetchProviderRuntimes(): Promise<{
  success: boolean;
  runtimes: ProviderRuntime[];
  auditLog: ProviderAuditEvent[];
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/providers/runtimes', { headers });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to fetch provider runtimes.');
  }
  return res.json();
}

export async function detectProviderCandidates(id: string): Promise<{
  success: boolean;
  providerId: string;
  count: number;
  candidates: ProviderCandidate[];
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/runtimes/${encodeURIComponent(id)}/detect`, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to detect provider candidates.');
  }
  return res.json();
}

export async function testProviderCandidatePath(id: string, candidatePath: string): Promise<{
  success: boolean;
  providerId: string;
  result: {
    ok: boolean;
    version: string | null;
    canonicalPath: string | null;
    error: string | null;
    failureCode: string | null;
  };
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/runtimes/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ path: candidatePath })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to test provider executable path.');
  }
  return res.json();
}

export async function configureProviderRuntime(
  id: string,
  params: { path?: string | null; autoDiscover?: boolean }
): Promise<{
  success: boolean;
  health: ProviderRuntime;
  auditEvent: ProviderAuditEvent;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/runtimes/${encodeURIComponent(id)}/configure`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to configure provider runtime.');
  }
  return res.json();
}

export async function resetProviderRuntime(id: string): Promise<{
  success: boolean;
  health: ProviderRuntime;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/providers/runtimes/${encodeURIComponent(id)}/reset`, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to reset provider runtime.');
  }
  return res.json();
}

export async function fetchProviderAuditLog(): Promise<{
  success: boolean;
  history: ProviderAuditEvent[];
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/providers/runtimes/audit-log', { headers });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to fetch provider audit log.');
  }
  return res.json();
}

export async function previewPreflightRecovery(taskId: string): Promise<PreflightRecoveryPreview> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recover/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to preview task recovery.');
  }
  return res.json();
}

export async function confirmPreflightRecovery(
  taskId: string,
  token: string
): Promise<{
  success: boolean;
  taskId: string;
  attemptId: string;
  status: string;
}> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recover/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to confirm task recovery.');
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Phase 10.11.3: Validation History, Policy & Safe Revalidation API
// ---------------------------------------------------------------------------

export interface ValidationRunRecord {
  id: string;
  taskId: string;
  attemptId?: string | null;
  runId: string;
  strategy: string;
  command: string;
  exitCode: number;
  durationMs: number;
  resultClassification: string;
  classification?: string;
  isMandatory: boolean;
  passed: boolean;
  executionEnvironment?: any;
  evidenceReferences: string[];
  failureReason?: string | null;
  artifactSnapshotHash?: string | null;
  output: string;
  relevantCriteria: string[];
  runnerIdentity: string;
  triggeredBy?: string;
  createdAt: string;
  executedAt?: string;
}

export interface ValidationPolicyInfo {
  policyId?: string | null;
  version: number;
  taskId: string;
  originalCommand?: string | null;
  effectiveStrategy: string;
  provenance: string;
  userAuthorized: boolean;
  changeRationale?: string | null;
  isLegacyIncompatible: boolean;
  warning?: string | null;
  availableOptions: Array<{
    id: string;
    label: string;
    targetStrategy: string;
    targetCommand: string;
  }>;
  createdAt: string;
  strategy?: string;
  command?: string;
  currentPolicy?: any;
  recommendedStrategy?: string;
}

export async function fetchValidationHistory(taskId: string): Promise<{
  taskId: string;
  validationRuns: ValidationRunRecord[];
  count: number;
  latestRun: ValidationRunRecord | null;
  historicalTestResults: any;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/validation-history`);
  if (!res.ok) throw new Error(`Failed to fetch validation history: ${res.statusText}`);
  return res.json();
}

export async function fetchValidationPolicy(taskId: string): Promise<{
  taskId: string;
  policy: ValidationPolicyInfo;
  history: any[];
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/validation-policy`);
  if (!res.ok) throw new Error(`Failed to fetch validation policy: ${res.statusText}`);
  return res.json();
}

export async function previewValidationPolicy(taskId: string, payload: {
  targetStrategy?: string;
  targetCommand?: string;
  strategy?: string;
  command?: string;
  rationale?: string;
}): Promise<any> {
  const headers = await getHeaders();
  const body = {
    targetStrategy: payload.targetStrategy || payload.strategy,
    targetCommand: payload.targetCommand !== undefined ? payload.targetCommand : payload.command,
    rationale: payload.rationale
  };
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/validation-policy/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to preview validation policy: ${res.statusText}`);
  }
  return res.json();
}

export async function confirmValidationPolicy(taskId: string, payload: {
  targetStrategy?: string;
  targetCommand?: string;
  strategy?: string;
  command?: string;
  rationale?: string;
  autoRevalidate?: boolean;
}): Promise<any> {
  const headers = await getHeaders();
  const body = {
    targetStrategy: payload.targetStrategy || payload.strategy,
    targetCommand: payload.targetCommand !== undefined ? payload.targetCommand : payload.command,
    rationale: payload.rationale,
    autoRevalidate: payload.autoRevalidate
  };
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/validation-policy/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to confirm validation policy: ${res.statusText}`);
  }
  return res.json();
}

export async function previewRevalidation(taskId: string, options: any = {}): Promise<any> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/revalidate/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to preview revalidation: ${res.statusText}`);
  }
  return res.json();
}

export async function confirmRevalidation(taskId: string, token: string, options: any = {}): Promise<any> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/revalidate/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token, ...options })
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to confirm revalidation: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchVerificationAssessment(taskId: string): Promise<any> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/verification-assessment`);
  if (!res.ok) throw new Error(`Failed to fetch verification assessment: ${res.statusText}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Phase 10.12: Task Milestones & Autonomous Recovery Client APIs
// ---------------------------------------------------------------------------

export async function getTaskMilestones(taskId: string): Promise<{
  taskId: string;
  activeMilestoneId: string | null;
  milestones: TaskMilestone[];
  totalCount: number;
  passedCount: number;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/milestones`);
  if (!res.ok) throw new Error(`Failed to fetch task milestones: ${res.statusText}`);
  return res.json();
}

export async function getTaskMilestone(taskId: string, milestoneId: string): Promise<{
  taskId: string;
  milestone: TaskMilestone;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/milestones/${encodeURIComponent(milestoneId)}`);
  if (!res.ok) throw new Error(`Failed to fetch task milestone: ${res.statusText}`);
  return res.json();
}

export async function getTaskRecoveryPolicy(taskId: string): Promise<{
  taskId: string;
  policy: TaskRecoveryPolicy;
  autoRecoveryStatus: string;
  recoveryAttemptsCount: number;
}> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery-policy`);
  if (!res.ok) throw new Error(`Failed to fetch task recovery policy: ${res.statusText}`);
  return res.json();
}

export async function updateTaskRecoveryPolicy(
  taskId: string,
  policyUpdates: Partial<TaskRecoveryPolicy>
): Promise<{ success: boolean; taskId: string; policy: TaskRecoveryPolicy }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery-policy`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(policyUpdates)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to update recovery policy: ${res.statusText}`);
  }
  return res.json();
}

export async function pauseTaskRecovery(taskId: string): Promise<{ success: boolean; taskId: string; autoRecoveryStatus: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery/pause`, {
    method: 'POST',
    headers
  });
  if (!res.ok) throw new Error(`Failed to pause task recovery: ${res.statusText}`);
  return res.json();
}

export async function resumeTaskRecovery(taskId: string): Promise<{ success: boolean; taskId: string; autoRecoveryStatus: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery/resume`, {
    method: 'POST',
    headers
  });
  if (!res.ok) throw new Error(`Failed to resume task recovery: ${res.statusText}`);
  return res.json();
}

export async function cancelTaskRecovery(taskId: string): Promise<{ success: boolean; taskId: string; autoRecoveryStatus: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery/cancel`, {
    method: 'POST',
    headers
  });
  if (!res.ok) throw new Error(`Failed to cancel task recovery: ${res.statusText}`);
  return res.json();
}

export async function authorizeTaskRecoveryPolicy(
  taskId: string,
  options: {
    approvedBy?: string;
    maxRecoveryAttempts?: number;
    maxWallClockMs?: number;
    maxWorkerMs?: number;
    allowedClassifications?: string[];
    expiresAt?: string;
  } = {}
): Promise<{ success: boolean; taskId: string; policy: TaskRecoveryPolicy; authorizationStatus: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery-policy/authorize`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to authorize recovery policy: ${res.statusText}`);
  }
  return res.json();
}

export async function revokeTaskRecoveryPolicy(
  taskId: string,
  options: {
    revokedBy?: string;
    reason?: string;
  } = {}
): Promise<{ success: boolean; taskId: string; policy: TaskRecoveryPolicy; authorizationStatus: string }> {
  const headers = await getHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/recovery-policy/revoke`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options)
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Failed to revoke recovery policy: ${res.statusText}`);
  }
  return res.json();
}





