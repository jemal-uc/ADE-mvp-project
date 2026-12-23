import React, { useState, useEffect, useRef } from 'react';
import type { WorkspaceInfo, AgentInfo, AuthorizedRoot, WorkspaceValidationResult } from '../api';
import { submitTask, validateWorkspace, fetchAuthorizedRoots, fetchWorkspaces } from '../api';

interface NewTaskViewProps {
  workspaces: WorkspaceInfo[];
  sandboxRoot: string;
  agents: AgentInfo[];
  roles: Record<string, string>;
  onTaskCreated: (taskId: string) => void;
  onCancel: () => void;
  onNavigate?: (view: string) => void;
}

export const NewTaskView: React.FC<NewTaskViewProps> = ({
  workspaces: initialWorkspaces,
  sandboxRoot: _sandboxRoot,
  roles,
  onTaskCreated,
  onCancel,
  onNavigate
}) => {
  const [roots, setRoots] = useState<AuthorizedRoot[]>([]);
  const [selectedRootId, setSelectedRootId] = useState<string>('');
  const [rootWorkspaces, setRootWorkspaces] = useState<WorkspaceInfo[]>(initialWorkspaces);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('');
  const [subfolderInput, setSubfolderInput] = useState<string>('');
  const [customPath, setCustomPath] = useState<string>('');
  const [pathMode, setPathMode] = useState<'existing' | 'subfolder' | 'custom'>('existing');

  const [prompt, setPrompt] = useState<string>('');
  const [testCmd, setTestCmd] = useState<string>('');
  const [workerTimeoutSec, setWorkerTimeoutSec] = useState<number>(180);
  const [maxRevisions, setMaxRevisions] = useState<number>(2);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [validationStatus, setValidationStatus] = useState<WorkspaceValidationResult | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);

  const folderPickerRef = useRef<HTMLInputElement>(null);

  // Load authorized roots on mount
  useEffect(() => {
    fetchAuthorizedRoots()
      .then((res) => {
        if (res.success && res.roots.length > 0) {
          setRoots(res.roots);
          const defaultRoot = res.roots.find((r) => r.isDefault) || res.roots[0];
          setSelectedRootId(defaultRoot.id);
        }
      })
      .catch(() => {});
  }, []);

  // When selected root changes, load workspaces for that root
  useEffect(() => {
    if (selectedRootId) {
      fetchWorkspaces(selectedRootId)
        .then((res) => {
          setRootWorkspaces(res.workspaces || []);
          if (res.workspaces && res.workspaces.length > 0) {
            setSelectedWorkspace(res.workspaces[0].path);
          } else {
            setSelectedWorkspace('');
            // If no existing subfolder, switch to subfolder mode
            setPathMode('subfolder');
          }
        })
        .catch(() => {});
    }
  }, [selectedRootId]);

  // Derive active workspace path based on selected mode
  const currentRoot = roots.find((r) => r.id === selectedRootId);
  let activePath = '';

  if (pathMode === 'custom') {
    activePath = customPath.trim();
  } else if (pathMode === 'subfolder' && currentRoot) {
    const cleanSub = subfolderInput.trim().replace(/^[/\\]+/, '');
    activePath = cleanSub ? `${currentRoot.canonicalPath}\\${cleanSub}` : currentRoot.canonicalPath;
  } else {
    activePath = selectedWorkspace || (currentRoot ? currentRoot.canonicalPath : '');
  }

  // Validate active path against backend
  useEffect(() => {
    if (!activePath) {
      setValidationStatus(null);
      return;
    }

    setIsValidating(true);
    const timer = setTimeout(() => {
      validateWorkspace(activePath)
        .then((res) => {
          setValidationStatus(res);
        })
        .catch((err) => {
          setValidationStatus({
            valid: false,
            error: err.message || 'Validation request failed.'
          });
        })
        .finally(() => setIsValidating(false));
    }, 200);

    return () => clearTimeout(timer);
  }, [activePath]);

  const handleApplyTemplate = (tpl: string, cmd = 'npm test') => {
    setPrompt(tpl);
    setTestCmd(cmd);
  };

  const handleFolderPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      // In Chromium / Electron browsers, files[0].path exposes full host path
      const file = e.target.files[0] as any;
      const pickedPath = file.path || file.webkitRelativePath;
      if (pickedPath) {
        setPathMode('custom');
        setCustomPath(pickedPath);
      }
    }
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
    if (validationStatus && !validationStatus.valid) {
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
    <div style={{ maxWidth: '850px', margin: '0 auto', paddingBottom: '3rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', color: '#fff', fontWeight: 700 }}>Formulate New Orchestration Task</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Coordinate OpenAI Codex and Google Antigravity across multi-root authorized workspaces.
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
        {/* Workspace Root & Target Selection */}
        <div className="form-group" style={{ marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <label style={{ margin: 0, fontWeight: 600 }}>Target Workspace & Authorized Root</label>
            {onNavigate && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                onClick={() => onNavigate('settings')}
              >
                ⚙ Manage Workspace Roots
              </button>
            )}
          </div>

          {/* Root Selector */}
          <div style={{ marginBottom: '0.85rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '0.35rem' }}>
              Authorized Workspace Root:
            </span>
            <select
              value={selectedRootId}
              onChange={(e) => {
                setSelectedRootId(e.target.value);
                setSubfolderInput('');
                setCustomPath('');
              }}
              style={{ width: '100%', fontSize: '0.88rem' }}
            >
              {roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} {r.isDefault ? '⭐ [Default]' : ''} — {r.canonicalPath}
                </option>
              ))}
            </select>
          </div>

          {/* Path Mode Radio Buttons */}
          <div style={{ display: 'flex', gap: '1.25rem', marginBottom: '0.75rem', fontSize: '0.85rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', color: pathMode === 'existing' ? '#60a5fa' : 'var(--text-secondary)' }}>
              <input
                type="radio"
                name="pathMode"
                checked={pathMode === 'existing'}
                onChange={() => setPathMode('existing')}
              />
              Select Existing Project ({rootWorkspaces.length})
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', color: pathMode === 'subfolder' ? '#60a5fa' : 'var(--text-secondary)' }}>
              <input
                type="radio"
                name="pathMode"
                checked={pathMode === 'subfolder'}
                onChange={() => setPathMode('subfolder')}
              />
              Create / Target Subdirectory
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', color: pathMode === 'custom' ? '#60a5fa' : 'var(--text-secondary)' }}>
              <input
                type="radio"
                name="pathMode"
                checked={pathMode === 'custom'}
                onChange={() => setPathMode('custom')}
              />
              Enter Full Custom Path
            </label>
          </div>

          {/* Mode 1: Existing Workspace Dropdown */}
          {pathMode === 'existing' && (
            <div>
              {rootWorkspaces.length > 0 ? (
                <select
                  value={selectedWorkspace}
                  onChange={(e) => setSelectedWorkspace(e.target.value)}
                  style={{ width: '100%', fontSize: '0.88rem' }}
                >
                  {rootWorkspaces.map((w) => (
                    <option key={w.path} value={w.path}>
                      {w.name} {w.isGitRepo ? '(Git Repo)' : ''} — {w.path}
                    </option>
                  ))}
                </select>
              ) : (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontStyle: 'italic', padding: '0.5rem 0' }}>
                  No existing subdirectories found under this root. Switch to "Create / Target Subdirectory" or "Enter Full Custom Path" below.
                </div>
              )}
            </div>
          )}

          {/* Mode 2: Subfolder Input */}
          {pathMode === 'subfolder' && currentRoot && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                <code>{currentRoot.canonicalPath}\</code>
              </span>
              <input
                type="text"
                placeholder="e.g. personal-finance-tracker or TEST1"
                value={subfolderInput}
                onChange={(e) => setSubfolderInput(e.target.value)}
                style={{ flex: 1, fontSize: '0.85rem' }}
              />
            </div>
          )}

          {/* Mode 3: Custom Path with Folder Picker */}
          {pathMode === 'custom' && (
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input
                type="text"
                placeholder="e.g. C:\Users\berto\Downloads\Portofolio\TES SEMUA AGEN\ADE\TEST1"
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                style={{ flex: 1, fontSize: '0.85rem' }}
              />
              {/* Native folder picker input */}
              <input
                type="file"
                // @ts-ignore
                webkitdirectory=""
                directory=""
                style={{ display: 'none' }}
                ref={folderPickerRef}
                onChange={handleFolderPicked}
              />
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: '0.8rem', padding: '0.45rem 0.75rem', whiteSpace: 'nowrap' }}
                onClick={() => folderPickerRef.current?.click()}
                title="Browse folder via system dialog"
              >
                📁 Browse...
              </button>
            </div>
          )}

          {/* Live Validation Feedback */}
          <div style={{ marginTop: '0.75rem' }}>
            {isValidating ? (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Validating workspace path against authorized roots...
              </span>
            ) : validationStatus ? (
              validationStatus.valid ? (
                <div style={{
                  padding: '0.6rem 0.85rem',
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  borderRadius: '6px',
                  fontSize: '0.82rem',
                  color: '#34d399'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                    <span>✓</span> Validated within authorized root: "{validationStatus.authorizedRoot?.name}"
                  </div>
                  <div style={{ marginTop: '0.25rem', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                    Canonical: <code>{validationStatus.canonicalPath}</code>
                    {validationStatus.isGitRepo && ' • Git Repository'}
                    {validationStatus.isWritable && ' • Writable'}
                  </div>
                </div>
              ) : (
                <div style={{
                  padding: '0.75rem 1rem',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                  borderRadius: '6px',
                  fontSize: '0.82rem',
                  color: '#f87171'
                }}>
                  <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>✗</span> Unauthorized Workspace: {validationStatus.error}
                  </div>
                  {validationStatus.suggestedRemediation && (
                    <div style={{ marginTop: '0.35rem', color: 'var(--text-secondary)' }}>
                      {validationStatus.suggestedRemediation}
                    </div>
                  )}
                  {onNavigate && (
                    <div style={{ marginTop: '0.5rem' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: '0.75rem', padding: '0.25rem 0.6rem' }}
                        onClick={() => onNavigate('settings')}
                      >
                        ⚙ Authorize Root in Settings
                      </button>
                    </div>
                  )}
                </div>
              )
            ) : null}
          </div>
        </div>

        {/* Task Prompt */}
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
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem' }}
              onClick={() =>
                handleApplyTemplate(
                  'Create a Personal Finance Tracker application with FastAPI backend, React + TypeScript frontend, and SQLite database for tracking income, expenses, and monthly budgets.',
                  ''
                )
              }
            >
              Personal Finance Tracker (Fullstack)
            </button>
          </div>
        </div>

        {/* Execution Options */}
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
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Max QA Revision Rounds</label>
            <select
              value={maxRevisions}
              onChange={(e) => setMaxRevisions(Number(e.target.value))}
            >
              <option value={1}>1 revision round</option>
              <option value={2}>2 revision rounds (Recommended)</option>
              <option value={3}>3 revision rounds</option>
              <option value={4}>4 revision rounds</option>
              <option value={5}>5 revision rounds (Maximum)</option>
            </select>
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: '1.5rem' }}>
          <label>Automated Verification Test Command (Optional)</label>
          <input
            type="text"
            placeholder="Leave empty to auto-detect (e.g. HTML document & asset validation, pytest, npm test)"
            value={testCmd}
            onChange={(e) => setTestCmd(e.target.value)}
          />
          <p style={{ margin: '0.4rem 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            💡 <em>Auto-detection:</em> Static HTML projects run local HTML document, asset, and syntax verification automatically. No <code>npm test</code> or <code>package.json</code> required.
          </p>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || (validationStatus !== null && !validationStatus.valid)}
          >
            {submitting ? 'Submitting Task...' : 'Launch Multi-Agent Task'}
          </button>
        </div>
      </form>
    </div>
  );
};
