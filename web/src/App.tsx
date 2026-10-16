import { useState, useEffect } from 'react';
import type {
  TaskRecord,
  AgentInfo,
  WorkspaceInfo,
  SystemHealth
} from './api';
import {
  fetchHealth,
  fetchAgents,
  fetchWorkspaces,
  fetchTasks
} from './api';
import { Navbar } from './components/Navbar';
import { DashboardView } from './components/DashboardView';
import { NewTaskView } from './components/NewTaskView';
import { TaskDetailView } from './components/TaskDetailView';
import { AgentRegistryView } from './components/AgentRegistryView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';

export function App() {
  const [currentView, setCurrentView] = useState<string>('dashboard');
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({
    orchestrator: 'codex',
    analyst: 'codex',
    implementer: 'antigravity',
    reviewer: 'codex'
  });
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [sandboxRoot, setSandboxRoot] = useState<string>('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [h, a, w, t] = await Promise.all([
        fetchHealth(),
        fetchAgents(),
        fetchWorkspaces(),
        fetchTasks()
      ]);
      setHealth(h);
      setAgents(a.agents);
      setRoles(a.currentRoles);
      setWorkspaces(w.workspaces);
      setSandboxRoot(w.sandboxRoot);
      setTasks(t.tasks);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to initialize connection to local orchestrator server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // Poll background task status every 6 seconds when not in live detail view
    const interval = setInterval(() => {
      fetchTasks().then((res) => setTasks(res.tasks)).catch(() => {});
    }, 6000);
    return () => clearInterval(interval);
  }, []);

  const handleNavigate = (view: string, taskId?: string) => {
    if (taskId) {
      setSelectedTaskId(taskId);
      setCurrentView('task-detail');
    } else {
      setCurrentView(view);
    }
  };

  const handleTaskCreated = (taskId: string) => {
    setSelectedTaskId(taskId);
    setCurrentView('task-detail');
    fetchTasks().then((res) => setTasks(res.tasks)).catch(() => {});
  };

  return (
    <div className="app-container">
      <Navbar
        currentView={currentView}
        onNavigate={handleNavigate}
        health={health}
        activeTaskId={selectedTaskId}
      />

      <main className="main-content">
        {error && (
          <div style={{
            backgroundColor: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid #ef4444',
            color: '#f87171',
            padding: '1rem',
            borderRadius: '8px',
            marginBottom: '1.5rem'
          }}>
            <strong>Connection Warning:</strong> {error}
          </div>
        )}

        {loading ? (
          <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            Connecting to local ADE Orchestrator daemon on <code>127.0.0.1:3000</code>...
          </div>
        ) : (
          <>
            {currentView === 'dashboard' && (
              <DashboardView
                tasks={tasks}
                agents={agents}
                roles={roles}
                onNavigate={handleNavigate}
              />
            )}

            {currentView === 'new-task' && (
              <NewTaskView
                workspaces={workspaces}
                sandboxRoot={sandboxRoot}
                agents={agents}
                roles={roles}
                onTaskCreated={handleTaskCreated}
                onCancel={() => setCurrentView('dashboard')}
              />
            )}

            {currentView === 'task-detail' && selectedTaskId && (
              <TaskDetailView
                taskId={selectedTaskId}
                onBack={() => setCurrentView('dashboard')}
              />
            )}

            {currentView === 'agents' && (
              <AgentRegistryView
                agents={agents}
                currentRoles={roles}
                onRolesUpdated={(newRoles) => setRoles(newRoles)}
              />
            )}

            {currentView === 'history' && (
              <HistoryView
                tasks={tasks}
                onSelectTask={(id) => handleNavigate('task-detail', id)}
                onRefresh={() => fetchTasks().then((r) => setTasks(r.tasks))}
              />
            )}

            {currentView === 'settings' && <SettingsView />}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
