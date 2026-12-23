/**
 * ADE Task Dispatcher
 *
 * Dispatches tasks to agents via the supported ADE CLI worker execution path,
 * tracks active processes, captures execution summaries, and enforces bounded concurrency.
 */

import { type ChildProcess, spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import type { ADEAgentIdentity } from '../../shared/identity.js';
import {
  resolvePlannedRouting,
  type RunnerDispatchTaskRequest,
  type RunnerTaskResultReport,
} from '../../shared/runtime.js';
import type { ADETask, ADETaskExecution, TaskStatus } from '../../shared/task.js';
import type { CollaborationManager } from './collaborationManager.js';
import type { CapabilityRepository, RuntimeProfileRepository } from './db/repositories.js';
import type { IdentityRegistry } from './identityRegistry.js';
import type { TaskManager } from './taskManager.js';

export interface DispatcherOptions {
  taskManager: TaskManager;
  identityRegistry: IdentityRegistry;
  collaborationManager?: CollaborationManager;
  runtimeRepo?: RuntimeProfileRepository;
  capabilityRepo?: CapabilityRepository;
  maxConcurrency?: number;
  mockMode?: boolean; // For controlled unit tests
  workerTimeoutMs?: number;
}

export interface ActiveWorker {
  taskId: string;
  instanceId: string;
  process: ChildProcess | null;
  pid: number | null;
  startedAt: number;
  stdout: string[];
  stderr: string[];
  timer?: NodeJS.Timeout | null;
}

export class TaskDispatcher {
  private taskManager: TaskManager;
  private identityRegistry: IdentityRegistry;
  private collaborationManager?: CollaborationManager;
  private runtimeRepo?: RuntimeProfileRepository;
  private capabilityRepo?: CapabilityRepository;
  private maxConcurrency: number;
  private mockMode: boolean;
  private workerTimeoutMs: number;

  private activeWorkers = new Map<string, ActiveWorker>(); // taskId -> ActiveWorker
  private runnerTokens = new Map<string, string>(); // profileId -> authToken
  private queueProcessing = false;

  constructor(options: DispatcherOptions) {
    this.taskManager = options.taskManager;
    this.identityRegistry = options.identityRegistry;
    this.collaborationManager = options.collaborationManager;
    this.runtimeRepo = options.runtimeRepo;
    this.capabilityRepo = options.capabilityRepo;
    this.maxConcurrency = options.maxConcurrency || 5;
    this.mockMode = Boolean(options.mockMode);
    this.workerTimeoutMs = options.workerTimeoutMs || 120000;
  }

  /**
   * Sets pre-shared authentication token for an external runner daemon.
   */
  public setRunnerToken(profileId: string, token: string): void {
    this.runnerTokens.set(profileId, token);
  }

  /**
   * Sets mock mode (used in automated unit/integration tests).
   */
  public setMockMode(mock: boolean): void {
    this.mockMode = mock;
  }

  /**
   * Returns currently active workers.
   */
  public getActiveWorkers(): ActiveWorker[] {
    return [...this.activeWorkers.values()];
  }

  /**
   * Dispatches a specific task by ID.
   */
  public async dispatchTask(taskId: string): Promise<{ success: boolean; message: string }> {
    const task = this.taskManager.getTask(taskId);
    if (!task) {
      return { success: false, message: `Task not found: ${taskId}` };
    }

    if (task.status === 'running') {
      return { success: false, message: `Task ${taskId} is already running` };
    }

    if (task.status === 'completed' || task.status === 'cancelled') {
      return { success: false, message: `Task ${taskId} is in terminal state: ${task.status}` };
    }

    if (task.requiresApproval && task.status === 'waiting_approval') {
      return { success: false, message: `Task ${taskId} is awaiting approval before dispatch` };
    }

    // Phase 4: Dependency-aware scheduling
    if (Array.isArray(task.dependencyTaskIds) && task.dependencyTaskIds.length > 0) {
      const incomplete = task.dependencyTaskIds.filter((depId) => {
        const dep = this.taskManager.getTask(depId);
        return !dep || dep.status !== 'completed';
      });

      if (incomplete.length > 0) {
        this.taskManager.updateTask(taskId, {
          status: 'blocked',
          assignmentReason: `Blocked waiting for completion of dependencies: ${incomplete.join(', ')}`,
        });
        return {
          success: false,
          message: `Task ${taskId} is blocked by incomplete dependencies: ${incomplete.join(', ')}`,
        };
      }
    }

    // Check concurrency limit
    if (this.activeWorkers.size >= this.maxConcurrency) {
      this.taskManager.updateTask(taskId, {
        status: 'queued',
        assignmentReason: `Concurrency limit (${this.maxConcurrency}) reached; queued for next available slot`,
      });
      return { success: true, message: `Task ${taskId} queued (concurrency limit reached)` };
    }

    // Resolve or schedule agent
    let agent: ADEAgentIdentity | undefined;
    if (task.assignedInstanceId) {
      agent = this.identityRegistry.get(task.assignedInstanceId);
    }

    if (!agent && (task.assignedAgentName || task.agentId)) {
      const searchName = (task.assignedAgentName || task.agentId || '').trim().toLowerCase();
      agent = this.identityRegistry.list().find(
        (a) =>
          a.agentName.trim().toLowerCase() === searchName ||
          a.instanceId.trim().toLowerCase() === searchName,
      );
    }

    if (!agent) {
      const targetAgentName = (task.assignedAgentName || task.agentId || task.assignedInstanceId || '').trim();
      if (targetAgentName) {
        // Explicitly assigned agent identity
        agent = {
          schemaVersion: 1,
          instanceId: task.assignedInstanceId || targetAgentName,
          agentName: targetAgentName,
          runtime: (task.requiredRuntime as any) || 'antigravity',
          processId: 0,
          role: task.requiredRole || 'Implementation Worker',
          department: task.requiredDepartment || 'Research & Analysis',
          source: 'manual',
          registeredAt: task.createdAt || new Date().toISOString(),
          lastHeartbeatAt: new Date().toISOString(),
        };
      }
    }

    if (!agent) {
      // Auto-schedule
      const available = this.identityRegistry.list({ activeOnly: true });
      const runtimeProfiles = this.runtimeRepo ? this.runtimeRepo.listProfiles() : undefined;

      let agentCapsMap: Map<string, string[]> | undefined;
      if (this.capabilityRepo && task.requiredCapabilities && task.requiredCapabilities.length > 0) {
        agentCapsMap = new Map();
        const allCaps = this.capabilityRepo.listCapabilities();
        for (const cap of allCaps) {
          const list = agentCapsMap.get(cap.agentId) || [];
          list.push(cap.capabilityKey);
          agentCapsMap.set(cap.agentId, list);
        }
      }

      const matches = this.taskManager.findEligibleAgents(task, available, runtimeProfiles, agentCapsMap);
      const best = matches.find((m) => m.eligible);

      if (best) {
        agent = best.agent;
        this.taskManager.assignTask(task.taskId, agent, 'automatic', best.matchReasons.join('; '));
      } else {
        // No eligible active agent right now; keep in queued status
        this.taskManager.updateTask(taskId, {
          status: 'queued',
          assignmentReason: 'No compatible active agent available; queued awaiting agent connection',
        });
        return { success: false, message: 'No eligible agent available; task remains in queue' };
      }
    }

    // Execute worker
    return this.executeWorker(task, agent);
  }

  /**
   * Validates workspace path for security:
   * 1. Must exist on disk.
   * 2. Must be an absolute path.
   * 3. Cannot be a critical system directory (C:\, C:\Windows, C:\Program Files, etc.).
   * 4. Resolves symlinks via fs.realpathSync and checks for escaping traversal.
   */
  public static validateWorkspace(targetPath: string): { valid: boolean; normalizedPath?: string; error?: string } {
    if (!targetPath || typeof targetPath !== 'string') {
      return { valid: false, error: 'Workspace path must be a non-empty string' };
    }

    try {
      const resolved = path.resolve(targetPath);
      if (!fs.existsSync(resolved)) {
        return { valid: false, error: `Workspace path does not exist: ${resolved}` };
      }

      const real = fs.realpathSync(resolved);
      const normalized = real.replace(/\\/g, '/');
      const lower = normalized.toLowerCase();

      // Reject filesystem drive roots, e.g. "C:/" or "D:/" or "/"
      if (/^[a-zA-Z]:\/?$/.test(normalized) || normalized === '/') {
        return { valid: false, error: `Direct execution in filesystem root (${real}) is prohibited by security policy` };
      }

      // Reject critical OS locations
      const forbiddenPrefixes = [
        'c:/windows',
        'c:/program files',
        'c:/program files (x86)',
        'c:/recovery',
        '/etc',
        '/bin',
        '/sbin',
        '/usr',
        '/var',
      ];
      for (const prefix of forbiddenPrefixes) {
        if (lower === prefix || lower.startsWith(prefix + '/')) {
          return { valid: false, error: `Access to system directory (${real}) is prohibited by security policy` };
        }
      }

      return { valid: true, normalizedPath: real };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { valid: false, error: `Workspace path resolution error: ${msg}` };
    }
  }

  /**
   * Evaluates account profile binding:
   * Checks whether the target agent's requested profile can be independently bound or is verified.
   * If unverified or unsupported, rejects execution to prevent cross-account credential leakage.
   */
  public static evaluateProfileBinding(
    agent: ADEAgentIdentity,
    task: ADETask,
  ): { allowed: boolean; profileId: string; verified: boolean; error?: string } {
    const rawProfile = task.requiredRuntimeProfileId || task.executionProfileId || agent.profileLabel || 'profile-host-default';
    const profileId = String(rawProfile).trim();

    // Default host profile is verified and active on the host machine
    const isHostDefault =
      profileId.toLowerCase() === 'profile-host-default' ||
      profileId.toLowerCase() === 'host-default' ||
      profileId.toLowerCase() === 'default' ||
      profileId.toLowerCase() === 'account production alpha' ||
      profileId.toLowerCase() === 'account a';

    // If an explicit unverified secondary account (e.g. Account B, Account C, Personal) is requested,
    // the system MUST NOT silently execute under host default profile.
    if (!isHostDefault && (
      profileId.toLowerCase().includes('account b') ||
      profileId.toLowerCase().includes('account c') ||
      profileId.toLowerCase().includes('personal') ||
      profileId.toLowerCase().includes('secondary') ||
      profileId.toLowerCase().includes('isolated') ||
      profileId.toLowerCase().includes('research')
    )) {
      return {
        allowed: false,
        profileId,
        verified: false,
        error: `Account profile isolation error: Profile "${profileId}" cannot be verified or bound independently in current runtime environment. Silently executing under host default profile is rejected by security policy.`,
      };
    }

    return {
      allowed: true,
      profileId,
      verified: isHostDefault,
    };
  }

  /**
   * Evaluates authoritative profile binding using repository and registered runner daemons.
   */
  public resolveProfileBinding(
    agent: ADEAgentIdentity,
    task: ADETask,
  ): {
    allowed: boolean;
    profileId: string;
    verified: boolean;
    runnerEndpoint?: string;
    runnerAuthToken?: string;
    osUserContextId?: string;
    routingRationale?: string;
    error?: string;
  } {
    if (this.runtimeRepo) {
      const profiles = this.runtimeRepo.listProfiles();
      const preview = resolvePlannedRouting(task, agent, profiles);

      if (!preview.allowed) {
        return {
          allowed: false,
          profileId: preview.predictedProfileId,
          verified: preview.isVerified,
          routingRationale: preview.decisionRationale,
          error: preview.error,
        };
      }

      return {
        allowed: true,
        profileId: preview.predictedProfileId,
        verified: preview.isVerified,
        runnerEndpoint: preview.runnerEndpoint,
        runnerAuthToken: this.runnerTokens.get(preview.predictedProfileId) || (preview as any).runnerAuthToken,
        osUserContextId: preview.osUserContextId,
        routingRationale: preview.decisionRationale,
      };
    }

    return TaskDispatcher.evaluateProfileBinding(agent, task);
  }

  /**
   * Executes the worker process for a task.
   */
  private async executeWorker(
    task: ADETask,
    agent: ADEAgentIdentity,
  ): Promise<{ success: boolean; message: string }> {
    // 1. Workspace Security Validation
    const wsValidation = TaskDispatcher.validateWorkspace(task.workspacePath || agent.workspacePath || process.cwd());
    if (!wsValidation.valid || !wsValidation.normalizedPath) {
      const errMsg = wsValidation.error || 'Invalid workspace';
      this.taskManager.updateTask(task.taskId, {
        status: 'failed',
        errorSummary: errMsg,
      });
      return { success: false, message: errMsg };
    }
    const workspace = wsValidation.normalizedPath;

    // 2. Profile Binding Evaluation
    const profileBinding = this.resolveProfileBinding(agent, task);
    if (!profileBinding.allowed) {
      const errMsg = profileBinding.error || 'Profile binding error';
      this.taskManager.updateTask(task.taskId, {
        status: 'failed',
        errorSummary: errMsg,
        profileVerified: false,
        executionProfileId: profileBinding.profileId,
        requiredRuntimeProfileId: profileBinding.profileId,
        routingDecisionRationale: 'UNVERIFIED_ACCOUNT_DISPATCH_REJECTED',
      });
      return { success: false, message: errMsg };
    }

    // 3. Execution ID and Accounting
    const executionId = `exec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = new Date().toISOString();

    const executionRecord: ADETaskExecution = {
      executionId,
      taskId: task.taskId,
      agentId: agent.agentName,
      instanceId: agent.instanceId,
      residentPid: agent.processId > 0 ? agent.processId : undefined,
      workerPid: undefined,
      executionProfileId: profileBinding.profileId,
      profileVerified: profileBinding.verified,
      boundRuntimeProfileId: profileBinding.profileId,
      runnerEndpoint: profileBinding.runnerEndpoint,
      osUserContextId: profileBinding.osUserContextId,
      runtime: agent.runtime || task.requiredRuntime || 'antigravity',
      workspacePath: workspace,
      startedAt,
      status: 'running',
      artifacts: [],
    };
    const updatedHistory = [...(task.executionHistory || []), executionRecord];

    // Mark task running with explicit separation of residentPid and workerPid
    this.taskManager.updateTask(task.taskId, {
      status: 'running',
      agentId: agent.agentName,
      assignedInstanceId: agent.instanceId,
      assignedAgentName: agent.agentName,
      residentPid: agent.processId > 0 ? agent.processId : undefined,
      workerPid: undefined,
      assignedPid: agent.processId > 0 ? agent.processId : undefined,
      currentExecutionId: executionId,
      executionProfileId: profileBinding.profileId,
      profileVerified: profileBinding.verified,
      boundRuntimeProfileId: profileBinding.profileId,
      runnerEndpoint: profileBinding.runnerEndpoint,
      osUserContextId: profileBinding.osUserContextId,
      routingDecisionRationale: profileBinding.routingRationale || 'ROUTING_RESOLVED',
      executionHistory: updatedHistory,
      startedAt,
    });

    if (this.mockMode) {
      executionRecord.workerPid = 99999;
      this.taskManager.updateTask(task.taskId, {
        workerPid: 99999,
        executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
      });
      // Mock execution for fast, deterministic, credential-free testing
      const mockTimer = setTimeout(() => {
        this.activeWorkers.delete(task.taskId);
        const currentTask = this.taskManager.getTask(task.taskId);
        if (currentTask && currentTask.status === 'running') {
          const completedAt = new Date().toISOString();
          const durationMs = Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime());
          executionRecord.completedAt = completedAt;
          executionRecord.durationMs = durationMs;
          executionRecord.exitCode = 0;
          executionRecord.status = 'completed';
          executionRecord.resultSummary = `Mock task completed successfully for "${task.title}"`;
          executionRecord.boundRuntimeProfileId = profileBinding.profileId;
          executionRecord.osUserContextId = profileBinding.osUserContextId;
          executionRecord.runnerEndpoint = profileBinding.runnerEndpoint;

          this.taskManager.updateTask(task.taskId, {
            status: 'completed',
            completedAt,
            durationMs,
            resultSummary: executionRecord.resultSummary,
            boundRuntimeProfileId: profileBinding.profileId,
            osUserContextId: profileBinding.osUserContextId,
            runnerEndpoint: profileBinding.runnerEndpoint,
            routingDecisionRationale: `MOCK_EXECUTION_COMPLETED: profile=${profileBinding.profileId}`,
            executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
          });

          if (this.capabilityRepo && task.requiredCapabilities && task.requiredCapabilities.length > 0) {
            for (const capKey of task.requiredCapabilities) {
              try {
                this.capabilityRepo.recordExecutionEvidence({
                  agentId: agent.agentName,
                  capabilityKeyOrId: capKey,
                  taskId: task.taskId,
                  executionId: executionRecord.executionId,
                  outcome: 'success',
                  evidenceSource: 'task_execution',
                });
              } catch {
                /* capability key might not be registered; ignore */
              }
            }
          }

          if (this.collaborationManager) {
            try {
              this.collaborationManager.postMessage({
                conversationId: `conv-${task.taskId}`,
                senderAgentId: agent.agentName || agent.instanceId,
                senderAgentName: agent.agentName,
                recipientTeam: agent.department || 'Executive / Orchestration',
                taskId: task.taskId,
                parentTaskId: task.parentTaskId,
                messageType: 'progress_update',
                content: `Task "${task.title}" completed successfully. ${executionRecord.resultSummary || ''}`,
              });
            } catch {
              /* ignore */
            }
          }
        }
        this.processQueue();
      }, 50);

      const activeWorker: ActiveWorker = {
        taskId: task.taskId,
        instanceId: agent.instanceId,
        process: null,
        pid: 99999,
        startedAt: Date.now(),
        stdout: [`[MockWorker] Executing task "${task.title}"`],
        stderr: [],
        timer: mockTimer,
      };
      this.activeWorkers.set(task.taskId, activeWorker);

      return { success: true, message: `Dispatched in mock mode to ${agent.agentName}` };
    }

    // Phase 6A: If routed to an external isolated runner daemon, dispatch via loopback HTTP IPC
    if (profileBinding.runnerEndpoint) {
      return this.dispatchToRunner(
        task,
        agent,
        profileBinding as { profileId: string; verified: boolean; runnerEndpoint: string; runnerAuthToken?: string },
        workspace,
        executionId,
        startedAt,
        executionRecord,
        updatedHistory,
      );
    }

    // Production execution via child_process.spawn
    const runtime = agent.runtime || task.requiredRuntime || 'antigravity';
    const env = {
      ...process.env,
      AGY_PROFILE_LABEL: profileBinding.profileId,
      ADE_AGENT_NAME: agent.agentName,
      ADE_ROLE: agent.role,
      ADE_DEPARTMENT: agent.department,
      ADE_TASK_ID: task.taskId,
      ADE_INSTANCE_ID: agent.instanceId,
      ADE_EXECUTION_ID: executionId,
    };

    let cmd = 'cmd.exe';
    let args: string[] = [];
    const promptText = (task.description || task.title || '').trim();

    if (runtime === 'antigravity') {
      const defaultAgy = path.join(
        process.env.LOCALAPPDATA || 'C:\\Users\\berto\\AppData\\Local',
        'agy',
        'bin',
        'agy.exe',
      );
      cmd = fs.existsSync(defaultAgy) ? defaultAgy : 'agy.exe';

      // Security Hardening: Least-Privilege Sandbox
      // Dangerous permission bypass is ONLY enabled if explicit administrative approval was granted.
      const isPrivilegedBypassAuthorized =
        Boolean(task.requiresApproval && task.approvalId) &&
        task.status === 'running';

      args = ['--sandbox'];
      if (isPrivilegedBypassAuthorized) {
        args.push('--dangerously-skip-permissions');
      }

      args.push('-p', promptText);
    } else if (runtime === 'goose') {
      cmd = 'goose';
      args = ['run', '--text', promptText];
    } else {
      cmd = 'cmd.exe';
      args = ['/c', 'echo', `[ADE Worker] Executed task: ${task.title}`];
    }

    try {
      const proc = spawn(cmd, args, {
        cwd: workspace,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      const activeWorker: ActiveWorker = {
        taskId: task.taskId,
        instanceId: agent.instanceId,
        process: proc,
        pid: proc.pid || null,
        startedAt: Date.now(),
        stdout: [],
        stderr: [],
      };

      this.activeWorkers.set(task.taskId, activeWorker);

      executionRecord.workerPid = proc.pid || undefined;
      executionRecord.executionCommand = [cmd, ...args].join(' ');

      if (proc.pid) {
        this.taskManager.updateTask(task.taskId, {
          workerPid: proc.pid,
          assignedPid: proc.pid,
          executionCommand: executionRecord.executionCommand,
          executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
        });
      }

      // Collect outputs (bounded to prevent memory bloat)
      proc.stdout?.on('data', (chunk) => {
        const text = chunk.toString();
        activeWorker.stdout.push(text);
        if (activeWorker.stdout.length > 50) activeWorker.stdout.shift();
      });

      proc.stderr?.on('data', (chunk) => {
        const text = chunk.toString();
        activeWorker.stderr.push(text);
        if (activeWorker.stderr.length > 50) activeWorker.stderr.shift();
      });

      // Timeout watchdog
      const timer = setTimeout(() => {
        if (this.activeWorkers.has(task.taskId)) {
          try {
            proc.kill('SIGTERM');
          } catch {
            /* ignore */
          }
          this.activeWorkers.delete(task.taskId);

          const currentTask = this.taskManager.getTask(task.taskId);
          if (currentTask && (currentTask.status === 'completed' || currentTask.status === 'cancelled')) {
            this.processQueue();
            return;
          }

          const completedAt = new Date().toISOString();
          executionRecord.completedAt = completedAt;
          executionRecord.durationMs = this.workerTimeoutMs;
          executionRecord.status = 'timed_out';
          executionRecord.errorSummary = `Task execution timed out after ${this.workerTimeoutMs / 1000}s`;

          this.taskManager.updateTask(task.taskId, {
            status: 'failed',
            completedAt,
            durationMs: this.workerTimeoutMs,
            errorSummary: executionRecord.errorSummary,
            executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
          });

          this.processQueue();
        }
      }, this.workerTimeoutMs);

      activeWorker.timer = timer;

      proc.on('close', (code) => {
        clearTimeout(timer);
        this.activeWorkers.delete(task.taskId);

        const currentTask = this.taskManager.getTask(task.taskId);
        if (currentTask && (currentTask.status === 'cancelled' || currentTask.status === 'completed')) {
          this.processQueue();
          return;
        }

        const completedAt = new Date().toISOString();
        const durationMs = Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime());

        const stdoutPreview = activeWorker.stdout.join('').slice(-1000);
        const stderrPreview = activeWorker.stderr.join('').slice(-1000);

        const foundArtifacts: string[] = Array.isArray(task.artifacts) ? [...task.artifacts] : [];
        const artifactDetails: Array<{ path: string; name: string; sizeBytes?: number; sha256?: string }> = [];
        try {
          if (fs.existsSync(workspace)) {
            const files = fs.readdirSync(workspace);
            for (const f of files) {
              const fullPath = path.join(workspace, f);
              const stat = fs.statSync(fullPath);
              if (stat.isFile() && stat.mtimeMs >= activeWorker.startedAt - 1000) {
                if (!foundArtifacts.includes(f) && !foundArtifacts.includes(fullPath)) {
                  foundArtifacts.push(f);
                }
                try {
                  const content = fs.readFileSync(fullPath);
                  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
                  artifactDetails.push({
                    path: fullPath,
                    name: f,
                    sizeBytes: stat.size,
                    sha256,
                  });
                } catch {
                  artifactDetails.push({ path: fullPath, name: f, sizeBytes: stat.size });
                }
              }
            }
          }
        } catch {
          /* ignore */
        }

        executionRecord.completedAt = completedAt;
        executionRecord.durationMs = durationMs;
        executionRecord.exitCode = code ?? undefined;
        executionRecord.artifacts = foundArtifacts;
        executionRecord.artifactDetails = artifactDetails.length > 0 ? artifactDetails : undefined;
        executionRecord.boundRuntimeProfileId = profileBinding.profileId;
        executionRecord.runnerEndpoint = profileBinding.runnerEndpoint;
        executionRecord.osUserContextId = profileBinding.osUserContextId;

        if (code === 0) {
          executionRecord.status = 'completed';
          executionRecord.resultSummary = stdoutPreview.trim() || `Task "${task.title}" completed successfully (exit 0)`;

          this.taskManager.updateTask(task.taskId, {
            status: 'completed',
            completedAt,
            durationMs,
            resultSummary: executionRecord.resultSummary,
            artifacts: foundArtifacts,
            boundRuntimeProfileId: profileBinding.profileId,
            runnerEndpoint: profileBinding.runnerEndpoint,
            osUserContextId: profileBinding.osUserContextId,
            routingDecisionRationale: `LOCAL_EXECUTION_COMPLETED: exitCode=${code}`,
            executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
          });

          if (this.capabilityRepo && task.requiredCapabilities && task.requiredCapabilities.length > 0) {
            for (const capKey of task.requiredCapabilities) {
              try {
                this.capabilityRepo.recordExecutionEvidence({
                  agentId: agent.agentName,
                  capabilityKeyOrId: capKey,
                  taskId: task.taskId,
                  executionId: executionRecord.executionId,
                  outcome: 'success',
                  evidenceSource: 'task_execution',
                });
              } catch {
                /* capability key might not be registered; ignore */
              }
            }
          }

          if (this.collaborationManager) {
            try {
              this.collaborationManager.postMessage({
                conversationId: `conv-${task.taskId}`,
                senderAgentId: agent.agentName || agent.instanceId,
                senderAgentName: agent.agentName,
                recipientTeam: agent.department || 'Executive / Orchestration',
                taskId: task.taskId,
                parentTaskId: task.parentTaskId,
                messageType: 'progress_update',
                content: `Task "${task.title}" completed successfully. ${executionRecord.resultSummary || ''}`,
                artifactReferences: foundArtifacts,
              });
            } catch {
              /* ignore */
            }
          }
        } else {
          executionRecord.status = 'failed';
          executionRecord.errorSummary = stderrPreview.trim() || `Process exited with code ${code}`;

          const currentRetries = task.retryCount || 0;
          const maxRetries = task.maxRetries || 3;

          if (currentRetries < maxRetries) {
            this.taskManager.updateTask(task.taskId, {
              status: 'queued',
              retryCount: currentRetries + 1,
              errorSummary: `Attempt ${currentRetries + 1} failed with code ${code}. Queued for retry.`,
              executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
            });
          } else {
            this.taskManager.updateTask(task.taskId, {
              status: 'failed',
              completedAt,
              durationMs,
              errorSummary: executionRecord.errorSummary,
              executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
            });
          }
        }

        this.processQueue();
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        this.activeWorkers.delete(task.taskId);

        const completedAt = new Date().toISOString();
        const durationMs = Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime());
        executionRecord.completedAt = completedAt;
        executionRecord.durationMs = durationMs;
        executionRecord.status = 'failed';
        executionRecord.errorSummary = `Process launch error: ${err.message}`;

        this.taskManager.updateTask(task.taskId, {
          status: 'failed',
          completedAt,
          durationMs,
          errorSummary: executionRecord.errorSummary,
          executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
        });
        this.processQueue();
      });

      return { success: true, message: `Dispatched task ${task.taskId} to ${agent.agentName} (PID ${proc.pid})` };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.activeWorkers.delete(task.taskId);

      const completedAt = new Date().toISOString();
      executionRecord.completedAt = completedAt;
      executionRecord.status = 'failed';
      executionRecord.errorSummary = `Failed to spawn worker process: ${msg}`;

      this.taskManager.updateTask(task.taskId, {
        status: 'failed',
        completedAt,
        errorSummary: executionRecord.errorSummary,
        executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
      });
      return { success: false, message: `Worker spawn failed: ${msg}` };
    }
  }

  /**
   * Dispatches task to an isolated Agent Runner daemon via HTTP loopback IPC.
   */
  private async dispatchToRunner(
    task: ADETask,
    agent: ADEAgentIdentity,
    profileBinding: { profileId: string; verified: boolean; runnerEndpoint: string; runnerAuthToken?: string; osUserContextId?: string },
    workspace: string,
    executionId: string,
    _startedAt: string,
    executionRecord: ADETaskExecution,
    updatedHistory: ADETaskExecution[],
  ): Promise<{ success: boolean; message: string }> {
    const promptText = (task.description || task.title || '').trim();
    const payload: RunnerDispatchTaskRequest = {
      taskId: task.taskId,
      executionId,
      title: task.title,
      prompt: promptText,
      workspacePath: workspace,
      timeoutMs: this.workerTimeoutMs,
    };

    let token = profileBinding.runnerAuthToken || this.runnerTokens.get(profileBinding.profileId) || '';
    if (!token) {
      try {
        const runnerCfgPath = 'C:\\ADE-Isolated-Workspace\\runner\\runner-config.json';
        if (fs.existsSync(runnerCfgPath)) {
          const cfg = JSON.parse(fs.readFileSync(runnerCfgPath, 'utf8'));
          if (cfg.authToken && (!cfg.runtimeProfileId || cfg.runtimeProfileId === profileBinding.profileId)) {
            token = cfg.authToken;
            this.runnerTokens.set(profileBinding.profileId, token);
          }
        }
      } catch {
        /* ignore */
      }
    }

    // Record binding and routing decision in task
    this.taskManager.updateTask(task.taskId, {
      boundRuntimeProfileId: profileBinding.profileId,
      runnerEndpoint: profileBinding.runnerEndpoint,
      osUserContextId: profileBinding.osUserContextId,
      routingDecisionRationale: `DISPATCHED_TO_ISOLATED_RUNNER: ${profileBinding.runnerEndpoint}`,
    });

    try {
      const response = await fetch(`${profileBinding.runnerEndpoint}/dispatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        const errMsg = `Runner dispatch error (${response.status}): ${errorText}`;
        this.taskManager.updateTask(task.taskId, {
          status: 'failed',
          errorSummary: errMsg,
          routingDecisionRationale: `RUNNER_HTTP_ERROR_${response.status}`,
        });
        return { success: false, message: errMsg };
      }

      const result = (await response.json()) as RunnerTaskResultReport;
      const completedAt = new Date().toISOString();

      executionRecord.completedAt = completedAt;
      executionRecord.durationMs = result.durationMs;
      executionRecord.exitCode = result.exitCode;
      executionRecord.status = result.status;
      executionRecord.workerPid = result.workerPid;
      executionRecord.boundRuntimeProfileId = profileBinding.profileId;
      executionRecord.runnerEndpoint = profileBinding.runnerEndpoint;
      executionRecord.osUserContextId = (result as any).osUserContextId || profileBinding.osUserContextId;
      executionRecord.resultSummary = result.resultSummary;
      executionRecord.errorSummary = result.errorSummary;
      executionRecord.artifacts = result.artifacts.map((a) => a.path);
      executionRecord.artifactDetails = result.artifacts.map((a) => ({
        path: a.path,
        name: a.name || path.basename(a.path),
        sizeBytes: a.sizeBytes,
        sha256: a.sha256,
      }));

      const finalStatus: TaskStatus =
        result.status === 'completed' ? 'completed' : result.status === 'cancelled' ? 'cancelled' : 'failed';

      this.taskManager.updateTask(task.taskId, {
        status: finalStatus,
        completedAt,
        durationMs: result.durationMs,
        workerPid: result.workerPid,
        boundRuntimeProfileId: profileBinding.profileId,
        runnerEndpoint: profileBinding.runnerEndpoint,
        osUserContextId: executionRecord.osUserContextId,
        resultSummary: result.resultSummary,
        errorSummary: result.errorSummary,
        artifacts: executionRecord.artifacts,
        routingDecisionRationale: `RUNNER_EXECUTION_COMPLETED: exitCode=${result.exitCode}`,
        executionHistory: updatedHistory.map((e) => (e.executionId === executionId ? executionRecord : e)),
      });

      if (this.collaborationManager && result.status === 'completed') {
        try {
          this.collaborationManager.postMessage({
            conversationId: `conv-${task.taskId}`,
            senderAgentId: agent.agentName || agent.instanceId,
            senderAgentName: agent.agentName,
            recipientTeam: agent.department || 'Executive / Orchestration',
            taskId: task.taskId,
            parentTaskId: task.parentTaskId,
            messageType: 'progress_update',
            content: `Task "${task.title}" completed on isolated runner (${profileBinding.runnerEndpoint}). ${result.resultSummary || ''}`,
          });
        } catch {
          /* ignore */
        }
      }

      return {
        success: result.status === 'completed',
        message: result.resultSummary || `Task ${task.taskId} executed on runner`,
      };
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.taskManager.updateTask(task.taskId, {
        status: 'failed',
        errorSummary: `Failed to communicate with runner daemon: ${errMsg}`,
        routingDecisionRationale: 'RUNNER_COMMUNICATION_FAILED',
      });
      return { success: false, message: errMsg };
    }
  }

  /**
   * Evaluates all blocked tasks to check if their dependency tasks have now completed.
   * If all dependencies are completed, unblocks the task to 'queued'.
   */
  public checkBlockedTasks(): void {
    const blockedTasks = this.taskManager.listTasks({ status: 'blocked' });
    for (const task of blockedTasks) {
      if (Array.isArray(task.dependencyTaskIds) && task.dependencyTaskIds.length > 0) {
        const allCompleted = task.dependencyTaskIds.every((depId) => {
          const dep = this.taskManager.getTask(depId);
          return dep && dep.status === 'completed';
        });

        if (allCompleted) {
          this.taskManager.updateTask(task.taskId, {
            status: 'queued',
            assignmentReason: 'All dependency tasks completed; unblocked for execution',
          });
        }
      }
    }
  }

  /**
   * Processes queued tasks when execution slots become available.
   */
  public async processQueue(): Promise<void> {
    if (this.queueProcessing) return;
    this.queueProcessing = true;

    try {
      this.checkBlockedTasks();

      const availableSlots = this.maxConcurrency - this.activeWorkers.size;
      if (availableSlots <= 0) return;

      const queuedTasks = this.taskManager.listTasks({ status: 'queued' });
      const candidates = queuedTasks.slice(0, availableSlots);

      for (const t of candidates) {
        await this.dispatchTask(t.taskId);
      }
    } finally {
      this.queueProcessing = false;
    }
  }

  /**
   * Cancels a running task.
   */
  public cancelTask(taskId: string, reason = 'Cancelled by user'): boolean {
    const active = this.activeWorkers.get(taskId);
    if (active) {
      if (active.timer) {
        clearTimeout(active.timer);
      }
      if (active.process) {
        try {
          active.process.kill('SIGTERM');
        } catch {
          /* ignore */
        }
      }
      this.activeWorkers.delete(taskId);
    }

    try {
      const currentTask = this.taskManager.getTask(taskId);
      let updatedHistory = currentTask?.executionHistory;
      let completedAt: string | undefined = undefined;
      let durationMs: number | undefined = undefined;

      if (currentTask && Array.isArray(currentTask.executionHistory) && currentTask.executionHistory.length > 0) {
        const lastExec = { ...currentTask.executionHistory[currentTask.executionHistory.length - 1] };
        if (lastExec.status === 'running') {
          completedAt = new Date().toISOString();
          durationMs = Math.max(0, new Date(completedAt).getTime() - new Date(lastExec.startedAt).getTime());
          lastExec.completedAt = completedAt;
          lastExec.durationMs = durationMs;
          lastExec.status = 'cancelled';
          lastExec.errorSummary = reason;
          updatedHistory = [...currentTask.executionHistory.slice(0, -1), lastExec];
        }
      }

      this.taskManager.updateTask(taskId, {
        status: 'cancelled',
        completedAt,
        durationMs,
        errorSummary: reason,
        executionHistory: updatedHistory,
      });
      this.processQueue();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Cleans up all active workers, processes, and timers (useful for graceful shutdown and tests).
   */
  public cleanup(): void {
    for (const active of this.activeWorkers.values()) {
      if (active.timer) {
        clearTimeout(active.timer);
      }
      if (active.process) {
        try {
          active.process.kill('SIGTERM');
        } catch {
          /* ignore */
        }
      }
    }
    this.activeWorkers.clear();
  }
}
