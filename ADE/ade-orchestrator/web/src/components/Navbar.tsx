import React from 'react';
import type { SystemHealth } from '../api';

interface NavbarProps {
  currentView: string;
  onNavigate: (view: string) => void;
  health: SystemHealth | null;
  activeTaskId: string | null;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentView,
  onNavigate,
  health,
  activeTaskId
}) => {
  return (
    <header className="top-nav">
      <div className="nav-brand" onClick={() => onNavigate('dashboard')}>
        <div className="brand-icon">A</div>
        <div>
          <span className="brand-title">ADE Orchestrator</span>
          <span className="brand-sub">Control Center</span>
        </div>
      </div>

      <nav className="nav-links">
        <button
          className={`nav-btn ${currentView === 'dashboard' ? 'active' : ''}`}
          onClick={() => onNavigate('dashboard')}
        >
          Dashboard
        </button>
        <button
          className={`nav-btn ${currentView === 'new-task' ? 'active' : ''}`}
          onClick={() => onNavigate('new-task')}
        >
          + New Task
        </button>
        {activeTaskId && (
          <button
            className={`nav-btn ${currentView === 'task-detail' ? 'active' : ''}`}
            onClick={() => onNavigate('task-detail')}
          >
            Live Task ({activeTaskId.slice(-6)})
          </button>
        )}
        <button
          className={`nav-btn ${currentView === 'agents' ? 'active' : ''}`}
          onClick={() => onNavigate('agents')}
        >
          Agent Registry
        </button>
        <button
          className={`nav-btn ${currentView === 'history' ? 'active' : ''}`}
          onClick={() => onNavigate('history')}
        >
          History
        </button>
        <button
          className={`nav-btn ${currentView === 'settings' ? 'active' : ''}`}
          onClick={() => onNavigate('settings')}
        >
          Settings
        </button>
      </nav>

      <div className="nav-status">
        <div className="loopback-pill">
          <div className="pulse-dot"></div>
          <span>127.0.0.1:3000</span>
        </div>
        {health && (
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Node {health.nodeVersion} | DB: {health.database}
          </span>
        )}
      </div>
    </header>
  );
};
