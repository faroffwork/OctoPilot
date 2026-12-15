import React, { useEffect, useState } from 'react';
import {
  Check,
  Globe,
  Lock,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { BotAccessState } from '../types/app';

interface AccessControlPanelProps {
  sessionToken: string;
  currentUserId: number;
}

export function AccessControlPanel({
  sessionToken,
  currentUserId,
}: AccessControlPanelProps) {
  const [accessState, setAccessState] = useState<BotAccessState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newUserId, setNewUserId] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newLabel, setNewLabel] = useState('');

  async function fetchAccess() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/access', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load access control settings');
      }
      setAccessState(data as BotAccessState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load access control');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchAccess();
  }, [sessionToken]);

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    const cleanedId = newUserId.trim();
    if (!/^\d{3,20}$/.test(cleanedId)) {
      setError('Enter a valid numeric Telegram User ID (3–20 digits).');
      return;
    }

    setBusyKey('add-user');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/access/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          userId: cleanedId,
          username: newUsername.trim() || undefined,
          label: newLabel.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to allow Telegram user');
      }
      setAccessState(data as BotAccessState);
      setNewUserId('');
      setNewUsername('');
      setNewLabel('');
      setNotice(`Telegram user ${cleanedId} is now allowed to use the bot and web console.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add user');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApproveRequest(userId: number, username?: string, firstName?: string) {
    setBusyKey(`approve:${userId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/access/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          userId,
          username: username || undefined,
          label: firstName || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to approve user');
      }
      setAccessState(data as BotAccessState);
      setNotice(`Approved Telegram user #${userId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDismissRequest(userId: number) {
    setBusyKey(`dismiss:${userId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/access/requests/${userId}/dismiss`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to dismiss request');
      }
      setAccessState(data as BotAccessState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dismiss failed');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveUser(userId: number) {
    setBusyKey(`remove:${userId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/access/users/${userId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to remove user');
      }
      setAccessState(data as BotAccessState);
      setNotice(`Revoked access and any active web sessions for user #${userId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remove failed');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSetMode(mode: 'allowlist' | 'open') {
    if (!accessState || accessState.allowMode === mode) return;
    setBusyKey(`mode:${mode}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/access/mode', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ allowMode: mode }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update access mode');
      }
      setAccessState(data as BotAccessState);
      setNotice(
        mode === 'open'
          ? 'Bot access is now open to any Telegram user. Each user stores their own isolated GitHub accounts.'
          : 'Bot access is now restricted to Admins and approved Telegram User IDs.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mode update failed');
    } finally {
      setBusyKey(null);
    }
  }

  const allAdminIds = Array.from(
    new Set([...(accessState?.envAdminIds || []), ...(accessState?.adminIds || [])])
  );
  const envAllowedOnlyIds = (accessState?.envAllowedIds || []).filter(
    (id) => !allAdminIds.includes(id)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Telegram User Access Control
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Authorize other Telegram users to use OctoPilot with their own isolated GitHub accounts, or manage requests directly from Telegram with <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">/users</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchAccess}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors self-start sm:self-auto cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-sm px-4 py-3 rounded-xl">
          {error}
        </div>
      )}

      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm px-4 py-3 rounded-xl">
          {notice}
        </div>
      )}

      {/* Access Policy Mode */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-slate-700" />
              Bot Access Policy
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Every authorized Telegram user gets their own private GitHub PAT vault, repository workspace, and <code className="font-mono">/webtoken</code> login. Only Admins can manage users, control Long Polling, or export Worker files.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={() => handleSetMode('allowlist')}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
              accessState?.allowMode !== 'open'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Lock className="w-4 h-4" />
                Allowlist Only
              </span>
              {accessState?.allowMode !== 'open' && (
                <span className="text-xs font-mono opacity-80">Active</span>
              )}
            </div>
            <p
              className={`text-xs mt-1.5 ${
                accessState?.allowMode !== 'open' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Only Admins and explicitly approved Telegram User IDs can interact with the bot or sign into the web console. Others can tap &ldquo;Request Access&rdquo; in Telegram.
            </p>
          </button>

          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={() => handleSetMode('open')}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
              accessState?.allowMode === 'open'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Globe className="w-4 h-4" />
                Open to Any Telegram User
              </span>
              {accessState?.allowMode === 'open' && (
                <span className="text-xs font-mono opacity-80">Active</span>
              )}
            </div>
            <p
              className={`text-xs mt-1.5 ${
                accessState?.allowMode === 'open' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Any Telegram user who finds the bot can start using it with their own GitHub tokens. Admin panels and Worker controls stay restricted to Admins.
            </p>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Add Allowed User Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-slate-700" />
              Allow Telegram User
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Ask the user to message the bot (<code className="font-mono">/start</code>) — the bot immediately shows their numeric Telegram User ID and a Request Access button.
            </p>
          </div>

          <form onSubmit={handleAddUser} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Telegram User ID <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={newUserId}
                onChange={(e) => setNewUserId(e.target.value)}
                placeholder="e.g. 987654321"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Label / Name (optional)
              </label>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="e.g. Alex (Frontend)"
                maxLength={60}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Telegram Username (optional)
              </label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="e.g. alex_dev"
                maxLength={60}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
              />
            </div>

            <button
              type="submit"
              disabled={busyKey !== null}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-4 h-4" />
              {busyKey === 'add-user' ? 'Adding User...' : 'Grant Bot & Web Access'}
            </button>
          </form>
        </section>

        {/* Pending Requests */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Pending Access Requests
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Telegram users who tapped &ldquo;Request Access&rdquo; in the bot.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {accessState?.pendingRequests.length ?? 0} pending
            </span>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-400">Loading requests...</div>
          ) : !accessState || accessState.pendingRequests.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg">
              No pending access requests right now.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {accessState.pendingRequests.map((req) => (
                <div
                  key={req.userId}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {req.firstName || 'Telegram User'}
                      {req.username ? ` · @${req.username}` : ''}
                    </div>
                    <div className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">
                      ID {req.userId} · Requested {new Date(req.requestedAt).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        handleApproveRequest(req.userId, req.username, req.firstName)
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleDismissRequest(req.userId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Admins & Approved Users */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-700" />
              Authorized Users & Admins
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Removing an approved user immediately revokes their bot access, unused web login tokens, and active web sessions.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {allAdminIds.length + envAllowedOnlyIds.length + (accessState?.allowedUsers.length || 0)} total
          </span>
        </div>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {allAdminIds.map((id) => {
            const fromEnv = accessState?.envAdminIds.includes(id);
            return (
              <div
                key={`admin-${id}`}
                className="p-3.5 flex items-center justify-between gap-3 bg-slate-50/60"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 font-mono tabular-nums">
                    ID {id}
                    {id === currentUserId ? ' (You)' : ''}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Admin · {fromEnv ? 'Pinned via environment config' : 'Primary bot owner'}
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-500 shrink-0">Admin</span>
              </div>
            );
          })}

          {envAllowedOnlyIds.map((id) => (
            <div
              key={`env-allowed-${id}`}
              className="p-3.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 font-mono tabular-nums">
                  ID {id}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Allowed User · Configured via ALLOWED_TELEGRAM_USER_IDS
                </div>
              </div>
              <span className="text-xs font-mono text-slate-400 shrink-0">Env config</span>
            </div>
          ))}

          {(accessState?.allowedUsers || []).map((u) => (
            <div
              key={`user-${u.userId}`}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 truncate">
                  {u.label || (u.username ? `@${u.username}` : `Telegram User #${u.userId}`)}
                  {u.label && u.username ? ` · @${u.username}` : ''}
                </div>
                <div className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">
                  ID {u.userId} · Added {new Date(u.addedAt).toLocaleDateString()}
                </div>
              </div>

              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => handleRemoveUser(u.userId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg self-start sm:self-auto cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
