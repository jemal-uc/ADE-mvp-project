import React, { useState, useEffect } from 'react';
import type { WorkspaceInfo, AgentInfo } from '../api';
import { submitTask, validateWorkspace } from '../api';

interface NewTaskViewProps {
  workspaces: WorkspaceInfo[];
  sandboxRoot: string;
  agents: AgentInfo[];
  roles: Record<string, string>;
  onTaskCreated: (taskId: string) => void;
  onCancel: () => void;
}

export const NewTaskView: React.FC<NewTaskViewProps> = ({
  workspaces,
  sandboxRoot,
  roles,
  onTaskCreated,
  onCancel
}) => {
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>(
    workspaces.length > 0 ? workspaces[0].path : ''
  );
  const [customPath, setCustomPath] = useState<string>('');
  const [prompt, setPrompt] = useState<string>('');
  const [testCmd, setTestCmd] = useState<string>('npm test');
  const [workerTimeoutSec, setWorkerTimeoutSec] = useState<number>(180);
  const [maxRevisions, setMaxRevisions] = useState<number>(2);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [validationStatus, setValidationStatus] = useState<{
    valid?: boolean;
    error?: string;
  }>({});

  const activePath = customPath.trim() ? customPath.trim() : selectedWorkspace;

  useEffect(() => {
    if (activePath) {
      validateWorkspace(activePath).then((res) => {
        setValidationStatus({ valid: res.valid, error: res.error });
      });
    }
  }, [activePath]);

  const handleApplyTemplate = (tpl: string, cmd = 'npm test') => {
    setPrompt(tpl);
    setTestCmd(cmd);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      setErrorMsg('Please specify a task prompt.');
      return;
    }
    if (!activePath) {
      setErrorMsg('Please select or specify a workspace directory.');
      return;
    }
    if (validationStatus.valid === false) {
      setErrorMsg(`Cannot submit: ${validationStatus.error}`);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await submitTask({
        prompt: prompt.trim(),
        workspace: activePath,
        testCmd: testCmd.trim() ? testCmd.trim() : undefined,
        roles,
        timeouts: {
          worker: workerTimeoutSec * 1000
        },
        maxRevisions
      });

      if (res.success && res.taskId) {
        onTaskCreated(res.taskId);
      } else {
        throw new Error('Failed to create task.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error submitting task.');
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: '850px', margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', color: '#fff', fontWeight: 700 }}>Formulate New Orchestration Task</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Coordinate OpenAI Codex and Google Antigravity across planning, implementation, testing, and QA review.
          </p>
        </div>
        <button className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>

      {errorMsg && (
        <div style={{
          backgroundColor: 'rgba(239, 68, 68, 0.15)',
          border: '1px solid rgba(239, 68, 68, 0.4)',
          color: '#f87171',
          padding: '0.85rem 1rem',
          borderRadius: '8px',
          marginBottom: '1.5rem',
          fontSize: '0.9rem'
        }}>
          <strong>Submission Error:</strong> {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="card" style={{ padding: '2rem' }}>
        <div className="form-group">
          <label>Target Workspace (Sandbox Enforced)</label>
          <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0.5rem' }}>
            <select
              value={selectedWorkspace}
              onChange={(e) => {
                setSelectedWorkspace(e.target.value);
                setCustomPath('');
              }}
              style={{ flex: 1 }}
            >
              {workspaces.map((w) => (
                <option key={w.path} value={w.path}>
                  {w.name} {w.isGitRepo ? '(Git Repo)' : ''} — {w.path}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Or custom path:</span>
            <input
              type="text"
              placeholder={`e.g. ${sandboxRoot}\\my-test-app`}
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              style={{ flex: 1, fontSize: '0.85rem', padding: '0.4rem 0.6rem' }}
            />
          </div>

          {validationStatus.valid !== undefined && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.8rem' }}>
              {validationStatus.valid ? (
                <span style={{ color: 'var(--status-success)' }}>
                  ✓ Path validated within authorized sandbox root: <code>{activePath}</code>
                </span>
              ) : (
                <span style={{ color: 'var(--status-error)' }}>
                  ✗ Security violation: {validationStatus.error}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="form-group">
          <label>Task Prompt & Technical Directives</label>
          <textarea
            placeholder="Describe the software engineering task, requirements, and edge cases to handle..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={5}
            required
          />

          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Examples:</span>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem' }}
              onClick={() =>
                handleApplyTemplate(
                  'Implement a URL classifier helper in src/utils/url.js supporting Threads profile and post URLs with comprehensive regex and unit tests.',
                  'npm test'
                )
              }
            >
              Threads URL Classifier
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem' }}
              onClick={() =>
                handleApplyTemplate(
                  'Implement a math utility module math.js exporting calculateHypotenuse(a, b) and calculateArea(a, b) with input validation.',
                  'npm test'
                )
              }
            >
              Math Geometry Helper
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Worker Timeout Deadline</label>
            <select
              value={workerTimeoutSec}
              onChange={(e) => setWorkerTimeoutSec(Number(e.target.value))}
            >
              <option value={120}>120s (Fast / Micro-task)</option>
              <option value={180}>180s (Standard Default)</option>
              <option value={300}>300s (Extended / Complex Code)</option>
              <option value={480}>480s (Large File / Full Module)</option>
              <option value={600}>600s (Max Bounded)</option>
            </select>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Hard deadline for Google Antigravity. Bounded between 30s and 600s.
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Max Revision Rounds</label>
            <select
              value={maxRevisions}
              onChange={(e) => setMaxRevisions(Number(e.target.value))}
            >
              <option value={1}>1 Round (No Revisions)</option>
              <option value={2}>2 Rounds (Standard Default)</option>
              <option value={3}>3 Rounds (Iterative Refinement)</option>
              <option value={4}>4 Rounds</option>
              <option value={5}>5 Rounds (Max Allowed)</option>
            </select>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Max cycles of rejection by QA before escalating to human review.
            </div>
          </div>
        </div>

        <div className="form-group">
          <label>Automated Test Command (Optional)</label>
          <input
            type="text"
            placeholder="e.g. npm test or node --test"
            value={testCmd}
            onChange={(e) => setTestCmd(e.target.value)}
          />
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            Executed locally by orchestrator upon completion of worker edits. Test output is automatically forwarded to the reviewer.
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-secondary)',
          padding: '1rem',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle)',
          marginBottom: '1.5rem'
        }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
            Execution Agents Topology
          </div>
          <div style={{ display: 'flex', gap: '1.5rem', fontSize: '0.85rem' }}>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Analyst:</span>{' '}
              <strong>{roles.analyst || 'OpenAI Codex'}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Worker:</span>{' '}
              <strong style={{ color: '#6ee7b7' }}>{roles.implementer || 'Google Antigravity'}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>QA Reviewer:</span>{' '}
              <strong>{roles.reviewer || 'OpenAI Codex'}</strong>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ minWidth: '160px' }}
            disabled={submitting || validationStatus.valid === false}
          >
            {submitting ? 'Submitting...' : '🚀 Launch Task'}
          </button>
        </div>
      </form>
    </div>
  );
};
