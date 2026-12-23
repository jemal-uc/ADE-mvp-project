import React, { useEffect, useState } from 'react';

import type {
  AuthenticationMethod,
  IsolationMethod,
  RunnerRegistrationRequest,
  RuntimeProfile,
  RuntimeProvider,
} from '../../../shared/runtime.js';
import { Button } from './ui/Button.js';
import { Modal } from './ui/Modal.js';

interface RuntimeManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType = 'profiles' | 'register' | 'audit';

interface StrategyInfo {
  id: string;
  label: string;
  description: string;
  isolationLevel: string;
  verified: boolean;
}

export function RuntimeManagerModal({ isOpen, onClose }: RuntimeManagerModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>('profiles');
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [strategies, setStrategies] = useState<StrategyInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Registration Form State
  const [formProfileId, setFormProfileId] = useState('');
  const [formDisplayLabel, setFormDisplayLabel] = useState('');
  const [formProvider, setFormProvider] = useState<RuntimeProvider>('antigravity');
  const [formAuthMethod, setFormAuthMethod] = useState<AuthenticationMethod>('google-oauth');
  const [formIsolationMethod, setFormIsolationMethod] = useState<IsolationMethod>('windows-user');
  const [formEndpoint, setFormEndpoint] = useState('http://127.0.0.1:4630');
  const [formAuthToken, setFormAuthToken] = useState('');
  const [formOsUser, setFormOsUser] = useState('');
  const [formWorkspaces, setFormWorkspaces] = useState('');

  const fetchRuntimes = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/runtimes');
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      const data = await res.json();
      if (data.ok) {
        setProfiles(data.profiles || []);
        setStrategies(data.isolationStrategies || []);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void fetchRuntimes();
    }
  }, [isOpen]);

  const handleVerify = async (profileId: string) => {
    setNotice(`Verifying runtime profile "${profileId}"...`);
    try {
      const res = await fetch('/api/runtimes/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
      const data = await res.json();
      if (data.ok) {
        setNotice(
          data.verified
            ? `Verification SUCCEEDED for "${profileId}": Authenticated context confirmed.`
            : `Verification FAILED for "${profileId}": Account is unverified. Routing will fail-closed.`,
        );
        void fetchRuntimes();
      } else {
        setNotice(`Verification error: ${data.error}`);
      }
    } catch (err: unknown) {
      setNotice(`Verification request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleRegisterRunner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formProfileId.trim() || !formDisplayLabel.trim() || !formAuthToken.trim()) {
      setError('Please fill in Profile ID, Display Label, and Auth Token');
      return;
    }

    const payload: RunnerRegistrationRequest = {
      runtimeProfileId: formProfileId.trim(),
      displayLabel: formDisplayLabel.trim(),
      provider: formProvider,
      authenticationMethod: formAuthMethod,
      isolationMethod: formIsolationMethod,
      osUserContextId: formOsUser.trim() || 'unknown-context',
      runnerEndpoint: formEndpoint.trim(),
      runnerAuthToken: formAuthToken.trim(),
      allowedWorkspacePaths: formWorkspaces
        .split('\n')
        .map((p) => p.trim())
        .filter(Boolean),
    };

    try {
      const res = await fetch('/api/runtimes/runners/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.ok) {
        setNotice(`Runner "${payload.runtimeProfileId}" registered successfully!`);
        setActiveTab('profiles');
        void fetchRuntimes();
      } else {
        setError(`Registration failed: ${data.error}`);
      }
    } catch (err: unknown) {
      setError(`Registration error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="🛡️ Multi-Runtime Account & Authentication Manager"
      className="max-w-5xl w-full h-[88vh] flex flex-col"
    >
      {/* Top Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border pb-3 mb-4">
        <div className="flex items-center gap-2">
          <Button
            variant={activeTab === 'profiles' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('profiles')}
          >
            Runtime Profiles
          </Button>
          <Button
            variant={activeTab === 'register' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('register')}
          >
            + Register Runner
          </Button>
          <Button
            variant={activeTab === 'audit' ? 'accent' : 'default'}
            size="sm"
            onClick={() => setActiveTab('audit')}
          >
            Security Audit & Matrix
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="default" size="sm" onClick={fetchRuntimes} disabled={loading}>
            {loading ? 'Refreshing...' : '🔄 Refresh'}
          </Button>
        </div>
      </div>

      {/* Notifications */}
      {notice && (
        <div className="mb-3 px-3 py-2 bg-accent/20 border border-accent text-accent-light text-xs font-mono flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-text-muted hover:text-text font-bold ml-2">
            ✕
          </button>
        </div>
      )}

      {error && (
        <div className="mb-3 px-3 py-2 bg-red-900/30 border border-red-500 text-red-200 text-xs font-mono flex items-center justify-between">
          <span>⚠️ {error}</span>
          <button onClick={() => setError(null)} className="text-text-muted hover:text-text font-bold ml-2">
            ✕
          </button>
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto pr-1">
        {/* TAB 1: RUNTIME PROFILES */}
        {activeTab === 'profiles' && (
          <div className="space-y-4">
            <div className="p-3 bg-bg-dark border border-border text-xs text-text-muted">
              <span className="text-accent font-bold">FAIL-CLOSED ROUTING POLICY:</span> Tasks assigned to secondary
              accounts will strictly fail dispatch unless backed by a verified independent runner context. Silent
              fallback to host default Google account credentials is permanently blocked by security policy.
            </div>

            <div className="grid grid-cols-1 gap-3">
              {profiles.map((profile) => {
                const isVerified = profile.verificationStatus === 'verified';
                const isHost = profile.runtimeProfileId === 'profile-host-default';

                return (
                  <div
                    key={profile.runtimeProfileId}
                    className="p-4 bg-bg-darker border-2 border-border rounded flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-text">{profile.displayLabel}</span>
                          <span className="text-2xs font-mono px-1.5 py-0.5 bg-bg-dark border border-border text-text-muted">
                            {profile.runtimeProfileId}
                          </span>
                          {isHost && (
                            <span className="text-2xs font-bold px-1.5 py-0.5 bg-blue-900/40 border border-blue-500 text-blue-300">
                              HOST DEFAULT
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-text-muted mt-0.5">
                          Provider: <span className="text-text font-semibold">{profile.provider}</span> | Auth: <span className="text-text font-semibold">{profile.authenticationMethod}</span> | Isolation: <span className="text-text font-semibold">{profile.isolationMethod}</span>
                        </div>
                      </div>

                      {/* Verification Badge */}
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-2xs font-bold px-2 py-0.5 border ${
                            isVerified
                              ? 'bg-emerald-900/40 border-emerald-500 text-emerald-300'
                              : 'bg-amber-900/40 border-amber-500 text-amber-300'
                          }`}
                        >
                          {isVerified ? '✓ VERIFIED' : '⚠️ UNVERIFIED'}
                        </span>
                        <span
                          className={`text-2xs font-bold px-1.5 py-0.5 border ${
                            profile.status === 'online'
                              ? 'bg-emerald-900/20 border-emerald-500 text-emerald-400'
                              : 'bg-slate-800 border-slate-600 text-slate-400'
                          }`}
                        >
                          {profile.status.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    {/* Metadata Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-2xs font-mono bg-bg-dark p-2 border border-border">
                      <div>
                        <span className="text-text-muted">OS User Context: </span>
                        <span className="text-accent">{profile.osUserContextId || 'Not Bound'}</span>
                      </div>
                      <div>
                        <span className="text-text-muted">Runner Endpoint: </span>
                        <span className="text-accent">{profile.runnerEndpoint || 'Local Process'}</span>
                      </div>
                      <div>
                        <span className="text-text-muted">Account Identity: </span>
                        <span className="text-text font-bold">{profile.verifiedAccountIdentity || 'Unidentified'}</span>
                      </div>
                      <div>
                        <span className="text-text-muted">Last Verified: </span>
                        <span className="text-text-muted">{profile.lastVerifiedAt || 'Never'}</span>
                      </div>
                      <div className="md:col-span-2">
                        <span className="text-text-muted">Verification Method: </span>
                        <span className="text-text">{profile.verificationMethod || 'None'}</span>
                      </div>
                    </div>

                    {/* Associated Agents */}
                    {profile.associatedAgentIds && profile.associatedAgentIds.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-2xs text-text-muted">Bound Agents:</span>
                        {profile.associatedAgentIds.map((ag) => (
                          <span
                            key={ag}
                            className="text-2xs px-1.5 py-0.5 bg-bg-dark border border-border text-text font-semibold"
                          >
                            👤 {ag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-border">
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleVerify(profile.runtimeProfileId)}
                        title="Run authentication and context check"
                      >
                        ⚡ Verify Context
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: REGISTER RUNNER DAEMON */}
        {activeTab === 'register' && (
          <form onSubmit={handleRegisterRunner} className="space-y-4 max-w-2xl bg-bg-darker p-4 border border-border">
            <div className="text-xs text-text-muted mb-2">
              Connect a dedicated Agent Runner daemon running under a separate Windows user context or environment.
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Runtime Profile ID *</label>
                <input
                  type="text"
                  value={formProfileId}
                  onChange={(e) => setFormProfileId(e.target.value)}
                  placeholder="profile-research-isolated"
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Display Label *</label>
                <input
                  type="text"
                  value={formDisplayLabel}
                  onChange={(e) => setFormDisplayLabel(e.target.value)}
                  placeholder="Secondary Isolated Runner (Research)"
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Provider</label>
                <select
                  value={formProvider}
                  onChange={(e) => setFormProvider(e.target.value as RuntimeProvider)}
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                >
                  <option value="antigravity">Antigravity</option>
                  <option value="goose">Goose</option>
                  <option value="codex">Codex</option>
                  <option value="claude">Claude</option>
                </select>
              </div>

              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Auth Method</label>
                <select
                  value={formAuthMethod}
                  onChange={(e) => setFormAuthMethod(e.target.value as AuthenticationMethod)}
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                >
                  <option value="google-oauth">Google OAuth</option>
                  <option value="gemini-enterprise">Gemini Enterprise</option>
                  <option value="gemini-api-key">Gemini API Key</option>
                  <option value="adc">Google ADC</option>
                </select>
              </div>

              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Isolation Method</label>
                <select
                  value={formIsolationMethod}
                  onChange={(e) => setFormIsolationMethod(e.target.value as IsolationMethod)}
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                >
                  <option value="windows-user">Windows User</option>
                  <option value="virtual-machine">Virtual Machine</option>
                  <option value="process-environment">Process Env</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Runner Endpoint *</label>
                <input
                  type="text"
                  value={formEndpoint}
                  onChange={(e) => setFormEndpoint(e.target.value)}
                  placeholder="http://127.0.0.1:4630"
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-2xs font-mono text-text-muted mb-1">Bearer Auth Token *</label>
                <input
                  type="password"
                  value={formAuthToken}
                  onChange={(e) => setFormAuthToken(e.target.value)}
                  placeholder="Secret runner token"
                  className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-2xs font-mono text-text-muted mb-1">OS User Context</label>
              <input
                type="text"
                value={formOsUser}
                onChange={(e) => setFormOsUser(e.target.value)}
                placeholder="gilberto-pc\ade-research-runner"
                className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
              />
            </div>

            <div>
              <label className="block text-2xs font-mono text-text-muted mb-1">Allowed Workspace Paths (one per line)</label>
              <textarea
                value={formWorkspaces}
                onChange={(e) => setFormWorkspaces(e.target.value)}
                rows={3}
                placeholder="C:\Users\berto\Downloads\Portofolio\ADE CLI\scratch"
                className="w-full bg-bg-dark border border-border px-2 py-1 text-xs text-text font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="accent" size="sm" type="submit">
                Register & Verify Runner
              </Button>
            </div>
          </form>
        )}

        {/* TAB 3: AUDIT & ISOLATION STRATEGIES */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="p-3 bg-bg-dark border border-border">
              <h3 className="text-xs font-bold text-accent mb-1">Deep Authentication Audit Findings</h3>
              <p className="text-2xs text-text leading-relaxed font-mono">
                1. Installed binary: <span className="text-text-muted">C:\Users\berto\AppData\Local\agy\bin\agy.exe (v1.5.16)</span><br />
                2. CLI flags inspect: No per-invocation --account or --profile flag exists for core LLM subscription selection.<br />
                3. Windows Credential Manager: Target <span className="text-text-muted">LegacyGeneric:target=gemini:antigravity</span> is a singleton per Windows User context.<br />
                4. Discovery: Environment variable <span className="text-text-muted">AGY_ACCOUNT</span> switches marketplace plugin accounts (list_plugin_accounts), not core LLM subscription OAuth.<br />
                5. Boundary Rule: True multi-account isolation requires OS process user boundaries (Strategy B) or explicit API Key / ADC runtimes (Strategy D).
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold text-text mb-2">Evaluated Isolation Strategies</h3>
              {strategies.map((st) => (
                <div key={st.id} className="p-3 bg-bg-darker border border-border flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-xs text-text">{st.label}</span>
                      <span className="text-2xs font-mono px-1 py-0.2 bg-bg-dark border border-border text-text-muted">
                        {st.id}
                      </span>
                    </div>
                    <p className="text-2xs text-text-muted mt-1">{st.description}</p>
                    <div className="text-2xs font-mono text-accent mt-0.5">Isolation Level: {st.isolationLevel}</div>
                  </div>
                  <div>
                    <span
                      className={`text-2xs font-bold px-2 py-0.5 border ${
                        st.verified
                          ? 'bg-emerald-900/40 border-emerald-500 text-emerald-300'
                          : 'bg-slate-800 border-slate-600 text-slate-400'
                      }`}
                    >
                      {st.verified ? 'SUPPORTED' : 'FUTURE / PLANNED'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
