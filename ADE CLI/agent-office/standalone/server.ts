import { execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { URL } from 'url';

import {
  type AgentMessage,
  type AgentReview,
  type SharedMemory,
  type TaskHandoff,
} from '../shared/collaboration.js';
import { type ADEAgentIdentity } from '../shared/identity.js';
import { CollaborationManager } from '../server/src/collaborationManager.js';
import { IdentityRegistry } from '../server/src/identityRegistry.js';
import { TaskDispatcher } from '../server/src/taskDispatcher.js';
import { TaskManager } from '../server/src/taskManager.js';
import {
  type ADETask,
  type ADETaskApproval,
  type TaskPriority,
  type TaskStatus,
} from '../shared/task.js';
import {
  type PlannedRoutingPreview,
  resolvePlannedRouting,
  type RunnerRegistrationRequest,
  type RuntimeProfile,
  validateRuntimeProfile,
} from '../shared/runtime.js';
import { AnalyticsEngine } from '../server/src/db/analyticsEngine.js';
import { AppDatabase } from '../server/src/db/database.js';
import {
  AgentRepository,
  CapabilityRepository,
  CollaborationRepository,
  MemoryRepository,
  ReviewRepository,
  RuntimeProfileRepository,
  TaskRepository,
  TelemetryRepository,
} from '../server/src/db/repositories.js';
import { verifyMutationAuthorization } from '../server/src/mutationAuthorization.js';

type ProviderId = 'codex' | 'claude' | 'opencode' | 'antigravity' | 'goose' | 'grok';

interface ProcessInfo {
  pid: number;
  ppid: number;
  comm: string;
  args: string[];
  cwd: string;
  cpuTicks: number;
  startedSecondsAgo: number;
  state: string;
}

interface ActiveProcessInstance {
  instanceId: string;
  pid: number;
  runtime: ProviderId;
  startedAt: string;
  workspacePath?: string;
  cpuTicks: number;
}

interface AgentRecord {
  id: number;
  key: string;
  agentId: string;
  agentName: string;
  pid: number;
  provider: ProviderId;
  cwd: string;
  label: string;
  instanceId: string;
  role: string;
  department: string;
  seatId: string | null;
  palette: number;
  hueShift: number;
  cpuTicks: number;
  lastActiveAt: number;
  lastToolId: string | null;
  lastStatus: 'active' | 'waiting';
  lastActivityText: string;
  sequence: number;
  presence: 'working' | 'idle' | 'standby' | 'waiting' | 'blocked' | 'offline';
  activeInstances: ActiveProcessInstance[];
}

interface ProviderActivity {
  provider: ProviderId;
  text: string;
  file?: string;
  mtimeMs: number;
  changed: boolean;
}

type WebviewMessage = Record<string, unknown>;

loadEnvFile();

const HOST = readConfig('AGENT_OFFICE_HOST', 'PIXEL_AGENTS_HOST', '127.0.0.1');
const PORT = Number(readConfig('AGENT_OFFICE_PORT', 'PIXEL_AGENTS_PORT', '4627'));
const POLL_INTERVAL_MS = Number(
  readConfig('AGENT_OFFICE_POLL_INTERVAL_MS', 'PIXEL_AGENTS_POLL_INTERVAL_MS', '1500'),
);
const ACTIVE_GRACE_MS = Number(
  readConfig('AGENT_OFFICE_ACTIVE_GRACE_MS', 'PIXEL_AGENTS_ACTIVE_GRACE_MS', '7000'),
);
const AUTH_USER = readConfig('AGENT_OFFICE_AUTH_USER', 'PIXEL_AGENTS_AUTH_USER', 'agent-office');
const AUTH_PASSWORD = readConfig('AGENT_OFFICE_AUTH_PASSWORD', 'PIXEL_AGENTS_AUTH_PASSWORD', '');
const AUTH_ENABLED = AUTH_PASSWORD.length > 0;
const OPERATOR_TOKEN = readConfig('AGENT_OFFICE_OPERATOR_TOKEN', 'PIXEL_AGENTS_OPERATOR_TOKEN', '');
const OPERATOR_TOKEN_ENABLED = OPERATOR_TOKEN.length > 0;
const webRoot = path.resolve(
  readConfig('AGENT_OFFICE_WEB_ROOT', 'PIXEL_AGENTS_WEB_ROOT', path.join('dist', 'webview')),
);

const providerLabels: Record<ProviderId, string> = {
  codex: 'Codex',
  claude: 'Claude',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
  goose: 'Goose',
  grok: 'Grok',
};

// --- Phase 5: Persistent Embedded SQLite Database & Telemetry Repositories ---
const db = new AppDatabase();
const agentRepo = new AgentRepository(db);
const taskRepo = new TaskRepository(db);
const collabRepo = new CollaborationRepository(db);
const memoryRepo = new MemoryRepository(db);
const reviewRepo = new ReviewRepository(db);
const telemetryRepo = new TelemetryRepository(db);
const analyticsEngine = new AnalyticsEngine(db);
const runtimeRepo = new RuntimeProfileRepository(db);
const capabilityRepo = new CapabilityRepository(db);

const identityRegistry = new IdentityRegistry();
const taskManager = new TaskManager({ db, taskRepo });
const collaborationManager = new CollaborationManager({
  storageDir: path.join(os.homedir(), '.agent-office'),
  identityRegistry,
  taskManager,
});
const taskDispatcher = new TaskDispatcher({
  taskManager,
  identityRegistry,
  collaborationManager,
  runtimeRepo,
  capabilityRepo,
});

// Seed runner tokens from isolated workspace configuration if present
try {
  const defaultRunnerCfg = 'C:\\ADE-Isolated-Workspace\\runner\\runner-config.json';
  if (fs.existsSync(defaultRunnerCfg)) {
    const rawCfg = fs.readFileSync(defaultRunnerCfg, 'utf8');
    const cfg = JSON.parse(rawCfg) as { runtimeProfileId?: string; authToken?: string };
    if (cfg.runtimeProfileId && cfg.authToken) {
      taskDispatcher.setRunnerToken(cfg.runtimeProfileId, cfg.authToken);
    }
  }
} catch (err) {
  console.warn('[Agent Office] Note: Could not load initial runner config:', err);
}

// Sync existing approvals from taskManager to SQLite on server init
for (const appr of taskManager.listApprovals()) {
  try {
    taskRepo.upsertApproval(appr);
  } catch (err) {
    /* ignore initial sync error */
  }
}

collaborationManager.onCollaborationEvent((event) => {
  broadcast({
    type: 'collaborationEvent',
    event,
  });

  // Write-through to SQLite and log telemetry
  try {
    const data = event.data as Record<string, any> | undefined;
    if (data?.message) {
      collabRepo.upsertMessage(data.message as AgentMessage);
    }
    if (data?.handoff) {
      collabRepo.upsertHandoff(data.handoff as TaskHandoff);
    }
    if (data?.memory) {
      memoryRepo.upsertMemory(data.memory as SharedMemory);
    }
    if (data?.review) {
      reviewRepo.upsertReview(data.review as AgentReview);
    }

    telemetryRepo.logEvent({
      eventType: `collab_${event.type}`,
      timestamp: event.timestamp,
      metadata: event.data,
    });
  } catch (err) {
    console.warn('[Database] Warning writing collaboration event to SQLite:', err);
  }
});

taskManager.onLifecycleEvent((event) => {
  broadcast({
    type: 'taskLifecycleEvent',
    event,
  });
  const task = taskManager.getTask(event.taskId);
  if (task) {
    broadcast({
      type: 'taskUpdated',
      task,
    });
    // Write-through task to SQLite
    try {
      taskRepo.upsertTask(task);
    } catch (err) {
      console.warn('[Database] Warning writing task to SQLite:', err);
    }
  }

  // Log telemetry event to SQLite
  try {
    telemetryRepo.logEvent({
      eventType: `task_${event.type}`,
      timestamp: event.timestamp,
      taskId: event.taskId,
      agentId: event.agentId,
      metadata: event.metadata,
    });
  } catch (err) {
    console.warn('[Database] Warning logging task telemetry to SQLite:', err);
  }
});
const agents = new Map<string, AgentRecord>();
const clients = new Set<http.ServerResponse>();
const providerActivities = new Map<ProviderId, ProviderActivity>();
const providerFileMtimes = new Map<ProviderId, number>();
const LEGACY_CLIENT_AGENT_RESET_LIMIT = 512;
let nextAgentId = 1;

function initCanonicalAgents(): void {
  const canonicalList = agentRepo.listAgents();
  const defaults: Array<{
    agentId: string;
    role: string;
    department: string;
    seatId: string;
    palette: number;
  }> = [
    {
      agentId: 'Atlas Supreme',
      role: 'Chief AI Architect',
      department: 'Executive / Orchestration',
      seatId: 'seat-1',
      palette: 0,
    },
    {
      agentId: 'Athena',
      role: 'Research Analyst',
      department: 'Research & Analysis',
      seatId: 'seat-2',
      palette: 1,
    },
    {
      agentId: 'Apollo',
      role: 'Security Auditor',
      department: 'Security',
      seatId: 'seat-3',
      palette: 2,
    },
    {
      agentId: 'Goose',
      role: 'Autonomous Agent',
      department: 'Software Engineering',
      seatId: 'seat-4',
      palette: 3,
    },
  ];

  for (const def of defaults) {
    const found = canonicalList.find((a) => a.agentId === def.agentId);
    if (!found) {
      agentRepo.upsertAgent(def.agentId, def.role, def.department, def.seatId, def.palette, 0);
    }
  }

  const agentsFromDb = agentRepo.listAgents();
  agents.clear();
  let nextId = 1;

  for (const a of agentsFromDb) {
    if (a.agentId.includes('(') || /^Goose\s+\d+$/i.test(a.agentId)) continue;
    const provider: ProviderId = a.agentId.toLowerCase().includes('goose') ? 'goose' : 'antigravity';
    const instanceId = `ade-${provider}-${a.agentId.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

    identityRegistry.register({
      processId: 1000 + nextId,
      runtime: provider,
      agentName: a.agentId,
      role: a.role,
      department: a.department,
      instanceId,
      source: 'ade-cli',
    });

    const rec: AgentRecord = {
      id: nextId++,
      key: a.agentId,
      agentId: a.agentId,
      agentName: a.agentId,
      pid: 0,
      provider,
      cwd: os.homedir(),
      label: `${a.agentId} · ~`,
      instanceId,
      role: a.role,
      department: a.department,
      seatId: a.seatId || `seat-${nextId - 1}`,
      palette: a.palette ?? 0,
      hueShift: a.hueShift ?? 0,
      cpuTicks: 0,
      lastActiveAt: Date.now(),
      lastToolId: null,
      lastStatus: 'waiting',
      lastActivityText: 'Standby · Ready',
      sequence: 0,
      presence: 'standby',
      activeInstances: [],
    };
    agents.set(a.agentId, rec);
  }
}

const startedAt = Date.now();

const server = http.createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    console.error('[Agent Office] request failed:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('internal server error');
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[Agent Office] listening on http://${HOST}:${PORT}`);
  console.log(`[Agent Office] serving ${webRoot}`);
  console.log(
    `[Agent Office] built-in auth ${AUTH_ENABLED ? `enabled for ${AUTH_USER}` : 'disabled'}`,
  );
  if (!AUTH_ENABLED && !isLocalHost(HOST)) {
    console.warn(
      '[Agent Office] warning: listening beyond localhost without built-in auth. Use a trusted network or access-controlled proxy.',
    );
  }
  initCanonicalAgents();
  scanAndBroadcast();
  setInterval(scanAndBroadcast, POLL_INTERVAL_MS);
});

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!isAuthorized(req)) {
    res.writeHead(401, {
      'Content-Type': 'text/plain; charset=utf-8',
      'WWW-Authenticate': 'Basic realm="Agent Office", charset="UTF-8"',
    });
    res.end('authentication required');
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, {
      status: 'ok',
      pid: process.pid,
      uptime: Math.floor((Date.now() - startedAt) / 1000),
      agents: agents.size,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/identities') {
    const activeOnly = url.searchParams.get('active') === 'true';
    const runningPids = new Set([...agents.values()].map((a) => a.pid).filter((p) => p > 0));
    const identitiesList = identityRegistry.list({ activeOnly, runningPids });
    const canonicalList = agentRepo.listAgents();
    for (const c of canonicalList) {
      if (!identitiesList.some((id) => id.agentName === c.agentId)) {
        identitiesList.push({
          schemaVersion: 1,
          instanceId: `canonical-${c.agentId.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          agentName: c.agentId,
          runtime: c.agentId.toLowerCase().includes('goose') ? 'goose' : 'antigravity',
          processId: 0,
          role: c.role,
          department: c.department,
          registeredAt: c.createdAt,
          lastHeartbeatAt: c.updatedAt,
          source: 'ade-cli',
        });
      }
    }
    sendJson(res, {
      identities: identitiesList,
      schema: identityRegistry.getMetadataSchema(),
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/register') {
    try {
      const body = await readBody(req, 64 * 1024);
      const parsed = JSON.parse(body) as Partial<ADEAgentIdentity> & { processId: number };
      const { identity, created } = identityRegistry.register(parsed);

      for (const agent of agents.values()) {
        if (agent.pid === identity.processId) {
          agent.instanceId = identity.instanceId;
          agent.label = buildAgentLabel(agent.provider, { pid: agent.pid, cwd: agent.cwd } as ProcessInfo, identity);
          broadcastAgentCreated(agent);
          broadcastAgentTeamInfo(agent, identity);
          broadcastAgentIdentity(agent, identity);
          break;
        }
      }

      sendJson(res, { ok: true, created, identity });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/heartbeat') {
    try {
      const body = await readBody(req, 16 * 1024);
      const { instanceId, processId } = JSON.parse(body) as { instanceId: string; processId?: number };
      const identity = identityRegistry.heartbeat(instanceId, processId);
      if (!identity) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Identity not found' }));
        return;
      }
      sendJson(res, { ok: true, identity });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (
    (req.method === 'POST' && (url.pathname === '/api/agents/update-identity' || url.pathname === '/api/agents/identity')) ||
    (req.method === 'PUT' && url.pathname === '/api/agents/identity')
  ) {
    try {
      const body = await readBody(req, 64 * 1024);
      const { instanceId, ...updates } = JSON.parse(body) as { instanceId: string } & Partial<ADEAgentIdentity>;
      const identity = identityRegistry.update(instanceId, updates);
      if (!identity) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Identity not found' }));
        return;
      }
      for (const agent of agents.values()) {
        if (agent.instanceId === instanceId || agent.pid === identity.processId) {
          agent.label = buildAgentLabel(agent.provider, { pid: agent.pid, cwd: agent.cwd } as ProcessInfo, identity);
          broadcastAgentTeamInfo(agent, identity);
          broadcastAgentIdentity(agent, identity);
          break;
        }
      }
      sendJson(res, { ok: true, identity });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/deregister') {
    try {
      const body = await readBody(req, 16 * 1024);
      const { instanceId, deleteRecord } = JSON.parse(body) as { instanceId: string; deleteRecord?: boolean };
      const success = identityRegistry.deregister(instanceId, { deleteRecord });
      sendJson(res, { ok: success });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/agents') {
    sendJson(res, {
      agents: [...agents.values()].map(toAgentSummary),
      providerActivities: [...providerActivities.values()],
    });
    return;
  }

  // --- Task API Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/tasks') {
    const status = url.searchParams.get('status') as TaskStatus | null;
    const priority = url.searchParams.get('priority') as TaskPriority | null;
    const department = url.searchParams.get('department') || undefined;
    const search = url.searchParams.get('search') || undefined;
    const assignedInstanceId = url.searchParams.get('assignedInstanceId') || undefined;

    const list = taskManager.listTasks({
      status: status || undefined,
      priority: priority || undefined,
      department,
      search,
      assignedInstanceId,
    });
    sendJson(res, { tasks: list });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/tasks') {
    try {
      const body = await readBody(req, 128 * 1024);
      const parsed = JSON.parse(body) as Partial<ADETask> & { title: string };
      const task = taskManager.createTask(parsed);
      sendJson(res, { ok: true, task });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  const taskRouteMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(dispatch|cancel|subtasks|routing-preview))?$/);
  if (taskRouteMatch) {
    const taskId = taskRouteMatch[1];
    const subRoute = taskRouteMatch[2];

    if (!subRoute) {
      if (req.method === 'GET') {
        const task = taskManager.getTask(taskId);
        if (!task) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Task not found' }));
          return;
        }
        sendJson(res, { task });
        return;
      }

      if (req.method === 'PUT' || req.method === 'PATCH') {
        try {
          const body = await readBody(req, 128 * 1024);
          const updates = JSON.parse(body) as Partial<ADETask>;
          const updated = taskManager.updateTask(taskId, updates);
          sendJson(res, { ok: true, task: updated });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: msg }));
        }
        return;
      }

      if (req.method === 'DELETE') {
        const ok = taskManager.deleteTask(taskId);
        sendJson(res, { ok });
        return;
      }
    } else if (subRoute === 'routing-preview' && req.method === 'GET') {
      const task = taskManager.getTask(taskId);
      if (!task) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Task not found' }));
        return;
      }
      const allAgents = identityRegistry.list();
      const agent = allAgents.find(
        (a) =>
          (task.assignedInstanceId && a.instanceId.toLowerCase() === task.assignedInstanceId.toLowerCase()) ||
          (task.assignedAgentName && a.agentName.toLowerCase() === task.assignedAgentName.toLowerCase()) ||
          (task.agentId && a.agentName.toLowerCase() === task.agentId.toLowerCase()),
      );
      const profiles = runtimeRepo.listProfiles();
      const preview = resolvePlannedRouting(task, agent, profiles);
      sendJson(res, { ok: true, preview });
      return;
    } else if (subRoute === 'dispatch' && req.method === 'POST') {
      try {
        const result = await taskDispatcher.dispatchTask(taskId);
        sendJson(res, result);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    } else if (subRoute === 'cancel' && req.method === 'POST') {
      try {
        const body = await readBody(req, 16 * 1024).catch(() => '{}');
        const { reason } = (body ? JSON.parse(body) : {}) as { reason?: string };
        const ok = taskDispatcher.cancelTask(taskId, reason);
        sendJson(res, { ok });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    } else if (subRoute === 'subtasks' && req.method === 'POST') {
      try {
        const body = await readBody(req, 128 * 1024);
        const candidate = JSON.parse(body) as Partial<ADETask> & { title: string };
        const subtask = taskManager.createSubtask(taskId, candidate);
        sendJson(res, { ok: true, subtask });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    }
  }

  // --- Approvals API Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/approvals') {
    const status = url.searchParams.get('status') as any;
    sendJson(res, { approvals: taskManager.listApprovals(status || undefined) });
    return;
  }

  const approvalDecideMatch = url.pathname.match(/^\/api\/approvals\/([^/]+)\/decide$/);
  if (req.method === 'POST' && approvalDecideMatch) {
    try {
      const approvalId = approvalDecideMatch[1];
      const body = await readBody(req, 16 * 1024);
      const { decision, reason, decidedBy } = JSON.parse(body) as {
        decision: 'approved' | 'rejected' | 'deferred';
        reason?: string;
        decidedBy?: string;
      };
      const approval = taskManager.decideApproval(approvalId, decision, decidedBy, reason);
      try {
        taskRepo.upsertApproval(approval);
      } catch (err) {
        console.warn('[Database] Warning writing approval to SQLite:', err);
      }
      sendJson(res, { ok: true, approval });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // --- Collaboration API Endpoints (Phase 4) ---

  // 1. Messages
  if (req.method === 'GET' && url.pathname === '/api/collaboration/messages') {
    const conversationId = url.searchParams.get('conversationId') || undefined;
    const taskId = url.searchParams.get('taskId') || undefined;
    const agentId = url.searchParams.get('agentId') || undefined;
    const team = url.searchParams.get('team') || undefined;
    const messageType = (url.searchParams.get('messageType') || undefined) as any;
    const messages = collaborationManager.getMessages({ conversationId, taskId, agentId, team, messageType });
    sendJson(res, { ok: true, messages });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/collaboration/messages') {
    try {
      const body = await readBody(req, 128 * 1024);
      const parsed = JSON.parse(body) as Partial<AgentMessage>;
      const message = collaborationManager.postMessage(parsed);
      sendJson(res, { ok: true, message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  const messageAckMatch = url.pathname.match(/^\/api\/collaboration\/messages\/([^/]+)\/acknowledge$/);
  if (req.method === 'POST' && messageAckMatch) {
    try {
      const messageId = messageAckMatch[1];
      const body = await readBody(req, 16 * 1024);
      const { agentId } = (body ? JSON.parse(body) : {}) as { agentId?: string };
      const message = collaborationManager.acknowledgeMessage(messageId, agentId || 'system');
      if (!message) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Message not found' }));
        return;
      }
      sendJson(res, { ok: true, message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // 2. Handoffs
  if (req.method === 'GET' && url.pathname === '/api/collaboration/handoffs') {
    const currentTaskId = url.searchParams.get('currentTaskId') || undefined;
    const parentTaskId = url.searchParams.get('parentTaskId') || undefined;
    const agentId = url.searchParams.get('agentId') || undefined;
    const status = (url.searchParams.get('status') || undefined) as any;
    const handoffs = collaborationManager.getHandoffs({ currentTaskId, parentTaskId, agentId, status });
    sendJson(res, { ok: true, handoffs });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/collaboration/handoffs') {
    try {
      const body = await readBody(req, 128 * 1024);
      const parsed = JSON.parse(body) as Partial<TaskHandoff>;
      const handoff = collaborationManager.createHandoff(parsed);
      sendJson(res, { ok: true, handoff });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  const handoffActionMatch = url.pathname.match(/^\/api\/collaboration\/handoffs\/([^/]+)\/(accept|reject)$/);
  if (req.method === 'POST' && handoffActionMatch) {
    try {
      const handoffId = handoffActionMatch[1];
      const action = handoffActionMatch[2];
      const body = await readBody(req, 16 * 1024);
      const parsed = (body ? JSON.parse(body) : {}) as { destinationAgentId?: string; reason?: string };
      if (action === 'accept') {
        const handoff = collaborationManager.acceptHandoff(handoffId, parsed.destinationAgentId || '');
        sendJson(res, { ok: true, handoff });
      } else {
        const handoff = collaborationManager.rejectHandoff(handoffId, parsed.destinationAgentId || '', parsed.reason || 'Rejected');
        sendJson(res, { ok: true, handoff });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // 3. Shared Memory
  if (req.method === 'GET' && url.pathname === '/api/collaboration/memory') {
    const q = url.searchParams.get('q') || undefined;
    const scope = (url.searchParams.get('scope') || undefined) as any;
    const department = url.searchParams.get('department') || undefined;
    const projectName = url.searchParams.get('projectName') || undefined;
    const agentId = url.searchParams.get('agentId') || undefined;
    const approvalStatus = (url.searchParams.get('approvalStatus') || undefined) as any;
    const tagsParam = url.searchParams.get('tags');
    const tags = tagsParam ? tagsParam.split(',').map((t) => t.trim()) : undefined;
    const memories = collaborationManager.searchMemory({ q, scope, department, projectName, agentId, tags, approvalStatus });
    sendJson(res, { ok: true, memories });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/collaboration/memory') {
    try {
      const body = await readBody(req, 128 * 1024);
      const parsed = JSON.parse(body) as Partial<SharedMemory>;
      const memory = collaborationManager.createMemory(parsed);
      sendJson(res, { ok: true, memory });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  const memoryDecideMatch = url.pathname.match(/^\/api\/collaboration\/memory\/([^/]+)\/decide$/);
  if (req.method === 'POST' && memoryDecideMatch) {
    try {
      const memoryId = memoryDecideMatch[1];
      const body = await readBody(req, 16 * 1024);
      const { status, approvedBy } = JSON.parse(body) as { status: 'approved' | 'rejected'; approvedBy?: string };
      const memory = collaborationManager.decideMemory(memoryId, status, approvedBy || 'system');
      sendJson(res, { ok: true, memory });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // 4. Peer Reviews
  if (req.method === 'GET' && url.pathname === '/api/collaboration/reviews') {
    const taskId = url.searchParams.get('taskId') || undefined;
    const reviewerAgentId = url.searchParams.get('reviewerAgentId') || undefined;
    const authorAgentId = url.searchParams.get('authorAgentId') || undefined;
    const verdict = (url.searchParams.get('verdict') || undefined) as any;
    const reviews = collaborationManager.getReviews({ taskId, reviewerAgentId, authorAgentId, verdict });
    sendJson(res, { ok: true, reviews });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/collaboration/reviews') {
    try {
      const body = await readBody(req, 128 * 1024);
      const parsed = JSON.parse(body) as Partial<AgentReview>;
      const review = collaborationManager.createReview(parsed);
      sendJson(res, { ok: true, review });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // 5. Collaboration Graph
  if (req.method === 'GET' && url.pathname === '/api/collaboration/graph') {
    const graph = collaborationManager.getCollaborationGraph();
    sendJson(res, { ok: true, graph });
    return;
  }

  // --- Phase 5: Historical Analytics & Database Operations Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/analytics/overview') {
    const overview = analyticsEngine.getOverview();
    sendJson(res, { ok: true, ...overview });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/analytics/agents') {
    const agentId = url.searchParams.get('agentId') || undefined;
    const allMetrics = analyticsEngine.getAgentPerformance();
    const metrics = agentId ? allMetrics.filter((a) => a.agentName === agentId) : allMetrics;
    sendJson(res, { ok: true, agents: metrics });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/analytics/departments') {
    const departments = analyticsEngine.getDepartmentPerformance();
    sendJson(res, { ok: true, departments });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/analytics/collaboration') {
    const collaboration = analyticsEngine.getCollaborationMetrics();
    sendJson(res, { ok: true, collaboration });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/analytics/tasks') {
    const taskMetrics = analyticsEngine.getTaskLifecycleMetrics();
    sendJson(res, { ok: true, taskMetrics });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/analytics/executions') {
    const executionMetrics = analyticsEngine.getExecutionMetrics();
    sendJson(res, { ok: true, executionMetrics });
    return;
  }

  // --- Database Operations & Health Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/database/health') {
    const integrity = db.checkIntegrity();
    const stats = db.getStats();
    sendJson(res, { ok: true, integrity, stats });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/database/stats') {
    const stats = db.getStats();
    sendJson(res, { ok: true, stats });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/database/backup') {
    try {
      const backupPath = db.backup();
      sendJson(res, { ok: true, backupPath });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/database/checkpoint') {
    try {
      db.getRawDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
      sendJson(res, { ok: true, message: 'WAL checkpoint completed' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  // --- Phase 6A: Multi-Account Runtime Profile & Runner Management Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/runtimes') {
    const status = url.searchParams.get('status') as any;
    const profiles = runtimeRepo.listProfiles(status ? { status } : undefined);
    sendJson(res, {
      ok: true,
      profiles,
      isolationStrategies: [
        {
          id: 'single-host',
          label: 'Single Host Machine (Shared Credential Manager)',
          description: 'Single OS user context; processes share Windows Credential Manager.',
          isolationLevel: 'none',
          verified: true,
        },
        {
          id: 'windows-user',
          label: 'Dedicated Windows User Context (Runner Daemon)',
          description: 'Independent Windows user with isolated DPAPI & Credential Manager.',
          isolationLevel: 'process-user',
          verified: true,
        },
        {
          id: 'virtual-machine',
          label: 'Isolated Virtual Machine / Container Context',
          description: 'Hyper-V / WSL2 isolated execution environment with separate OS.',
          isolationLevel: 'hypervisor',
          verified: false,
        },
        {
          id: 'process-environment',
          label: 'Explicit API Key / ADC Process Environment',
          description: 'Custom per-task environment variables (GEMINI_API_KEY, AGY_ADC_AUTH).',
          isolationLevel: 'environment',
          verified: false,
        },
      ],
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/runtimes') {
    try {
      const body = await readBody(req, 64 * 1024);
      const parsed = JSON.parse(body) as Partial<RuntimeProfile> & { runtimeProfileId: string; displayLabel: string };
      const validation = validateRuntimeProfile(parsed);
      if (!validation.valid) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: validation.errors.join('; ') }));
        return;
      }

      const profile = runtimeRepo.upsertProfile(parsed);
      broadcast({
        type: 'runtimeProfileUpdated',
        profile,
      });

      telemetryRepo.logEvent({
        eventType: 'runtime_profile_upserted',
        profileLabel: profile.displayLabel,
        metadata: { profileId: profile.runtimeProfileId },
      });

      sendJson(res, { ok: true, profile });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && (url.pathname === '/api/runtimes/verify' || url.pathname.startsWith('/api/runtimes/') && url.pathname.endsWith('/verify'))) {
    try {
      let profileId = '';
      if (url.pathname === '/api/runtimes/verify') {
        const body = await readBody(req, 16 * 1024);
        const parsed = JSON.parse(body) as { profileId?: string; runtimeProfileId?: string };
        profileId = parsed.profileId || parsed.runtimeProfileId || '';
      } else {
        const parts = url.pathname.split('/');
        profileId = parts[3] || '';
      }

      const profile = runtimeRepo.getProfile(profileId);
      if (!profile) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `Runtime profile not found: ${profileId}` }));
        return;
      }

      // 1. Host Default Profile Verification
      if (profile.runtimeProfileId === 'profile-host-default' || profile.isolationMethod === 'single-host') {
        let credFound = false;
        try {
          const cmdOut = execFileSync('cmdkey', ['/list'], { encoding: 'utf8', windowsHide: true });
          credFound = cmdOut.includes('gemini:antigravity');
        } catch {
          credFound = false;
        }

        const now = new Date().toISOString();
        if (credFound) {
          runtimeRepo.updateVerification(
            profile.runtimeProfileId,
            'verified',
            'windows-credential-manager (LegacyGeneric:target=gemini:antigravity)',
            profile.verifiedAccountIdentity || process.env.ADE_HOST_ACCOUNT_IDENTITY || 'host-operator@example.com',
          );
        } else {
          runtimeRepo.updateVerification(
            profile.runtimeProfileId,
            'unverified',
            'windows-credential-manager-target-missing',
          );
        }

        const updated = runtimeRepo.getProfile(profile.runtimeProfileId);
        broadcast({ type: 'runtimeProfileVerified', profile: updated });
        sendJson(res, { ok: true, verified: credFound, profile: updated });
        return;
      }

      // 2. Runner Daemon Verification (Loopback HTTP)
      if (profile.runnerEndpoint) {
        try {
          const resp = await fetch(`${profile.runnerEndpoint}/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer default-token`,
            },
          });

          if (resp.ok) {
            const result = (await resp.json()) as { verified: boolean; status: any; method: string; accountIdentity?: string; details?: any };
            runtimeRepo.updateVerification(
              profile.runtimeProfileId,
              result.verified ? 'verified' : 'unverified',
              result.method,
              result.accountIdentity,
            );
            if (result.verified) {
              runtimeRepo.updateStatus(profile.runtimeProfileId, 'online');
            }

            const updated = runtimeRepo.getProfile(profile.runtimeProfileId);
            broadcast({ type: 'runtimeProfileVerified', profile: updated });
            sendJson(res, { ok: true, verified: result.verified, details: result.details, profile: updated });
            return;
          }
        } catch (fetchErr: unknown) {
          runtimeRepo.updateVerification(
            profile.runtimeProfileId,
            'unavailable',
            `runner-unreachable: ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)}`,
          );
          runtimeRepo.updateStatus(profile.runtimeProfileId, 'offline');
          const updated = runtimeRepo.getProfile(profile.runtimeProfileId);
          broadcast({ type: 'runtimeProfileVerified', profile: updated });
          sendJson(res, { ok: false, verified: false, error: 'Runner endpoint unreachable', profile: updated });
          return;
        }
      }

      // 3. Fallback for unconfigured secondary profile
      runtimeRepo.updateVerification(
        profile.runtimeProfileId,
        'unverified',
        'manual-verification-required',
      );
      const updated = runtimeRepo.getProfile(profile.runtimeProfileId);
      broadcast({ type: 'runtimeProfileVerified', profile: updated });
      sendJson(res, { ok: true, verified: false, profile: updated });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/runtimes/runners/register') {
    try {
      const body = await readBody(req, 64 * 1024);
      const payload = JSON.parse(body) as RunnerRegistrationRequest;

      // Store runner auth token for dispatcher
      taskDispatcher.setRunnerToken(payload.runtimeProfileId, payload.runnerAuthToken);

      // Register or update profile in repository
      const profile = runtimeRepo.upsertProfile({
        runtimeProfileId: payload.runtimeProfileId,
        displayLabel: payload.displayLabel,
        provider: payload.provider,
        authenticationMethod: payload.authenticationMethod,
        isolationMethod: payload.isolationMethod,
        osUserContextId: payload.osUserContextId,
        executablePath: payload.executablePath,
        runnerEndpoint: payload.runnerEndpoint,
        status: 'online',
        allowedWorkspacePaths: payload.allowedWorkspacePaths,
        verificationStatus: payload.verificationEvidence ? 'verified' : 'unverified',
        verificationMethod: payload.verificationEvidence?.method,
        verifiedAccountIdentity: payload.verificationEvidence?.accountIdentity,
        lastVerifiedAt: payload.verificationEvidence ? new Date().toISOString() : undefined,
      });

      broadcast({
        type: 'runnerRegistered',
        profile,
      });

      telemetryRepo.logEvent({
        eventType: 'runner_registered',
        profileLabel: profile.displayLabel,
        metadata: {
          profileId: profile.runtimeProfileId,
          endpoint: payload.runnerEndpoint,
          context: payload.osUserContextId,
        },
      });

      sendJson(res, { ok: true, runtimeProfileId: profile.runtimeProfileId, profile });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/runtimes/runners/heartbeat') {
    try {
      const body = await readBody(req, 16 * 1024);
      const { runtimeProfileId } = JSON.parse(body) as { runtimeProfileId: string };
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
      if (runtimeProfileId) {
        if (token) {
          taskDispatcher.setRunnerToken(runtimeProfileId, token);
        }
        runtimeRepo.updateStatus(runtimeProfileId, 'online');
        broadcast({
          type: 'runnerHeartbeat',
          profileId: runtimeProfileId,
          timestamp: new Date().toISOString(),
        });
      }
      sendJson(res, { ok: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/runtimes/')) {
    const profileId = url.pathname.split('/')[3];
    if (profileId === 'profile-host-default') {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Cannot delete host-default runtime profile' }));
      return;
    }
    const deleted = runtimeRepo.deleteProfile(profileId);
    if (deleted) {
      broadcast({ type: 'runtimeProfileDeleted', profileId });
      sendJson(res, { ok: true });
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Profile not found' }));
    }
    return;
  }

  // --- Phase 6B.1: Agent Capability & Skill Registry Endpoints ---
  if (req.method === 'GET' && url.pathname === '/api/capabilities/stats') {
    const stats = capabilityRepo.getStatistics();
    sendJson(res, { ok: true, stats });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/capabilities') {
    const agentId = url.searchParams.get('agentId') || undefined;
    const category = url.searchParams.get('category') || undefined;
    const lifecycleState = (url.searchParams.get('lifecycleState') as any) || undefined;
    const capabilities = capabilityRepo.listCapabilities({ agentId, category, lifecycleState });
    sendJson(res, { ok: true, capabilities });
    return;
  }

  if (url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/capabilities')) {
    const parts = url.pathname.split('/');
    const agentId = decodeURIComponent(parts[3] || '');
    if (!agentId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Missing agentId parameter' }));
      return;
    }

    if (req.method === 'GET') {
      const capabilities = capabilityRepo.getAgentCapabilities(agentId);
      sendJson(res, { ok: true, agentId, capabilities });
      return;
    }

    if (req.method === 'POST') {
      const auth = verifyMutationAuthorization(req);
      if (!auth.authorized) {
        res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: auth.error }));
        return;
      }

      try {
        const body = await readBody(req, 64 * 1024);
        const parsed = JSON.parse(body);
        const created = capabilityRepo.createCapability({ ...parsed, agentId });
        broadcast({ type: 'capabilityCreated', capability: created });
        res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, capability: created }));
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/capabilities/evidence') {
    const auth = verifyMutationAuthorization(req);
    if (!auth.authorized) {
      res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: auth.error }));
      return;
    }

    try {
      const body = await readBody(req, 64 * 1024);
      const parsed = JSON.parse(body);

      if (parsed.evidenceSource === 'operator_attestation' && !parsed.createdBy) {
        parsed.createdBy = auth.operatorIdentity || 'authorized-operator';
      }

      const evidence = capabilityRepo.recordExecutionEvidence(parsed);
      const capability = capabilityRepo.getCapabilityById(evidence.capabilityId);
      broadcast({ type: 'capabilityEvidenceRecorded', evidence, capability });
      res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, evidence, capability }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (
    req.method === 'POST' &&
    url.pathname.startsWith('/api/capabilities/') &&
    url.pathname.endsWith('/archive')
  ) {
    const auth = verifyMutationAuthorization(req);
    if (!auth.authorized) {
      res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: auth.error }));
      return;
    }

    const parts = url.pathname.split('/');
    const capabilityId = decodeURIComponent(parts[3] || '');
    if (!capabilityId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Missing capabilityId' }));
      return;
    }

    try {
      const body = await readBody(req, 64 * 1024);
      const parsed = body ? JSON.parse(body) : {};
      const archived = capabilityRepo.archiveCapability(capabilityId, {
        ...parsed,
        operatorIdentity: auth.operatorIdentity || parsed.operatorIdentity,
      });
      broadcast({ type: 'capabilityUpdated', capability: archived });
      sendJson(res, { ok: true, capability: archived });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const statusCode = msg.includes('not found') ? 404 : 400;
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (
    req.method === 'POST' &&
    url.pathname.startsWith('/api/capabilities/') &&
    url.pathname.endsWith('/unarchive')
  ) {
    const auth = verifyMutationAuthorization(req);
    if (!auth.authorized) {
      res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: auth.error }));
      return;
    }

    const parts = url.pathname.split('/');
    const capabilityId = decodeURIComponent(parts[3] || '');
    if (!capabilityId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Missing capabilityId' }));
      return;
    }

    try {
      const unarchived = capabilityRepo.unarchiveCapability(capabilityId);
      broadcast({ type: 'capabilityUpdated', capability: unarchived });
      sendJson(res, { ok: true, capability: unarchived });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const statusCode = msg.includes('not found') ? 404 : 400;
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return;
  }

  if (url.pathname.startsWith('/api/capabilities/') && url.pathname.endsWith('/history')) {
    const parts = url.pathname.split('/');
    const capabilityId = decodeURIComponent(parts[3] || '');
    if (!capabilityId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Missing capabilityId' }));
      return;
    }
    const limit = Number(url.searchParams.get('limit') || 50);
    const history = capabilityRepo.getCapabilityHistory(capabilityId, limit);
    sendJson(res, { ok: true, capabilityId, history });
    return;
  }

  if (
    url.pathname.startsWith('/api/capabilities/') &&
    url.pathname !== '/api/capabilities' &&
    url.pathname !== '/api/capabilities/stats' &&
    url.pathname !== '/api/capabilities/evidence' &&
    !url.pathname.endsWith('/history') &&
    !url.pathname.endsWith('/archive') &&
    !url.pathname.endsWith('/unarchive')
  ) {
    const parts = url.pathname.split('/');
    const capabilityId = decodeURIComponent(parts[3] || '');
    if (!capabilityId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Missing capabilityId' }));
      return;
    }

    if (req.method === 'GET') {
      const cap = capabilityRepo.getCapabilityById(capabilityId);
      if (!cap) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `Capability "${capabilityId}" not found` }));
        return;
      }
      sendJson(res, { ok: true, capability: cap });
      return;
    }

    if (req.method === 'PATCH') {
      const auth = verifyMutationAuthorization(req);
      if (!auth.authorized) {
        res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: auth.error }));
        return;
      }

      try {
        const body = await readBody(req, 64 * 1024);
        const parsed = JSON.parse(body);

        // Security: strip direct verificationState/proficiency mutation (VULN-001)
        delete (parsed as any).verificationState;
        delete (parsed as any).evidenceBasedProficiency;
        delete (parsed as any).evidenceCount;

        // Security: guarantee Agent Identity immutability through capability APIs
        delete (parsed as any).agentId;
        delete (parsed as any).agent_id;
        delete (parsed as any).capabilityKey;
        delete (parsed as any).capability_key;

        const updated = capabilityRepo.updateCapability(capabilityId, parsed);
        broadcast({ type: 'capabilityUpdated', capability: updated });
        sendJson(res, { ok: true, capability: updated });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    }

    if (req.method === 'DELETE') {
      const auth = verifyMutationAuthorization(req);
      if (!auth.authorized) {
        res.writeHead(auth.status || 403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: auth.error }));
        return;
      }

      try {
        const deleted = capabilityRepo.deleteCapability(capabilityId);
        if (deleted) {
          broadcast({ type: 'capabilityDeleted', capabilityId });
          sendJson(res, { ok: true });
        } else {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: `Capability "${capabilityId}" not found` }));
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusCode = msg.includes('immutable historical evidence') ? 409 : 500;
        res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    handleEvents(res);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/client-message') {
    const body = await readBody(req, 128 * 1024);
    handleClientMessage(body);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end();
    return;
  }

  serveStatic(url.pathname, req, res);
}

function loadEnvFile(): void {
  const envFile = process.env.AGENT_OFFICE_ENV_FILE || process.env.PIXEL_AGENTS_ENV_FILE || '.env';
  const envPath = path.resolve(envFile);
  let raw: string;
  try {
    raw = fs.readFileSync(envPath, 'utf-8');
  } catch {
    return;
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;

    process.env[key] = parseEnvValue(rawValue);
  }
}

function parseEnvValue(rawValue: string): string {
  const value = rawValue.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value.replace(/\s+#.*$/, '');
}

function readConfig(name: string, legacyName: string, fallback: string): string {
  return process.env[name] ?? process.env[legacyName] ?? fallback;
}

function isAuthorized(req: http.IncomingMessage): boolean {
  if (!AUTH_ENABLED) return true;

  const header = req.headers.authorization;
  if (!header?.startsWith('Basic ')) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf-8');
  } catch {
    return false;
  }

  const separator = decoded.indexOf(':');
  if (separator === -1) return false;

  const user = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  return safeEquals(user, AUTH_USER) && safeEquals(password, AUTH_PASSWORD);
}

function safeEquals(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function handleEvents(res: http.ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  clients.add(res);

  sendToClient(res, { type: 'agentsReset' });
  for (let id = 1; id <= LEGACY_CLIENT_AGENT_RESET_LIMIT; id += 1) {
    sendToClient(res, { type: 'agentClosed', id });
  }
  sendToClient(res, {
    type: 'settingsLoaded',
    soundEnabled: false,
    watchAllSessions: true,
    alwaysShowLabels: true,
    hooksEnabled: false,
    hooksInfoShown: true,
    extensionVersion: 'standalone',
    lastSeenVersion: 'standalone',
    externalAssetDirectories: [],
  });

  for (const agent of agents.values()) {
    const identity = identityRegistry.get(agent.instanceId) || identityRegistry.getByPid(agent.pid);
    sendAgentCreated(res, agent);
    sendAgentTeamInfo(res, agent, identity);
    if (identity) {
      sendAgentIdentity(res, agent, identity);
    }
    sendAgentActivity(res, agent, agent.lastActivityText, agent.lastStatus, true);
  }

  sendToClient(res, {
    type: 'tasksLoaded',
    tasks: taskManager.listTasks(),
    approvals: taskManager.listApprovals(),
  });

  sendToClient(res, {
    type: 'collaborationLoaded',
    messages: collaborationManager.getMessages(),
    handoffs: collaborationManager.getHandoffs(),
    memories: collaborationManager.searchMemory(),
    reviews: collaborationManager.getReviews(),
    graph: collaborationManager.getCollaborationGraph(),
  });

  res.on('close', () => {
    clients.delete(res);
  });
}

function scanAndBroadcast(): void {
  const now = Date.now();
  const processes = listAgentProcesses();
  updateProviderActivities();

  // Reset active instance lists for all canonical agents on this tick
  for (const agent of agents.values()) {
    agent.activeInstances = [];
  }

  const runningPids = new Set<number>(processes.map((p) => p.pid));
  identityRegistry.cleanupStale(runningPids);

  for (const proc of processes) {
    const provider = identifyProvider(proc);
    if (!provider) continue;

    const cliMeta = extractProcessMetadata(proc.args);
    let targetAgentId = cliMeta.agentName;
    if (!targetAgentId) {
      if (provider === 'goose') targetAgentId = 'Goose';
      else if (provider === 'antigravity') targetAgentId = 'Atlas Supreme';
      else if (provider === 'codex') targetAgentId = 'Athena';
    } else {
      if (/^Goose(\s+\d+|\s*\(\d+\))?$/i.test(targetAgentId)) targetAgentId = 'Goose';
      else if (/^Atlas(\s+Supreme|\s*\(\d+\))?$/i.test(targetAgentId)) targetAgentId = 'Atlas Supreme';
    }

    const agent =
      (targetAgentId ? agents.get(targetAgentId) : undefined) ||
      [...agents.values()].find((a) => a.provider === provider);

    if (agent) {
      const instId = `inst-${agent.provider}-${proc.pid}`;
      agent.activeInstances.push({
        instanceId: instId,
        pid: proc.pid,
        runtime: provider,
        startedAt: new Date(now - proc.startedSecondsAgo * 1000).toISOString(),
        workspacePath: proc.cwd,
        cpuTicks: proc.cpuTicks,
      });
      agent.pid = proc.pid;
      agent.cwd = proc.cwd;
      agent.cpuTicks = proc.cpuTicks;
      agent.lastActiveAt = now;
    }
  }

  // Authoritative presence calculation across canonical agents
  const allTasks = taskManager.listTasks();
  const allProfiles = runtimeRepo.listProfiles();

  for (const agent of agents.values()) {
    const activeTask = allTasks.find(
      (t) => t.assignedAgentId === agent.agentId && t.status === 'in_progress',
    );
    const waitingTask = allTasks.find(
      (t) => t.assignedAgentId === agent.agentId && t.status === 'waiting_approval',
    );
    const blockedTask = allTasks.find(
      (t) => t.assignedAgentId === agent.agentId && t.status === 'blocked',
    );

    let nextPresence: AgentRecord['presence'] = 'standby';
    let nextActivityText = 'Standby · Ready';
    let nextStatus: 'active' | 'waiting' = 'waiting';

    if (activeTask) {
      nextPresence = 'working';
      nextActivityText = `Working: ${activeTask.title}`;
      nextStatus = 'active';
      agent.lastActiveAt = now;
    } else if (waitingTask) {
      nextPresence = 'waiting';
      nextActivityText = `Waiting approval: ${waitingTask.title}`;
      nextStatus = 'waiting';
    } else if (blockedTask) {
      nextPresence = 'blocked';
      nextActivityText = `Blocked: ${blockedTask.title}`;
      nextStatus = 'waiting';
    } else if (agent.activeInstances.length > 0) {
      nextPresence = 'working';
      nextActivityText = `${providerLabels[agent.provider]}: ${agent.activeInstances.length} session(s) active`;
      nextStatus = 'active';
      agent.lastActiveAt = now;
    } else {
      const boundProfiles = allProfiles.filter((p) => {
        try {
          const assoc = p.associatedAgentIds || [];
          return assoc.includes(agent.agentId);
        } catch {
          return false;
        }
      });
      const hasOnlineRuntime = boundProfiles.some((p) => p.status === 'online');
      if (hasOnlineRuntime) {
        nextPresence = 'standby';
        nextActivityText = 'Standby · Ready';
        nextStatus = 'waiting';
      } else {
        if (boundProfiles.length > 0 && !hasOnlineRuntime) {
          nextPresence = 'offline';
          nextActivityText = 'Offline · Runtime disconnected';
          nextStatus = 'waiting';
        } else {
          nextPresence = 'standby';
          nextActivityText = 'Standby · Ready';
          nextStatus = 'waiting';
        }
      }
    }

    const stateChanged =
      agent.presence !== nextPresence ||
      agent.lastStatus !== nextStatus ||
      agent.lastActivityText !== nextActivityText;

    agent.presence = nextPresence;
    agent.lastStatus = nextStatus;
    agent.lastActivityText = nextActivityText;

    if (stateChanged) {
      sendAgentActivityToAll(agent, nextActivityText, nextStatus);
      broadcastAgentTeamInfo(agent);
    }
  }
}

function listAgentProcesses(): ProcessInfo[] {
  if (process.platform === 'win32') {
    return listWindowsAgentProcesses();
  }
  return listLinuxAgentProcesses();
}

function listLinuxAgentProcesses(): ProcessInfo[] {
  const procDir = '/proc';
  let entries: string[];
  try {
    entries = fs.readdirSync(procDir);
  } catch {
    return [];
  }

  const allProcesses: ProcessInfo[] = [];
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const base = path.join(procDir, entry);
    const comm = readText(path.join(base, 'comm')).trim();
    const cmdline = readBuffer(path.join(base, 'cmdline'));
    const args = cmdline ? cmdline.toString('utf-8').split('\0').filter(Boolean) : [];
    if (!comm && args.length === 0) continue;

    const stat = readProcStat(path.join(base, 'stat'));
    if (!stat) continue;

    const cwd = safeReadlink(path.join(base, 'cwd')) || os.homedir();
    const processInfo = {
      pid,
      ppid: stat.ppid,
      comm,
      args,
      cwd,
      cpuTicks: stat.utime + stat.stime,
      startedSecondsAgo: stat.startedSecondsAgo,
      state: stat.state,
    };

    allProcesses.push(processInfo);
  }

  const providerProcesses = allProcesses.filter((processInfo) => identifyProvider(processInfo));
  return filterTrackedAgentProcesses(providerProcesses, allProcesses).sort((a, b) => a.pid - b.pid);
}

function listWindowsAgentProcesses(): ProcessInfo[] {
  const currentPid = process.pid;
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$serverPid = ${currentPid}`,
    '$items = Get-CimInstance Win32_Process | Where-Object {',
    '  $_.ProcessId -ne $serverPid -and $_.ParentProcessId -ne $serverPid -and',
    "  $_.Name -notmatch '^(powershell|pwsh|cmd|conhost)(\\.exe)?$' -and",
    "  ($_.Name -match '^(codex|claude|opencode|agy|goose)(\\.exe)?$' -or",
    "   ($_.Name -match '^(node|bun)(\\.exe)?$' -and $_.CommandLine -match '(@block/goose|@openai/codex|[\\\\/]goose(\\.cmd|\\.js)?(\\s|$))'))",
    '} | Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath,KernelModeTime,UserModeTime',
    'if ($items) { $items | ConvertTo-Json -Compress }',
  ].join('\n');

  let parsed: unknown;
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 5000,
    }).trim();
    if (!output) return [];
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const processes = rows
    .map((row) => {
      const item = row as Record<string, unknown>;
      const pid = Number(item.ProcessId || 0);
      const ppid = Number(item.ParentProcessId || 0);
      const name = String(item.Name || '');
      const commandLine = String(item.CommandLine || item.ExecutablePath || name);
      const args = splitWindowsCommandLine(commandLine);
      const cpuTicks =
        item.KernelModeTime !== undefined && item.UserModeTime !== undefined
          ? Number(item.KernelModeTime || 0) + Number(item.UserModeTime || 0)
          : getWindowsProcessCpuTicks(pid);
      return {
        pid,
        ppid,
        comm: path.basename(name, '.exe'),
        args,
        cwd: os.homedir(),
        cpuTicks,
        startedSecondsAgo: 0,
        state: 'R',
      };
    })
    .filter((proc) => proc.pid > 0 && identifyProvider(proc));

  return filterTrackedAgentProcesses(processes, processes).sort((a, b) => a.pid - b.pid);
}

function identifyProvider(proc: ProcessInfo): ProviderId | null {
  const comm = proc.comm.toLowerCase();
  // Shell processes and inspection utilities are never agents
  if (['powershell', 'pwsh', 'cmd', 'conhost', 'bash', 'sh'].includes(comm)) {
    return null;
  }

  // Antigravity Electron Desktop GUI application is never a worker agent
  if (comm === 'antigravity') {
    return null;
  }

  const executableNames = [proc.comm, ...proc.args.slice(0, 4).map((arg) => path.basename(arg))]
    .map(normalizeExecutableName)
    .filter(Boolean);
  const executableText = proc.args.slice(0, 4).join(' ').toLowerCase().replace(/\\/g, '/');

  if (executableNames.includes('codex') || (executableNames.includes('node') && executableText.includes('@openai/codex'))) return 'codex';
  if (executableNames.includes('claude')) return 'claude';
  if (executableNames.includes('opencode')) return 'opencode';
  if (executableNames.includes('agy')) return 'antigravity';
  if (executableNames.includes('goose') || (executableNames.includes('node') && (executableText.includes('@block/goose') || executableText.includes('/goose')))) return 'goose';
  if (executableNames.includes('grok')) return 'grok';

  return null;
}

function filterTrackedAgentProcesses(
  processes: ProcessInfo[],
  allProcesses: ProcessInfo[],
): ProcessInfo[] {
  const processProviders = new Map<number, ProviderId>();
  for (const proc of processes) {
    const provider = identifyProvider(proc);
    if (provider) processProviders.set(proc.pid, provider);
  }

  const filtered = processes.filter((proc) => {
    const provider = processProviders.get(proc.pid);
    if (!provider) return false;
    if (isInactiveProcess(proc)) return false;
    if (isHelperProcess(proc, provider)) return false;
    if (isWrapperProcessWithProviderChild(proc, provider, processes, processProviders))
      return false;
    return true;
  });

  return filterToTmuxPaneRepresentatives(filtered, allProcesses);
}

function isInactiveProcess(proc: ProcessInfo): boolean {
  return (
    proc.state === 'Z' ||
    proc.state === 'X' ||
    proc.state === 'x' ||
    proc.state === 'T' ||
    proc.state === 't'
  );
}

function isHelperProcess(proc: ProcessInfo, provider: ProviderId): boolean {
  const text = proc.args.join(' ').toLowerCase();
  const names = [proc.comm, ...proc.args.slice(0, 4).map((arg) => path.basename(arg))]
    .map(normalizeExecutableName)
    .filter(Boolean);

  if (text.split(/\s+/).includes('mcp-server')) return true;
  if (provider === 'codex' && text.split(/\s+/).includes('app-server')) return true;
  if (provider === 'goose' && names.some((name) => name.includes('goose-nanogpt-proxy'))) {
    return true;
  }
  if (provider === 'antigravity') {
    if (
      text.includes('--type=') ||
      text.includes('sidecars/') ||
      text.includes('mcp_entry') ||
      text.includes('register_loader') ||
      text.includes('sidecar_sdk') ||
      names.some((name) => name.includes('language_server'))
    ) {
      return true;
    }
  }

  return false;
}

function isWrapperProcessWithProviderChild(
  proc: ProcessInfo,
  provider: ProviderId,
  processes: ProcessInfo[],
  processProviders: Map<number, ProviderId>,
): boolean {
  const comm = proc.comm.toLowerCase().replace(/\.(cmd|exe)$/i, '');
  const normalizedComm = normalizeExecutableName(comm);
  const wrapperNames = new Set([
    'node',
    'bun',
    'python',
    'python3',
    'bash',
    'sh',
    'cmd',
    'pwsh',
    'powershell',
  ]);
  if (!wrapperNames.has(normalizedComm)) return false;

  return processes.some(
    (candidate) =>
      candidate.ppid === proc.pid &&
      processProviders.get(candidate.pid) === provider &&
      !isHelperProcess(candidate, provider),
  );
}

function filterToTmuxPaneRepresentatives(
  processes: ProcessInfo[],
  allProcesses: ProcessInfo[],
): ProcessInfo[] {
  if (process.platform !== 'linux') return processes;

  const paneRootPids = listTmuxPaneRootPids();
  if (paneRootPids.size === 0) return processes;

  const parentByPid = new Map(allProcesses.map((proc) => [proc.pid, proc.ppid]));
  const processesByPane = new Map<number, ProcessInfo[]>();

  for (const proc of processes) {
    const paneRootPid = findAncestorPid(proc.pid, paneRootPids, parentByPid);
    if (!paneRootPid) continue;
    const group = processesByPane.get(paneRootPid) ?? [];
    group.push(proc);
    processesByPane.set(paneRootPid, group);
  }

  return [...processesByPane.values()].map((group) =>
    selectRepresentativeProcess(group, parentByPid),
  );
}

function listTmuxPaneRootPids(): Set<number> {
  try {
    const output = execFileSync('tmux', ['list-panes', '-a', '-F', '#{pane_pid}'], {
      encoding: 'utf-8',
      timeout: 1000,
      windowsHide: true,
    });
    return new Set(
      output
        .split(/\r?\n/)
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 0),
    );
  } catch {
    return new Set();
  }
}

function findAncestorPid(
  pid: number,
  candidateAncestors: Set<number>,
  parentByPid: Map<number, number>,
): number | undefined {
  let current = pid;
  const visited = new Set<number>();
  while (current > 1 && !visited.has(current)) {
    if (candidateAncestors.has(current)) return current;
    visited.add(current);
    current = parentByPid.get(current) ?? 0;
  }
  return undefined;
}

function selectRepresentativeProcess(
  processes: ProcessInfo[],
  parentByPid: Map<number, number>,
): ProcessInfo {
  const leafProcesses = processes.filter(
    (proc) => !processes.some((candidate) => isAncestorPid(proc.pid, candidate.pid, parentByPid)),
  );
  const candidates = leafProcesses.length > 0 ? leafProcesses : processes;
  return candidates
    .slice()
    .sort((a, b) => a.startedSecondsAgo - b.startedSecondsAgo || b.cpuTicks - a.cpuTicks)[0]!;
}

function isAncestorPid(
  possibleAncestor: number,
  pid: number,
  parentByPid: Map<number, number>,
): boolean {
  if (possibleAncestor === pid) return false;
  return findAncestorPid(pid, new Set([possibleAncestor]), parentByPid) === possibleAncestor;
}

function normalizeExecutableName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.(cmd|exe|js|mjs|cjs)$/i, '')
    .replace(/-mainthread$/, '');
}

function extractProcessMetadata(args: string[]): {
  profileLabel?: string;
  agentName?: string;
  role?: string;
  department?: string;
  workspacePath?: string;
  projectName?: string;
} {
  const result: {
    profileLabel?: string;
    agentName?: string;
    role?: string;
    department?: string;
    workspacePath?: string;
    projectName?: string;
  } = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1];

    if (arg === '--profile-label' || arg === '--profile' || arg === '--account') {
      if (next && !next.startsWith('-')) {
        result.profileLabel = next;
        i++;
      }
    } else if (arg.startsWith('--profile-label=')) {
      result.profileLabel = arg.slice('--profile-label='.length);
    } else if (arg.startsWith('--profile=')) {
      result.profileLabel = arg.slice('--profile='.length);
    } else if (arg.startsWith('--account=')) {
      result.profileLabel = arg.slice('--account='.length);
    } else if (arg === '--agent-name' || arg === '--name') {
      if (next && !next.startsWith('-')) {
        result.agentName = next;
        i++;
      }
    } else if (arg.startsWith('--agent-name=')) {
      result.agentName = arg.slice('--agent-name='.length);
    } else if (arg === '--role') {
      if (next && !next.startsWith('-')) {
        result.role = next;
        i++;
      }
    } else if (arg.startsWith('--role=')) {
      result.role = arg.slice('--role='.length);
    } else if (arg === '--department' || arg === '--dept') {
      if (next && !next.startsWith('-')) {
        result.department = next;
        i++;
      }
    } else if (arg.startsWith('--department=')) {
      result.department = arg.slice('--department='.length);
    } else if (arg === '--workspace' || arg === '-w' || arg === '--add-dir') {
      if (next && !next.startsWith('-')) {
        result.workspacePath = next;
        i++;
      }
    } else if (arg.startsWith('--workspace=')) {
      result.workspacePath = arg.slice('--workspace='.length);
    } else if (arg === '--project') {
      if (next && !next.startsWith('-')) {
        result.projectName = next;
        i++;
      }
    } else if (arg.startsWith('--project=')) {
      result.projectName = arg.slice('--project='.length);
    }
  }

  for (const arg of args) {
    if (arg.startsWith('AGY_PROFILE_LABEL=') || arg.startsWith('ADE_PROFILE_LABEL=')) {
      result.profileLabel = arg.split('=')[1];
    } else if (arg.startsWith('ADE_AGENT_NAME=')) {
      result.agentName = arg.split('=')[1];
    } else if (arg.startsWith('ADE_ROLE=')) {
      result.role = arg.split('=')[1];
    } else if (arg.startsWith('ADE_DEPARTMENT=')) {
      result.department = arg.split('=')[1];
    }
  }

  return result;
}

function buildAgentLabel(
  provider: ProviderId,
  proc: ProcessInfo,
  identity?: ADEAgentIdentity,
): string {
  const name = identity?.agentName || providerLabels[provider];
  const profile = identity?.profileLabel ? ` [${identity.profileLabel}]` : '';
  const cwdName = proc.cwd === os.homedir() ? '~' : path.basename(proc.cwd);
  return `${name}${profile} · ${cwdName}`;
}

function updateProviderActivities(): void {
  const nextActivities: ProviderActivity[] = [
    getCodexActivity(),
    getClaudeActivity(),
    getOpenCodeActivity(),
    getAntigravityActivity(),
    getGooseActivity(),
    getGrokActivity(),
  ];

  for (const activity of nextActivities) {
    const previous = providerFileMtimes.get(activity.provider) ?? 0;
    activity.changed = activity.mtimeMs > previous;
    providerFileMtimes.set(activity.provider, activity.mtimeMs);
    providerActivities.set(activity.provider, activity);
  }
}

function getCodexActivity(): ProviderActivity {
  const file = path.join(os.homedir(), '.codex', 'log', 'codex-tui.log');
  const mtimeMs = getMtimeMs(file);
  const tail = readTail(file, 128 * 1024);
  const toolMatches = [...tail.matchAll(/ToolCall:\s+([a-zA-Z0-9_.-]+)/g)];
  const lastTool = toolMatches.at(-1)?.[1];
  const text = lastTool ? `Codex: ${prettifyTool(lastTool)}` : 'Codex: working';
  return { provider: 'codex', text, file, mtimeMs, changed: false };
}

function getClaudeActivity(): ProviderActivity {
  const file = newestFile(path.join(os.homedir(), '.claude', 'projects'), '.jsonl');
  const mtimeMs = file ? getMtimeMs(file) : 0;
  const text = file ? `Claude: ${readClaudeTool(file)}` : 'Claude: working';
  return { provider: 'claude', text, file, mtimeMs, changed: false };
}

function getOpenCodeActivity(): ProviderActivity {
  const file =
    newestFile(path.join(os.homedir(), '.local', 'share', 'opencode', 'storage'), '.json') ??
    newestFile(path.join(process.env.LOCALAPPDATA || '', 'opencode', 'storage'), '.json');
  const mtimeMs = file ? getMtimeMs(file) : 0;
  const text = file ? `OpenCode: ${readOpenCodeHint(file)}` : 'OpenCode: working';
  return { provider: 'opencode', text, file, mtimeMs, changed: false };
}

function getAntigravityActivity(): ProviderActivity {
  let file: string | undefined;

  // 1. Fast direct lookup via top active brain conversations (avoids 38k file tree traversal)
  const brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  if (fs.existsSync(brainDir)) {
    try {
      const convos = fs
        .readdirSync(brainDir)
        .map((name) => {
          try {
            const stat = fs.statSync(path.join(brainDir, name));
            return stat.isDirectory() ? { name, mtime: stat.mtimeMs } : null;
          } catch {
            return null;
          }
        })
        .filter((item): item is { name: string; mtime: number } => item !== null)
        .sort((a, b) => b.mtime - a.mtime);

      for (const convo of convos.slice(0, 3)) {
        const transcript = path.join(
          brainDir,
          convo.name,
          '.system_generated',
          'logs',
          'transcript.jsonl',
        );
        if (fs.existsSync(transcript)) {
          file = transcript;
          break;
        }
      }
    } catch {
      // Ignore directory read errors
    }
  }

  // 2. Fallback to common log locations if no brain transcript found
  if (!file) {
    file =
      newestFile(path.join(os.homedir(), '.antigravity'), '.log') ??
      newestFile(path.join(process.env.LOCALAPPDATA || '', 'Antigravity'), '.log') ??
      newestFile(path.join(process.env.APPDATA || '', 'Antigravity'), '.log');
  }

  const mtimeMs = file ? getMtimeMs(file) : 0;
  const text = file ? `Antigravity: ${readAntigravityHint(file)}` : 'Antigravity: working';
  return { provider: 'antigravity', text, file, mtimeMs, changed: false };
}

function getGooseActivity(): ProviderActivity {
  const file = newestFileBySuffix(
    [
      path.join(os.homedir(), '.config', 'goose'),
      path.join(os.homedir(), '.local', 'share', 'goose'),
      path.join(os.homedir(), '.cache', 'goose'),
      path.join(os.homedir(), '.goose'),
      path.join(process.env.APPDATA || '', 'goose'),
      path.join(process.env.LOCALAPPDATA || '', 'goose'),
    ],
    ['.jsonl', '.json', '.log'],
  );
  const mtimeMs = file ? getMtimeMs(file) : 0;
  const text = file ? `Goose: ${readGooseHint(file)}` : 'Goose: working';
  return { provider: 'goose', text, file, mtimeMs, changed: false };
}

function readGooseHint(file: string): string {
  const raw = readTail(file, 64 * 1024);
  if (/tool|function|call/i.test(raw)) return 'tool use';
  if (/apply[_ -]?patch|edit|write|diff|patch/i.test(raw)) return 'editing';
  if (/grep|search|find|read/i.test(raw)) return 'reading';
  if (/shell|command|exec|terminal/i.test(raw)) return 'running command';
  return 'working';
}

function getGrokActivity(): ProviderActivity {
  const file = path.join(os.homedir(), '.grok', 'agent-activity.log');
  const mtimeMs = getMtimeMs(file);
  const tail = readTail(file, 32 * 1024);
  const lines = tail
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines.at(-1) || '';
  // Special branding for Grok 4.3 (xAI) so it stands out nicely in the pixel office
  const text = last
    ? last.startsWith('Grok 4.3')
      ? last
      : `Grok 4.3 (xAI): ${last}`
    : 'Grok 4.3 (xAI TUI): active — tool calls & agent work';
  return { provider: 'grok', text, file, mtimeMs, changed: false };
}

function splitWindowsCommandLine(commandLine: string): string[] {
  const matches = commandLine.match(/"([^"]+)"|[^\s]+/g) ?? [];
  return matches.map((arg) => arg.replace(/^"|"$/g, ''));
}

function getWindowsProcessCpuTicks(pid: number): number {
  try {
    const output = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `(Get-Process -Id ${pid.toString()} -ErrorAction SilentlyContinue).TotalProcessorTime.Ticks`,
      ],
      { encoding: 'utf-8', windowsHide: true, timeout: 2000 },
    ).trim();
    return Number(output || 0);
  } catch {
    return 0;
  }
}

function readClaudeTool(file: string): string {
  const tail = readTail(file, 128 * 1024);
  const lines = tail.trim().split('\n').slice(-80).reverse();
  for (const line of lines) {
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      const message = record.message as Record<string, unknown> | undefined;
      const content = message?.content;
      if (!Array.isArray(content)) continue;
      for (const item of content) {
        if (!item || typeof item !== 'object') continue;
        const maybeTool = item as Record<string, unknown>;
        if (maybeTool.type === 'tool_use' && typeof maybeTool.name === 'string') {
          return prettifyTool(maybeTool.name);
        }
      }
    } catch {
      // Ignore partial JSONL lines in tails.
    }
  }
  return 'working';
}

function readOpenCodeHint(file: string): string {
  const raw = readTail(file, 64 * 1024);
  if (/"tool"/i.test(raw) || /"part":\s*"tool"/i.test(raw)) return 'tool use';
  if (/"diff"/i.test(raw) || /"patch"/i.test(raw)) return 'editing';
  return 'working';
}

function readAntigravityHint(file: string): string {
  if (file.endsWith('.jsonl')) {
    const tail = readTail(file, 128 * 1024);
    const lines = tail.trim().split('\n').slice(-40).reverse();
    for (const line of lines) {
      try {
        const record = JSON.parse(line) as Record<string, unknown>;
        if (Array.isArray(record.tool_calls) && record.tool_calls.length > 0) {
          const firstCall = record.tool_calls[0] as Record<string, unknown>;
          if (typeof firstCall?.name === 'string') {
            return prettifyTool(firstCall.name);
          }
        }
      } catch {
        // Ignore partial lines in tails.
      }
    }
  }
  const raw = readTail(file, 64 * 1024);
  if (/apply[_ -]?patch|edit|write|diff|patch/i.test(raw)) return 'editing';
  if (/grep|search|find|read/i.test(raw)) return 'reading';
  if (/shell|command|exec|terminal/i.test(raw)) return 'running command';
  return 'working';
}

function prettifyTool(name: string): string {
  const normalized = name
    .replace(/^functions\./, '')
    .replace(/^mcp__(?:[a-zA-Z0-9-]+_?)+__/, '')
    .replace(/_/g, ' ')
    .replace(/\b([A-Za-z][A-Za-z0-9-]*)(\s+\1\b)+/gi, '$1')
    .trim();
  return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
}

function sendAgentActivityToAll(
  agent: AgentRecord,
  activityText: string,
  status: 'active' | 'waiting',
): void {
  sendAgentActivity(null, agent, activityText, status, false);
}

function sendAgentActivity(
  target: http.ServerResponse | null,
  agent: AgentRecord,
  activityText: string,
  status: 'active' | 'waiting',
  force: boolean,
): void {
  if (!force && status === agent.lastStatus && activityText === agent.lastActivityText) return;

  if (agent.lastToolId) {
    send(target, { type: 'agentToolDone', id: agent.id, toolId: agent.lastToolId });
  }

  agent.sequence += 1;
  const toolId = `${agent.provider}-${agent.pid}-${agent.sequence}`;
  agent.lastToolId = toolId;
  agent.lastStatus = status;
  agent.lastActivityText = activityText;

  send(target, {
    type: 'agentToolStart',
    id: agent.id,
    toolId,
    toolName: activityText,
    status: activityText,
  });
  send(target, { type: 'agentStatus', id: agent.id, status });
}

function broadcastAgentCreated(agent: AgentRecord): void {
  send(null, createAgentCreatedMessage(agent));
}

function sendAgentCreated(target: http.ServerResponse, agent: AgentRecord): void {
  sendToClient(target, createAgentCreatedMessage(agent));
}

function createAgentCreatedMessage(agent: AgentRecord): WebviewMessage {
  return {
    type: 'agentCreated',
    id: agent.id,
    folderName: `${agent.agentName} · ~`,
    seatId: agent.seatId,
    palette: agent.palette,
    hueShift: agent.hueShift,
  };
}

function broadcastAgentTeamInfo(agent: AgentRecord, identity?: ADEAgentIdentity): void {
  send(null, createAgentTeamInfoMessage(agent, identity));
}

function sendAgentTeamInfo(
  target: http.ServerResponse,
  agent: AgentRecord,
  identity?: ADEAgentIdentity,
): void {
  sendToClient(target, createAgentTeamInfoMessage(agent, identity));
}

function createAgentTeamInfoMessage(
  agent: AgentRecord,
  identity?: ADEAgentIdentity,
): WebviewMessage {
  const resolvedIdentity =
    identity || identityRegistry.get(agent.instanceId) || identityRegistry.getByPid(agent.pid);
  const role = agent.role || resolvedIdentity?.role || 'Implementation Worker';
  const isTeamLead =
    role.toLowerCase().includes('lead') || role.toLowerCase().includes('architect');
  return {
    type: 'agentTeamInfo',
    id: agent.id,
    instanceId: agent.instanceId,
    teamName: agent.department || resolvedIdentity?.department || 'Software Engineering',
    agentName: agent.agentName || resolvedIdentity?.agentName || providerLabels[agent.provider],
    department: agent.department || resolvedIdentity?.department || 'Software Engineering',
    role,
    profileLabel: agent.presence ? `[${agent.presence.toUpperCase()}]` : undefined,
    isTeamLead,
    activeInstanceCount: agent.activeInstances?.length || (agent.pid > 0 ? 1 : 0),
    presence: agent.presence,
  };
}

function broadcastAgentIdentity(agent: AgentRecord, identity: ADEAgentIdentity): void {
  send(null, createAgentIdentityMessage(agent, identity));
}

function sendAgentIdentity(
  target: http.ServerResponse,
  agent: AgentRecord,
  identity: ADEAgentIdentity,
): void {
  sendToClient(target, createAgentIdentityMessage(agent, identity));
}

function createAgentIdentityMessage(
  agent: AgentRecord,
  identity: ADEAgentIdentity,
): WebviewMessage {
  return {
    type: 'agentIdentity',
    id: agent.id,
    identity,
  };
}

function send(target: http.ServerResponse | null, message: WebviewMessage): void {
  if (target) {
    sendToClient(target, message);
  } else {
    broadcast(message);
  }
}

function broadcast(message: WebviewMessage): void {
  for (const client of clients) {
    sendToClient(client, message);
  }
}

function sendToClient(client: http.ServerResponse, message: WebviewMessage): void {
  client.write(`data: ${JSON.stringify(message)}\n\n`);
}

function serveStatic(
  rawPathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  const pathname = decodeURIComponent(rawPathname);
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(webRoot, relativePath);

  if (!candidate.startsWith(webRoot + path.sep) && candidate !== webRoot) {
    res.writeHead(403);
    res.end();
    return;
  }

  const filePath =
    fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()
      ? path.join(candidate, 'index.html')
      : candidate;

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    const indexPath = path.join(webRoot, 'index.html');
    if (fs.existsSync(indexPath)) {
      sendFile(indexPath, req, res);
      return;
    }
    res.writeHead(404);
    res.end('not found');
    return;
  }

  sendFile(filePath, req, res);
}

function sendFile(filePath: string, req: http.IncomingMessage, res: http.ServerResponse): void {
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType(filePath),
    'Content-Length': stat.size,
    'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function contentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.woff2':
      return 'font/woff2';
    case '.ttf':
      return 'font/ttf';
    default:
      return 'application/octet-stream';
  }
}

function sendJson(res: http.ServerResponse, body: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf-8');
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function handleClientMessage(body: string): void {
  try {
    const message = JSON.parse(body) as WebviewMessage;
    if (message.type === 'webviewReady') return;
    if (message.type === 'saveLayout' && message.layout) {
      const dir = path.join(os.homedir(), '.agent-office');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, 'layout.json'), JSON.stringify(message.layout, null, 2));
      return;
    }
    if (message.type === 'saveAgentSeats' && message.seats && typeof message.seats === 'object') {
      const seatMap = message.seats as Record<string, { palette?: number; hueShift?: number; seatId?: string | null }>;
      for (const [idStr, seatInfo] of Object.entries(seatMap)) {
        const id = Number(idStr);
        const agent = [...agents.values()].find((a) => a.id === id);
        if (agent) {
          agent.seatId = seatInfo.seatId ?? null;
          if (seatInfo.palette !== undefined) agent.palette = seatInfo.palette;
          if (seatInfo.hueShift !== undefined) agent.hueShift = seatInfo.hueShift;
          try {
            agentRepo.updateAgentSeat(agent.agentId, agent.seatId, agent.palette, agent.hueShift);
          } catch (err) {
            console.warn('[Agent Office] Error saving agent seat to database:', err);
          }
        }
      }
      return;
    }
    if (message.type === 'updateAgentIdentity' && typeof message.instanceId === 'string') {
      const updates = (message.updates || {}) as Partial<ADEAgentIdentity>;
      const identity = identityRegistry.update(message.instanceId, updates);
      if (identity) {
        for (const agent of agents.values()) {
          if (agent.instanceId === message.instanceId || agent.pid === identity.processId) {
            agent.label = buildAgentLabel(
              agent.provider,
              { pid: agent.pid, cwd: agent.cwd } as ProcessInfo,
              identity,
            );
            broadcastAgentTeamInfo(agent, identity);
            broadcastAgentIdentity(agent, identity);
            break;
          }
        }
      }
      return;
    }
    if (message.type === 'createTask') {
      const task = taskManager.createTask((message.task || {}) as any);
      if (message.autoDispatch) {
        taskDispatcher.dispatchTask(task.taskId).catch(() => {});
      }
      return;
    }
    if (message.type === 'updateTask' && typeof message.taskId === 'string') {
      taskManager.updateTask(message.taskId, (message.updates || {}) as any);
      return;
    }
    if (message.type === 'dispatchTask' && typeof message.taskId === 'string') {
      taskDispatcher.dispatchTask(message.taskId).catch(() => {});
      return;
    }
    if (message.type === 'cancelTask' && typeof message.taskId === 'string') {
      taskDispatcher.cancelTask(message.taskId, String(message.reason || 'User cancelled'));
      return;
    }
    if (message.type === 'createSubtask' && typeof message.parentTaskId === 'string') {
      taskManager.createSubtask(message.parentTaskId, (message.subtask || {}) as any);
      return;
    }
    if (message.type === 'decideApproval' && typeof message.approvalId === 'string') {
      taskManager.decideApproval(
        message.approvalId,
        message.decision as any,
        String(message.decidedBy || 'user'),
        message.reason as string | undefined,
      );
      return;
    }
    if (message.type === 'deleteTask' && typeof message.taskId === 'string') {
      taskManager.deleteTask(message.taskId);
      return;
    }
    if (message.type === 'postAgentMessage' && message.message) {
      collaborationManager.postMessage(message.message as any);
      return;
    }
    if (message.type === 'acknowledgeMessage' && typeof message.messageId === 'string') {
      collaborationManager.acknowledgeMessage(message.messageId, String(message.agentId || 'user'));
      return;
    }
    if (message.type === 'createTaskHandoff' && message.handoff) {
      collaborationManager.createHandoff(message.handoff as any);
      return;
    }
    if (message.type === 'acceptTaskHandoff' && typeof message.handoffId === 'string') {
      collaborationManager.acceptHandoff(message.handoffId, String(message.destinationAgentId || ''));
      return;
    }
    if (message.type === 'rejectTaskHandoff' && typeof message.handoffId === 'string') {
      collaborationManager.rejectHandoff(message.handoffId, String(message.destinationAgentId || ''), String(message.reason || ''));
      return;
    }
    if (message.type === 'createSharedMemory' && message.memory) {
      collaborationManager.createMemory(message.memory as any);
      return;
    }
    if (message.type === 'decideSharedMemory' && typeof message.memoryId === 'string') {
      collaborationManager.decideMemory(message.memoryId, message.status as any, String(message.approvedBy || 'user'));
      return;
    }
    if (message.type === 'createAgentReview' && message.review) {
      collaborationManager.createReview(message.review as any);
      return;
    }
    console.log('[Agent Office] client message:', JSON.stringify(message));
  } catch {
    console.warn('[Agent Office] ignored invalid client message');
  }
}

function toAgentSummary(agent: AgentRecord): Record<string, unknown> {
  const identity = identityRegistry.get(agent.instanceId) || identityRegistry.getByPid(agent.pid);
  return {
    id: agent.id,
    agentId: agent.agentId,
    agentName: agent.agentName || identity?.agentName || agent.label,
    role: agent.role || identity?.role || 'Implementation Worker',
    department: agent.department || identity?.department || 'Software Engineering',
    seatId: agent.seatId,
    palette: agent.palette,
    hueShift: agent.hueShift,
    presence: agent.presence,
    activeInstanceCount: agent.activeInstances?.length || (agent.pid > 0 ? 1 : 0),
    activeInstances: agent.activeInstances || [],
    profileLabel: agent.presence ? `[${agent.presence.toUpperCase()}]` : undefined,
    provider: agent.provider,
    pid: agent.pid,
    cwd: agent.cwd,
    label: agent.label,
    status: agent.lastStatus,
    activity: agent.lastActivityText,
    registeredAt: identity?.registeredAt,
    lastHeartbeatAt: identity?.lastHeartbeatAt,
    source: identity?.source || 'canonical',
  };
}

function readProcStat(
  filePath: string,
): { ppid: number; utime: number; stime: number; startedSecondsAgo: number; state: string } | null {
  const raw = readText(filePath);
  if (!raw) return null;
  const closeParen = raw.lastIndexOf(')');
  if (closeParen === -1) return null;
  const fields = raw.slice(closeParen + 2).split(' ');
  const state = fields[0] || '';
  const ppid = Number(fields[1] || 0);
  const utime = Number(fields[11] || 0);
  const stime = Number(fields[12] || 0);
  const starttime = Number(fields[19] || 0);
  const uptimeSeconds = Number(readText('/proc/uptime').split(' ')[0] || 0);
  const clockTicks = 100;
  const startedSecondsAgo = Math.max(0, Math.floor(uptimeSeconds - starttime / clockTicks));
  return { ppid, utime, stime, startedSecondsAgo, state };
}

function newestFile(root: string, suffix: string): string | undefined {
  return newestFileBySuffix([root], [suffix]);
}

function newestFileBySuffix(roots: string[], suffixes: string[]): string | undefined {
  let best: { file: string; mtimeMs: number } | undefined;
  const normalizedSuffixes = suffixes.map((suffix) => suffix.toLowerCase());
  const stack = [...roots];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (
        !entry.isFile() ||
        !normalizedSuffixes.some((suffix) => entry.name.toLowerCase().endsWith(suffix))
      ) {
        continue;
      }
      const mtimeMs = getMtimeMs(fullPath);
      if (!best || mtimeMs > best.mtimeMs) {
        best = { file: fullPath, mtimeMs };
      }
    }
  }
  return best?.file;
}

function getMtimeMs(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function readTail(filePath: string, maxBytes: number): string {
  try {
    const stat = fs.statSync(filePath);
    const start = Math.max(0, stat.size - maxBytes);
    const length = stat.size - start;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, start);
      return buffer.toString('utf-8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function readText(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return '';
  }
}

function readBuffer(filePath: string): Buffer | null {
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

function safeReadlink(filePath: string): string | null {
  try {
    return fs.readlinkSync(filePath);
  } catch {
    return null;
  }
}

// Graceful process shutdown
process.on('SIGINT', () => {
  console.log('[Agent Office] shutting down gracefully (SIGINT)...');
  db.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('[Agent Office] shutting down gracefully (SIGTERM)...');
  db.close();
  process.exit(0);
});
