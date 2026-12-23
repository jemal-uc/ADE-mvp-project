/**
 * ADE Agent Office Registry Client
 * Connects ADE CLI orchestrator and launchers with Agent Office dashboard (127.0.0.1:4627).
 * Supports HTTP API communication with resilient fallback to atomic JSON file persistence.
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_SERVER_URL = process.env.AGENT_OFFICE_URL || 'http://127.0.0.1:4627';
const REGISTRY_DIR = path.join(os.homedir(), '.agent-office');
const REGISTRY_FILE = path.join(REGISTRY_DIR, 'identities.json');

class AgentOfficeClient {
  constructor(options = {}) {
    this.serverUrl = new URL(options.serverUrl || DEFAULT_SERVER_URL);
    this.timeoutMs = options.timeoutMs || 2500;
  }

  /**
   * Helper to execute HTTP request with timeout.
   */
  async _request(method, endpoint, body = null) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: this.serverUrl.hostname,
          port: this.serverUrl.port || 4627,
          path: endpoint,
          method,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': payload ? Buffer.byteLength(payload) : 0,
          },
          timeout: this.timeoutMs,
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            try {
              const parsed = data ? JSON.parse(data) : {};
              if (res.statusCode >= 200 && res.statusCode < 300) {
                resolve({ ok: true, statusCode: res.statusCode, data: parsed });
              } else {
                resolve({ ok: false, statusCode: res.statusCode, error: parsed.error || `HTTP ${res.statusCode}` });
              }
            } catch (err) {
              resolve({ ok: false, statusCode: res.statusCode, error: err.message, raw: data });
            }
          });
        }
      );

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Agent Office request timeout after ${this.timeoutMs}ms`));
      });

      req.on('error', (err) => {
        reject(err);
      });

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  /**
   * Registers an agent with Agent Office.
   */
  async registerAgent(identity) {
    try {
      const res = await this._request('POST', '/api/agents/register', identity);
      if (res.ok) {
        return res.data.identity;
      }
    } catch {
      // Fallback to local atomic file registration if server is offline
    }
    return this._fallbackRegister(identity);
  }

  /**
   * Sends heartbeat for an active agent.
   */
  async sendHeartbeat(instanceId, processId) {
    try {
      const res = await this._request('POST', '/api/agents/heartbeat', { instanceId, processId });
      if (res.ok) return true;
    } catch {
      // Server not reachable
    }
    return false;
  }

  /**
   * Deregisters an agent from active status.
   */
  async deregisterAgent(instanceId, deleteRecord = false) {
    try {
      const res = await this._request('POST', '/api/agents/deregister', { instanceId, deleteRecord });
      if (res.ok) return true;
    } catch {
      // Fallback
    }
    return this._fallbackDeregister(instanceId, deleteRecord);
  }

  /**
   * Updates an agent's display name, role, department, or profile label.
   */
  async updateAgent(instanceId, updates) {
    try {
      const res = await this._request('POST', '/api/agents/update-identity', { instanceId, ...updates });
      if (res.ok) return res.data.identity;
    } catch {
      // Fallback
    }
    return this._fallbackUpdate(instanceId, updates);
  }

  /**
   * Lists all identities.
   */
  async listAgents(activeOnly = false) {
    try {
      const res = await this._request('GET', `/api/identities${activeOnly ? '?active=true' : ''}`);
      if (res.ok) return res.data.identities || [];
    } catch {
      // Fallback to reading file
    }
    return this._fallbackList(activeOnly);
  }

  // --- Resilient File Fallbacks ---

  _readStore() {
    try {
      if (fs.existsSync(REGISTRY_FILE)) {
        return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'));
      }
    } catch {}
    return { schemaVersion: 1, identities: {} };
  }

  _writeStore(store) {
    try {
      fs.mkdirSync(REGISTRY_DIR, { recursive: true, mode: 0o700 });
      const tmp = path.join(REGISTRY_DIR, `identities.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 });
      try {
        fs.renameSync(tmp, REGISTRY_FILE);
      } catch {
        fs.copyFileSync(tmp, REGISTRY_FILE);
        try { fs.unlinkSync(tmp); } catch {}
      }
    } catch (err) {
      console.warn('[AgentOfficeClient] Fallback store write failed:', err);
    }
  }

  // --- Task Management & Dispatch Methods ---

  async createTask(task) {
    try {
      const res = await this._request('POST', '/api/tasks', task);
      if (res.ok) return res.data.task;
    } catch {
      // Fallback if needed
    }
    return this._fallbackCreateTask(task);
  }

  async listTasks(filter = {}) {
    try {
      const params = new URLSearchParams();
      if (filter.status) params.set('status', filter.status);
      if (filter.priority) params.set('priority', filter.priority);
      if (filter.department) params.set('department', filter.department);
      if (filter.search) params.set('search', filter.search);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await this._request('GET', `/api/tasks${query}`);
      if (res.ok) return res.data.tasks;
    } catch {
      // Fallback
    }
    return this._fallbackListTasks(filter);
  }

  async getTask(taskId) {
    try {
      const res = await this._request('GET', `/api/tasks/${taskId}`);
      if (res.ok) return res.data.task;
    } catch {
      // Fallback
    }
    const tasks = this._fallbackListTasks();
    return tasks.find((t) => t.taskId === taskId) || null;
  }

  async updateTask(taskId, updates) {
    try {
      const res = await this._request('PATCH', `/api/tasks/${taskId}`, updates);
      if (res.ok) return res.data.task;
    } catch {
      // Fallback
    }
    return null;
  }

  async dispatchTask(taskId) {
    try {
      const res = await this._request('POST', `/api/tasks/${taskId}/dispatch`);
      if (res.ok) return res.data;
    } catch (err) {
      return { success: false, message: err.message };
    }
    return { success: false, message: 'Server unreachable' };
  }

  async cancelTask(taskId, reason = 'Cancelled by user') {
    try {
      const res = await this._request('POST', `/api/tasks/${taskId}/cancel`, { reason });
      if (res.ok) return res.data.ok;
    } catch {
      return false;
    }
    return false;
  }

  async createSubtask(parentTaskId, subtask) {
    try {
      const res = await this._request('POST', `/api/tasks/${parentTaskId}/subtasks`, subtask);
      if (res.ok) return res.data.subtask;
    } catch (err) {
      return null;
    }
    return null;
  }

  async listApprovals(status) {
    try {
      const query = status ? `?status=${status}` : '';
      const res = await this._request('GET', `/api/approvals${query}`);
      if (res.ok) return res.data.approvals;
    } catch {
      return [];
    }
    return [];
  }

  async decideApproval(approvalId, decision, reason, decidedBy = 'user') {
    try {
      const res = await this._request('POST', `/api/approvals/${approvalId}/decide`, {
        decision,
        reason,
        decidedBy,
      });
      if (res.ok) return res.data.approval;
    } catch (err) {
      return null;
    }
    return null;
  }

  _fallbackCreateTask(task) {
    const tasksPath = path.join(REGISTRY_DIR, 'tasks.json');
    let store = { schemaVersion: 1, tasks: {} };
    if (fs.existsSync(tasksPath)) {
      try {
        store = JSON.parse(fs.readFileSync(tasksPath, 'utf-8'));
      } catch {
        // ignore
      }
    }
    const taskId = task.taskId || `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const fullTask = {
      schemaVersion: 1,
      taskId,
      title: task.title,
      description: task.description || '',
      status: task.status || 'draft',
      priority: task.priority || 'normal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: task.createdBy || 'user',
      requiresApproval: Boolean(task.requiresApproval),
      ...task,
    };
    store.tasks = store.tasks || {};
    store.tasks[taskId] = fullTask;
    fs.mkdirSync(REGISTRY_DIR, { recursive: true });
    fs.writeFileSync(tasksPath, JSON.stringify(store, null, 2), 'utf-8');
    return fullTask;
  }

  _fallbackListTasks(filter = {}) {
    const tasksPath = path.join(REGISTRY_DIR, 'tasks.json');
    if (!fs.existsSync(tasksPath)) return [];
    try {
      const store = JSON.parse(fs.readFileSync(tasksPath, 'utf-8'));
      let list = Object.values(store.tasks || {});
      if (filter.status) list = list.filter((t) => t.status === filter.status);
      if (filter.priority) list = list.filter((t) => t.priority === filter.priority);
      return list;
    } catch {
      return [];
    }
  }

  _fallbackRegister(identity) {
    const store = this._readStore();
    const instanceId = identity.instanceId || `ade-${identity.runtime || 'antigravity'}-${identity.processId}-${Date.now().toString(36)}`;
    const now = new Date().toISOString();

    const record = {
      schemaVersion: 1,
      instanceId,
      agentName: identity.agentName || `Agent ${identity.processId}`,
      runtime: identity.runtime || 'antigravity',
      processId: Number(identity.processId),
      parentProcessId: identity.parentProcessId,
      role: identity.role || 'Implementation Worker',
      department: identity.department || 'Software Engineering',
      profileLabel: identity.profileLabel,
      workspacePath: identity.workspacePath,
      projectName: identity.projectName,
      sessionId: identity.sessionId,
      registeredAt: now,
      lastHeartbeatAt: now,
      source: identity.source || 'ade-cli',
    };

    store.identities = store.identities || {};
    store.identities[instanceId] = record;
    this._writeStore(store);
    return record;
  }

  _fallbackUpdate(instanceId, updates) {
    const store = this._readStore();
    if (!store.identities || !store.identities[instanceId]) return null;

    const record = store.identities[instanceId];
    if (updates.agentName) record.agentName = updates.agentName;
    if (updates.role) record.role = updates.role;
    if (updates.department) record.department = updates.department;
    if (updates.profileLabel !== undefined) record.profileLabel = updates.profileLabel;
    record.lastHeartbeatAt = new Date().toISOString();

    this._writeStore(store);
    return record;
  }

  _fallbackDeregister(instanceId, deleteRecord) {
    const store = this._readStore();
    if (!store.identities || !store.identities[instanceId]) return false;

    if (deleteRecord) {
      delete store.identities[instanceId];
    } else {
      store.identities[instanceId].processId = 0;
    }
    this._writeStore(store);
    return true;
  }

  _fallbackList(activeOnly) {
    const store = this._readStore();
    const list = Object.values(store.identities || {});
    if (activeOnly) {
      return list.filter((i) => i.processId > 0);
    }
    return list;
  }
}

module.exports = {
  AgentOfficeClient,
  defaultClient: new AgentOfficeClient(),
};
