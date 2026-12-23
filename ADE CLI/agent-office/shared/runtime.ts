/**
 * Phase 6A: Multi-Account Runtime Isolation & Authentication Management
 *
 * Core shared contracts, types, and validators for:
 * - Runtime Profiles & Multi-Account Isolation
 * - Authentication Verification Models
 * - Independent Agent Runner IPC contracts
 */

export type RuntimeProvider = 'antigravity' | 'goose' | 'codex' | 'claude' | 'other';

export type AuthenticationMethod =
  | 'google-oauth'
  | 'gemini-enterprise'
  | 'gemini-api-key'
  | 'adc'
  | 'other';

export type IsolationMethod =
  | 'native-token-profile'
  | 'windows-user'
  | 'virtual-machine'
  | 'process-environment'
  | 'single-host'
  | 'unknown';

export type VerificationStatus = 'verified' | 'unverified' | 'unavailable' | 'revoked';

export type RuntimeStatus = 'online' | 'offline' | 'degraded';

export interface RuntimeProfile {
  runtimeProfileId: string;
  displayLabel: string;
  provider: RuntimeProvider;
  authenticationMethod: AuthenticationMethod;
  isolationMethod: IsolationMethod;
  osUserContextId?: string;
  executablePath?: string;
  runnerEndpoint?: string;
  verificationStatus: VerificationStatus;
  verificationMethod?: string;
  verifiedAccountIdentity?: string;
  lastVerifiedAt?: string;
  status: RuntimeStatus;
  allowedWorkspacePaths: string[];
  associatedAgentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RunnerRegistrationRequest {
  runtimeProfileId: string;
  displayLabel: string;
  provider: RuntimeProvider;
  authenticationMethod: AuthenticationMethod;
  isolationMethod: IsolationMethod;
  osUserContextId: string;
  executablePath?: string;
  runnerEndpoint: string;
  runnerAuthToken: string;
  allowedWorkspacePaths: string[];
  verificationEvidence?: {
    method: string;
    accountIdentity?: string;
    details?: Record<string, unknown>;
  };
}

export interface RunnerDispatchTaskRequest {
  taskId: string;
  executionId: string;
  title: string;
  prompt: string;
  workspacePath: string;
  timeoutMs?: number;
  environmentVariables?: Record<string, string>;
}

export interface RunnerTaskResultReport {
  taskId: string;
  executionId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'timed_out';
  exitCode: number;
  durationMs: number;
  workerPid: number;
  osUserContextId: string;
  resultSummary?: string;
  errorSummary?: string;
  artifacts: Array<{
    path: string;
    name: string;
    sizeBytes: number;
    sha256?: string;
  }>;
}

export function validateRuntimeProfile(profile: Partial<RuntimeProfile>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!profile.runtimeProfileId || typeof profile.runtimeProfileId !== 'string' || !profile.runtimeProfileId.trim()) {
    errors.push('runtimeProfileId is required');
  }

  if (!profile.displayLabel || typeof profile.displayLabel !== 'string' || !profile.displayLabel.trim()) {
    errors.push('displayLabel is required');
  }

  const validProviders: RuntimeProvider[] = ['antigravity', 'goose', 'codex', 'claude', 'other'];
  if (!profile.provider || !validProviders.includes(profile.provider)) {
    errors.push(`Invalid provider: ${profile.provider}`);
  }

  const validAuthMethods: AuthenticationMethod[] = [
    'google-oauth',
    'gemini-enterprise',
    'gemini-api-key',
    'adc',
    'other',
  ];
  if (!profile.authenticationMethod || !validAuthMethods.includes(profile.authenticationMethod)) {
    errors.push(`Invalid authenticationMethod: ${profile.authenticationMethod}`);
  }

  const validIsolationMethods: IsolationMethod[] = [
    'native-token-profile',
    'windows-user',
    'virtual-machine',
    'process-environment',
    'single-host',
    'unknown',
  ];
  if (!profile.isolationMethod || !validIsolationMethods.includes(profile.isolationMethod)) {
    errors.push(`Invalid isolationMethod: ${profile.isolationMethod}`);
  }

  return { valid: errors.length === 0, errors };
}

export interface PlannedRoutingPreview {
  routingMode: 'explicit' | 'auto_schedule';
  targetProfileId?: string;
  targetProfileDisplayLabel?: string;
  predictedProfileId: string;
  predictedProfileDisplayLabel: string;
  decisionRationale: string;
  isVerified: boolean;
  isOnline: boolean;
  verificationMethod?: string;
  runnerEndpoint?: string;
  osUserContextId?: string;
  allowed: boolean;
  error?: string;
}

/**
 * Authoritative, centralized routing resolution and pre-dispatch preview engine.
 * Evaluates candidate runtime profiles against task requirements, agent associations,
 * and department affinities to determine the intended execution environment.
 */
export function resolvePlannedRouting(
  task: {
    requiredRuntimeProfileId?: string | null;
    executionProfileId?: string | null;
    requiredDepartment?: string | null;
    workspacePath?: string | null;
    assignedAgentName?: string | null;
    assignedInstanceId?: string | null;
  },
  agent:
    | {
        agentName?: string | null;
        instanceId?: string | null;
        department?: string | null;
        runtimeProfileId?: string | null;
        profileLabel?: string | null;
      }
    | undefined,
  profiles: RuntimeProfile[],
): PlannedRoutingPreview {
  const isExplicit = Boolean(task.requiredRuntimeProfileId && task.requiredRuntimeProfileId.trim());
  const targetProfileId = isExplicit ? task.requiredRuntimeProfileId!.trim() : undefined;
  let resolvedProfileId = targetProfileId || task.executionProfileId?.trim();
  let rationale = '';

  const agentName = (agent?.agentName || task.assignedAgentName || '').trim();
  const instanceId = (agent?.instanceId || task.assignedInstanceId || '').trim();
  const lowerAgentName = agentName.toLowerCase();
  const lowerInstanceId = instanceId.toLowerCase();

  if (!resolvedProfileId) {
    if (agent?.runtimeProfileId) {
      resolvedProfileId = agent.runtimeProfileId;
      rationale = `Agent bound runtime profile: ${resolvedProfileId}`;
    } else if (agentName || lowerInstanceId) {
      // Find candidate profiles where agent is associated
      const candidates = profiles.filter((p) =>
        p.associatedAgentIds &&
        p.associatedAgentIds.some(
          (id) =>
            id.trim().toLowerCase() === lowerAgentName ||
            (lowerInstanceId && id.trim().toLowerCase() === lowerInstanceId),
        ),
      );

      if (candidates.length === 1) {
        resolvedProfileId = candidates[0].runtimeProfileId;
        rationale = `Agent "${agentName}" single association: ${candidates[0].displayLabel}`;
      } else if (candidates.length > 1) {
        // Disambiguation for multi-bound agent (e.g. Athena in Host vs Isolated Runner)
        const dept = (task.requiredDepartment || agent?.department || '').toLowerCase();
        if (dept.includes('research')) {
          const research = candidates.find((p) => p.runtimeProfileId === 'profile-research-isolated');
          resolvedProfileId = research ? research.runtimeProfileId : candidates[0].runtimeProfileId;
          rationale = `${agentName || 'Agent'} + Research & Analysis runtime affinity`;
        } else {
          const host = candidates.find((p) => p.runtimeProfileId === 'profile-host-default');
          resolvedProfileId = host ? host.runtimeProfileId : candidates[0].runtimeProfileId;
          rationale = `${agentName || 'Agent'} host default affinity`;
        }
      } else if (agent?.profileLabel) {
        const needle = agent.profileLabel.trim().toLowerCase();
        const match = profiles.find(
          (p) =>
            p.runtimeProfileId.toLowerCase() === needle ||
            p.displayLabel.toLowerCase() === needle ||
            p.displayLabel.toLowerCase().includes(needle),
        );
        if (match) {
          resolvedProfileId = match.runtimeProfileId;
          rationale = `Agent profile label match: ${match.displayLabel}`;
        }
      }
    }

    if (!resolvedProfileId) {
      resolvedProfileId = 'profile-host-default';
      rationale = 'Auto-Schedule default host profile';
    }
  } else {
    rationale = `Explicit operator selection: ${targetProfileId}`;
  }

  // Normalize host aliases
  if (resolvedProfileId.toLowerCase() === 'host-default' || resolvedProfileId.toLowerCase() === 'default') {
    resolvedProfileId = 'profile-host-default';
  }

  const needle = resolvedProfileId.toLowerCase();
  const profile = profiles.find(
    (p) => p.runtimeProfileId.toLowerCase() === needle || p.displayLabel.toLowerCase() === needle,
  );

  if (!profile) {
    return {
      routingMode: isExplicit ? 'explicit' : 'auto_schedule',
      targetProfileId,
      predictedProfileId: resolvedProfileId,
      predictedProfileDisplayLabel: resolvedProfileId,
      decisionRationale: rationale,
      isVerified: false,
      isOnline: false,
      allowed: false,
      error: `Runtime profile "${resolvedProfileId}" is not registered in runtime profiles. Silently executing under host default profile is rejected by security policy.`,
    };
  }

  const isVerified = profile.verificationStatus === 'verified';
  const isOnline = profile.status === 'online';

  if (!isVerified) {
    return {
      routingMode: isExplicit ? 'explicit' : 'auto_schedule',
      targetProfileId,
      targetProfileDisplayLabel: profile.displayLabel,
      predictedProfileId: profile.runtimeProfileId,
      predictedProfileDisplayLabel: profile.displayLabel,
      decisionRationale: rationale,
      isVerified: false,
      isOnline,
      verificationMethod: profile.verificationMethod,
      runnerEndpoint: profile.runnerEndpoint,
      osUserContextId: profile.osUserContextId,
      allowed: false,
      error: `Account profile isolation error: Profile "${profile.displayLabel}" is in status "${profile.verificationStatus}". Silently executing under host default profile is rejected by security policy.`,
    };
  }

  // Check agent association if explicit
  const isAssociated =
    !agentName && !lowerInstanceId
      ? true
      : (agent?.runtimeProfileId && agent.runtimeProfileId.toLowerCase() === profile.runtimeProfileId.toLowerCase()) ||
        (profile.associatedAgentIds &&
          profile.associatedAgentIds.some(
            (id) =>
              id.trim().toLowerCase() === lowerAgentName ||
              (lowerInstanceId && id.trim().toLowerCase() === lowerInstanceId),
          ));

  if (isExplicit && !isAssociated && (agentName || lowerInstanceId)) {
    return {
      routingMode: 'explicit',
      targetProfileId,
      targetProfileDisplayLabel: profile.displayLabel,
      predictedProfileId: profile.runtimeProfileId,
      predictedProfileDisplayLabel: profile.displayLabel,
      decisionRationale: rationale,
      isVerified,
      isOnline,
      verificationMethod: profile.verificationMethod,
      runnerEndpoint: profile.runnerEndpoint,
      osUserContextId: profile.osUserContextId,
      allowed: false,
      error: `Account profile routing mismatch: Agent "${agentName}" is not associated with required runtime profile "${profile.displayLabel}". Dispatch rejected by security policy.`,
    };
  }

  if (profile.runnerEndpoint && !isOnline) {
    return {
      routingMode: isExplicit ? 'explicit' : 'auto_schedule',
      targetProfileId,
      targetProfileDisplayLabel: profile.displayLabel,
      predictedProfileId: profile.runtimeProfileId,
      predictedProfileDisplayLabel: profile.displayLabel,
      decisionRationale: rationale,
      isVerified: true,
      isOnline: false,
      verificationMethod: profile.verificationMethod,
      runnerEndpoint: profile.runnerEndpoint,
      osUserContextId: profile.osUserContextId,
      allowed: false,
      error: `Runner endpoint offline error: Profile "${profile.displayLabel}" endpoint "${profile.runnerEndpoint}" is offline. Dispatch rejected by fail-closed policy.`,
    };
  }

  return {
    routingMode: isExplicit ? 'explicit' : 'auto_schedule',
    targetProfileId,
    targetProfileDisplayLabel: profile.displayLabel,
    predictedProfileId: profile.runtimeProfileId,
    predictedProfileDisplayLabel: profile.displayLabel,
    decisionRationale: rationale,
    isVerified: true,
    isOnline,
    verificationMethod: profile.verificationMethod,
    runnerEndpoint: profile.runnerEndpoint,
    osUserContextId: profile.osUserContextId,
    allowed: true,
  };
}
