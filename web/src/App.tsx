import React, { useState, useEffect } from 'react';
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

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Unhandled UI Component Error caught by ErrorBoundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center', borderColor: 'var(--status-error)' }}>
          <h2 style={{ color: '#f87171', marginBottom: '0.75rem' }}>View Rendering Error</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem', fontSize: '0.9rem' }}>
            An unexpected error occurred while rendering this page:
          </p>
          <pre style={{
            backgroundColor: '#050811',
            padding: '1rem',
            borderRadius: '6px',
            color: '#f87171',
            fontSize: '0.82rem',
            maxWidth: '650px',
            margin: '0 auto 1.5rem',
            overflowX: 'auto',
            textAlign: 'left'
          }}>
            {this.state.error?.message || 'Unknown error'}
          </pre>
          <button
            className="btn btn-primary"
            onClick={() => {
              this.setState({ hasError: false, error: null });
              this.props.onReset?.();
            }}
          >
            ↻ Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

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
      const results = await Promise.allSettled([
        fetchHealth(),
        fetchAgents(),
        fetchWorkspaces(),
        fetchTasks()
      ]);

      const [hRes, aRes, wRes, tRes] = results;

      if (hRes.status === 'fulfilled') {
        setHealth(hRes.value);
      }
      if (aRes.status === 'fulfilled') {
        setAgents(aRes.value.agents || []);
        if (aRes.value.currentRoles) {
          setRoles(aRes.value.currentRoles);
        }
      }
      if (wRes.status === 'fulfilled') {
        setWorkspaces(wRes.value.workspaces || []);
        setSandboxRoot(wRes.value.sandboxRoot || '');
      }
      if (tRes.status === 'fulfilled') {
        setTasks(tRes.value.tasks || []);
      }

      // Check if any critical fetch failed
      const rejections = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      if (rejections.length > 0 && rejections.length === results.length) {
        setError('Failed to connect to local orchestrator daemon on 127.0.0.1:3000.');
      } else {
        setError(null);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to initialize connection to local orchestrator server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const parseHash = () => {
      const hash = window.location.hash;
      if (hash.startsWith('#/tasks/')) {
        const taskId = hash.replace('#/tasks/', '');
        if (taskId) {
          setSelectedTaskId(taskId);
          setCurrentView('task-detail');
        }
      } else if (hash === '#/new-task') {
        setCurrentView('new-task');
      } else if (hash === '#/history') {
        setCurrentView('history');
      } else if (hash === '#/settings') {
        setCurrentView('settings');
      } else if (hash === '#/agents') {
        setCurrentView('agents');
      } else if (hash === '#/dashboard' || hash === '' || hash === '#/') {
        setCurrentView('dashboard');
      }
    };
    parseHash();
    window.addEventListener('hashchange', parseHash);
    return () => window.removeEventListener('hashchange', parseHash);
  }, []);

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
            marginBottom: '1.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}>
            <div>
              <strong>Connection Warning:</strong> {error}
            </div>
            <button
              className="btn btn-secondary"
              style={{ fontSize: '0.8rem', padding: '0.3rem 0.8rem' }}
              onClick={loadData}
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            Connecting to local ADE Orchestrator daemon on <code>127.0.0.1:3000</code>...
          </div>
        ) : (
          <ErrorBoundary onReset={loadData}>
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
                onNavigate={handleNavigate}
              />
            )}

            {currentView === 'task-detail' && selectedTaskId && (
              <TaskDetailView
                taskId={selectedTaskId}
                onBack={() => setCurrentView('dashboard')}
                onNavigateTask={(newId) => handleNavigate('task-detail', newId)}
              />
            )}

            {currentView === 'agents' && (
              <AgentRegistryView
                agents={agents}
                currentRoles={roles}
                onRolesUpdated={(newRoles) => setRoles(newRoles)}
                onRefresh={loadData}
                loading={loading}
                fetchError={error}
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
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}

export default App;
