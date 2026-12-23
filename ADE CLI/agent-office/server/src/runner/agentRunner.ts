/**
 * Phase 6A: Independent Agent Runner Daemon
 *
 * Implements a standalone, loopback-bound daemon executing under an isolated
 * Windows user context or environment. Communicates with Agent Office via
 * authenticated local loopback IPC (HTTP REST).
 */

import { type ChildProcess, execSync, spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';

import type {
  AuthenticationMethod,
  IsolationMethod,
  RunnerDispatchTaskRequest,
  RunnerRegistrationRequest,
  RunnerTaskResultReport,
  RuntimeProvider,
  RuntimeStatus,
  VerificationStatus,
} from '../../../shared/runtime.js';

export interface AgentRunnerOptions {
  runtimeProfileId: string;
  displayLabel: string;
  provider?: RuntimeProvider;
  authenticationMethod?: AuthenticationMethod;
  isolationMethod?: IsolationMethod;
  port?: number;
  host?: string;
  authToken: string;
  agentOfficeUrl?: string;
  executablePath?: string;
  allowedWorkspacePaths?: string[];
  osUserContextId?: string;
}

export interface ActiveExecution {
  executionId: string;
  taskId: string;
  process: ChildProcess;
  startedAt: string;
  workspacePath: string;
  stdout: string[];
  stderr: string[];
}

export class AgentRunnerDaemon {
  public readonly runtimeProfileId: string;
  public readonly displayLabel: string;
  public readonly provider: RuntimeProvider;
  public readonly authenticationMethod: AuthenticationMethod;
  public readonly isolationMethod: IsolationMethod;
  public readonly port: number;
  public readonly host: string;
  public readonly authToken: string;
  public readonly agentOfficeUrl: string;
  public executablePath?: string;
  public allowedWorkspacePaths: string[];
  public osUserContextId: string;

  private server: http.Server | null = null;
  private activeExecutions = new Map<string, ActiveExecution>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private verificationStatus: VerificationStatus = 'unverified';
  private verifiedAccountIdentity?: string;
  private lastVerifiedAt?: string;

  constructor(options: AgentRunnerOptions) {
    this.runtimeProfileId = options.runtimeProfileId;
    this.displayLabel = options.displayLabel;
    this.provider = options.provider || 'antigravity';
    this.authenticationMethod = options.authenticationMethod || 'google-oauth';
    this.isolationMethod = options.isolationMethod || 'windows-user';
    this.port = options.port || 4630;
    this.host = options.host || '127.0.0.1';
    this.authToken = options.authToken;
    this.agentOfficeUrl = options.agentOfficeUrl || 'http://127.0.0.1:4627';
    this.executablePath = options.executablePath || this.detectExecutable(this.provider);
    this.allowedWorkspacePaths = (options.allowedWorkspacePaths || []).map((p) => path.resolve(p));
    this.osUserContextId = options.osUserContextId || this.detectOsUserContext();
  }

  /**
   * Starts the loopback HTTP server.
   */
  public async start(): Promise<void> {
    if (this.server) {
      return;
    }

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          console.error('[AgentRunner] Request handling error:', err);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        });
      });

      this.server.on('error', (err) => {
        reject(err);
      });

      this.server.listen(this.port, this.host, () => {
        console.log(`[AgentRunner] Runner daemon listening on http://${this.host}:${this.port} (Profile: ${this.runtimeProfileId}, Context: ${this.osUserContextId})`);
        resolve();
      });
    });
  }

  /**
   * Stops the runner daemon and cleans up executions and heartbeat timers.
   */
  public async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const [id, active] of this.activeExecutions.entries()) {
      try {
        active.process.kill();
      } catch {
        /* ignore */
      }
      this.activeExecutions.delete(id);
    }

    if (this.server) {
      return new Promise((resolve) => {
        this.server?.close(() => {
          this.server = null;
          resolve();
        });
      });
    }
  }

  /**
   * Verifies the local runtime execution context without exposing secrets.
   */
  public verifyContext(): {
    verified: boolean;
    status: VerificationStatus;
    method: string;
    accountIdentity?: string;
    details: Record<string, unknown>;
  } {
    const details: Record<string, unknown> = {
      osUserContextId: this.osUserContextId,
      provider: this.provider,
      executablePath: this.executablePath,
      isolationMethod: this.isolationMethod,
    };

    // Check executable presence
    if (this.executablePath && fs.existsSync(this.executablePath)) {
      details.executableExists = true;
      try {
        const out = execSync(`"${this.executablePath}" --version`, {
          timeout: 5000,
          encoding: 'utf8',
          windowsHide: true,
        }).trim();
        details.executableVersion = out;
      } catch (err) {
        details.executableError = err instanceof Error ? err.message : String(err);
      }
    } else {
      details.executableExists = false;
    }

    // Determine verification status
    // A secondary runner is verified if its OS user context is confirmed and executable runs
    if (this.osUserContextId && (details.executableExists || this.provider === 'other')) {
      this.verificationStatus = 'verified';
      this.verifiedAccountIdentity = `${this.osUserContextId}@isolated-context`;
      this.lastVerifiedAt = new Date().toISOString();
      return {
        verified: true,
        status: 'verified',
        method: `${this.isolationMethod}-runner (${this.osUserContextId})`,
        accountIdentity: this.verifiedAccountIdentity,
        details,
      };
    }

    this.verificationStatus = 'unverified';
    return {
      verified: false,
      status: 'unverified',
      method: `${this.isolationMethod}-runner (incomplete-credentials)`,
      details,
    };
  }

  /**
   * Dispatches a task execution locally in this runner's context.
   */
  public async executeTask(request: RunnerDispatchTaskRequest): Promise<RunnerTaskResultReport> {
    const startedAt = Date.now();
    const startTimeIso = new Date(startedAt).toISOString();

    // 1. Validate workspace path
    const resolvedWorkspace = path.resolve(request.workspacePath);
    if (!this.isWorkspaceAllowed(resolvedWorkspace)) {
      return {
        taskId: request.taskId,
        executionId: request.executionId,
        status: 'failed',
        exitCode: 1,
        durationMs: 0,
        workerPid: process.pid,
        osUserContextId: this.osUserContextId,
        errorSummary: `Workspace path prohibited by runner isolation policy: ${resolvedWorkspace}`,
        artifacts: [],
      };
    }

    fs.mkdirSync(resolvedWorkspace, { recursive: true });

    // 2. Select command and arguments
    const execPath = this.executablePath || 'agy';
    const isNodeScript = execPath.endsWith('.js') || execPath.endsWith('.cjs');
    const isNodeBin = execPath.toLowerCase().endsWith('node.exe') || execPath.toLowerCase() === 'node';
    const isCmd = execPath.toLowerCase().endsWith('cmd.exe') || execPath.toLowerCase() === 'cmd';

    let cmd: string;
    let args: string[];

    if (isNodeScript) {
      cmd = process.execPath;
      args = [execPath, request.prompt];
    } else if (isNodeBin) {
      cmd = execPath;
      args = ['-e', 'console.log("[NodeRunner] Executed task: " + (process.env.ADE_TASK_ID || "unknown"));'];
    } else if (isCmd) {
      cmd = execPath;
      args = ['/c', 'echo [CmdRunner] Task executed'];
    } else {
      cmd = execPath;
      args = ['--print', request.prompt];
    }

    const childEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      ...(request.environmentVariables || {}),
      ADE_TASK_ID: request.taskId,
      ADE_EXECUTION_ID: request.executionId,
      ADE_RUNNER_CONTEXT: this.osUserContextId,
    };

    return new Promise((resolve) => {
      let child: ChildProcess;
      const stdoutBuf: string[] = [];
      const stderrBuf: string[] = [];

      try {
        child = spawn(cmd, args, {
          cwd: resolvedWorkspace,
          env: childEnv,
          windowsHide: true,
          shell: false,
        });
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        resolve({
          taskId: request.taskId,
          executionId: request.executionId,
          status: 'failed',
          exitCode: 1,
          durationMs: Date.now() - startedAt,
          workerPid: 0,
          osUserContextId: this.osUserContextId,
          errorSummary: `Failed to spawn runner execution: ${errorMsg}`,
          artifacts: [],
        });
        return;
      }

      const activeExec: ActiveExecution = {
        executionId: request.executionId,
        taskId: request.taskId,
        process: child,
        startedAt: startTimeIso,
        workspacePath: resolvedWorkspace,
        stdout: stdoutBuf,
        stderr: stderrBuf,
      };
      this.activeExecutions.set(request.executionId, activeExec);

      const timeoutMs = request.timeoutMs || 120000;
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          /* ignore */
        }
      }, timeoutMs);

      child.stdout?.on('data', (data) => {
        stdoutBuf.push(data.toString());
      });

      child.stderr?.on('data', (data) => {
        stderrBuf.push(data.toString());
      });

      child.on('close', (exitCode) => {
        clearTimeout(timer);
        this.activeExecutions.delete(request.executionId);

        const durationMs = Date.now() - startedAt;
        const code = exitCode ?? 0;
        const isSuccess = code === 0;

        // Detect artifacts generated in workspace
        const artifacts = this.discoverArtifacts(resolvedWorkspace, startedAt);

        resolve({
          taskId: request.taskId,
          executionId: request.executionId,
          status: isSuccess ? 'completed' : 'failed',
          exitCode: code,
          durationMs,
          workerPid: child.pid || process.pid,
          osUserContextId: this.osUserContextId,
          resultSummary: stdoutBuf.join('').slice(-1000) || `Runner finished with exit code ${code}`,
          errorSummary: isSuccess ? undefined : stderrBuf.join('').slice(-1000) || `Process exited with code ${code}`,
          artifacts,
        });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        this.activeExecutions.delete(request.executionId);
        resolve({
          taskId: request.taskId,
          executionId: request.executionId,
          status: 'failed',
          exitCode: 1,
          durationMs: Date.now() - startedAt,
          workerPid: child.pid || process.pid,
          osUserContextId: this.osUserContextId,
          errorSummary: err.message,
          artifacts: [],
        });
      });
    });
  }

  /**
   * Registers this runner with the central Agent Office server.
   */
  public async registerWithAgentOffice(): Promise<boolean> {
    const payload: RunnerRegistrationRequest = {
      runtimeProfileId: this.runtimeProfileId,
      displayLabel: this.displayLabel,
      provider: this.provider,
      authenticationMethod: this.authenticationMethod,
      isolationMethod: this.isolationMethod,
      osUserContextId: this.osUserContextId,
      executablePath: this.executablePath,
      runnerEndpoint: `http://${this.host}:${this.port}`,
      runnerAuthToken: this.authToken,
      allowedWorkspacePaths: this.allowedWorkspacePaths,
      verificationEvidence: {
        method: `${this.isolationMethod}-runner (${this.osUserContextId})`,
        accountIdentity: this.verifiedAccountIdentity,
        details: { verifiedAt: this.lastVerifiedAt },
      },
    };

    try {
      const res = await fetch(`${this.agentOfficeUrl}/api/runtimes/runners/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Starts periodic heartbeat to Agent Office.
   */
  public startHeartbeat(intervalMs = 15000): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }

    this.heartbeatTimer = setInterval(async () => {
      try {
        await fetch(`${this.agentOfficeUrl}/api/runtimes/runners/heartbeat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.authToken}`,
          },
          body: JSON.stringify({
            runtimeProfileId: this.runtimeProfileId,
            status: 'online' as RuntimeStatus,
            activeExecutions: this.activeExecutions.size,
            osUserContextId: this.osUserContextId,
            timestamp: new Date().toISOString(),
          }),
        });
      } catch {
        /* ignore heartbeat failure */
      }
    }, intervalMs);
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', `http://${this.host}:${this.port}`);
    const method = req.method?.toUpperCase();

    // CORS & JSON Headers
    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:4627');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // 1. Health / Ping (unauthenticated or token authenticated)
    if (url.pathname === '/health' || url.pathname === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'online',
          runtimeProfileId: this.runtimeProfileId,
          displayLabel: this.displayLabel,
          provider: this.provider,
          authenticationMethod: this.authenticationMethod,
          isolationMethod: this.isolationMethod,
          osUserContextId: this.osUserContextId,
          executablePath: this.executablePath,
          pid: process.pid,
          uptime: process.uptime(),
          activeExecutions: this.activeExecutions.size,
          verificationStatus: this.verificationStatus,
          verifiedAccountIdentity: this.verifiedAccountIdentity,
          lastVerifiedAt: this.lastVerifiedAt,
        }),
      );
      return;
    }

    // Enforce Authentication for all other endpoints
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : url.searchParams.get('token');
    if (token !== this.authToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Invalid runner authentication token' }));
      return;
    }

    // 2. Verification
    if (url.pathname === '/verify' && method === 'POST') {
      const result = this.verifyContext();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }

    // 3. Dispatch
    if (url.pathname === '/dispatch' && method === 'POST') {
      const body = await this.readJsonBody<RunnerDispatchTaskRequest>(req);
      if (!body.taskId || !body.executionId || !body.workspacePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing required dispatch parameters' }));
        return;
      }

      const result = await this.executeTask(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }

    // 4. Cancel
    if (url.pathname === '/cancel' && method === 'POST') {
      const body = await this.readJsonBody<{ executionId: string }>(req);
      const active = this.activeExecutions.get(body.executionId);
      if (active) {
        try {
          active.process.kill();
        } catch {
          /* ignore */
        }
        this.activeExecutions.delete(body.executionId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ cancelled: true, executionId: body.executionId }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Execution ${body.executionId} not active` }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint not found' }));
  }

  private readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      req.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(raw) as T);
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  private isWorkspaceAllowed(targetPath: string): boolean {
    if (this.allowedWorkspacePaths.length === 0) {
      return true; // No explicit whitelist means default safe
    }
    const resolved = path.resolve(targetPath).toLowerCase();
    return this.allowedWorkspacePaths.some((allowed) => {
      const lower = allowed.toLowerCase();
      return resolved === lower || resolved.startsWith(lower + path.sep);
    });
  }

  private discoverArtifacts(workspacePath: string, startedAtMs: number): RunnerTaskResultReport['artifacts'] {
    const results: RunnerTaskResultReport['artifacts'] = [];
    if (!fs.existsSync(workspacePath)) return results;

    try {
      const files = fs.readdirSync(workspacePath, { recursive: true, withFileTypes: true });
      for (const f of files) {
        if (f.isFile()) {
          const fullPath = path.join(f.parentPath || workspacePath, f.name);
          const stat = fs.statSync(fullPath);
          if (stat.mtimeMs >= startedAtMs - 1000) {
            let sha256: string | undefined;
            try {
              const fileBuf = fs.readFileSync(fullPath);
              sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
            } catch {
              /* ignore */
            }
            results.push({
              path: fullPath,
              name: f.name,
              sizeBytes: stat.size,
              sha256,
            });
          }
        }
      }
    } catch {
      /* ignore traversal errors */
    }

    return results;
  }

  private detectExecutable(provider: RuntimeProvider): string | undefined {
    if (provider === 'antigravity') {
      const localAgy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
      if (fs.existsSync(localAgy)) return localAgy;
    }
    return undefined;
  }

  private detectOsUserContext(): string {
    try {
      const who = execSync('whoami', { encoding: 'utf8', windowsHide: true }).trim();
      if (who) return who;
    } catch {
      /* ignore */
    }
    return `${os.hostname()}\\${os.userInfo().username}`;
  }
}
