import React, { useEffect, useState } from 'react';
import {
  Cloud,
  Download,
  FileArchive,
  FolderGit2,
  LogOut,
  Menu,
  Radio,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AccessControlPanel } from './components/AccessControlPanel';
import { CloudflareDeploy } from './components/CloudflareDeploy';
import { GitHubWorkspace } from './components/GitHubWorkspace';
import { LongPollingPanel } from './components/LongPollingPanel';
import { WebAuthGate } from './components/WebAuthGate';
import { ZipPublisher } from './components/ZipPublisher';
import type { AuthStatus, AuthUser, SafeGitHubAccount } from './types/app';

type ActiveTab = 'polling' | 'workspace' | 'zip' | 'access' | 'deploy';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: 'polling', label: 'Long Polling', icon: Radio, adminOnly: true },
  { id: 'workspace', label: 'GitHub Workspace', icon: FolderGit2 },
  { id: 'zip', label: 'ZIP to Repo', icon: FileArchive },
  { id: 'access', label: 'Access Control', icon: ShieldCheck, adminOnly: true },
  { id: 'deploy', label: 'Cloudflare Deploy', icon: Cloud, adminOnly: true },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [sessionToken, setSessionToken] = useState<string>('');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [accounts, setAccounts] = useState<SafeGitHubAccount[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pollingBot, setPollingBot] = useState<{ running: boolean; username: string | null }>({
    running: false,
    username: null,
  });

  async function fetchAuthStatus(token = sessionToken) {
    try {
      const res = await fetch('/api/auth/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) return;
      const data = (await res.json()) as AuthStatus;
      setAuthStatus(data);
      setPollingBot({ running: Boolean(data.botRunning), username: data.botUsername || null });
      if (!data.authenticated && token) {
        setSessionToken('');
        setAuthUser(null);
        setAccounts([]);
      }
    } catch {
      // Ignore transient status fetch errors
    }
  }

  useEffect(() => {
    fetchAuthStatus('');
  }, []);

  async function refreshAccounts(token = sessionToken) {
    if (!token) return;
    try {
      const res = await fetch('/api/accounts', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        setSessionToken('');
        setAuthUser(null);
        setAccounts([]);
        await fetchAuthStatus('');
        return;
      }
      const data = await res.json();
      if (Array.isArray(data.accounts)) {
        setAccounts(data.accounts);
      }
    } catch {
      // Ignore error
    }
  }

  useEffect(() => {
    if (!sessionToken) return;
    refreshAccounts(sessionToken);
    if (authUser?.isAdmin) {
      fetch('/api/telegram/polling/status', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) {
            setPollingBot({ running: Boolean(data.running), username: data.botUsername || null });
          }
        })
        .catch(() => {});
    }
  }, [sessionToken, authUser?.isAdmin]);

  async function handleLogout() {
    if (sessionToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
      } catch {
        // Ignore network error on logout
      }
    }
    setSessionToken('');
    setAuthUser(null);
    setAccounts([]);
    await fetchAuthStatus('');
  }

  async function handleDownloadWorkerZip() {
    if (!sessionToken) return;
    const res = await fetch('/api/worker/download.zip', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'octopilot-cloudflare-worker.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs font-mono text-slate-500">
        Checking access status...
      </div>
    );
  }

  if (!sessionToken || !authUser) {
    return (
      <WebAuthGate
        authStatus={authStatus}
        onRefreshStatus={() => fetchAuthStatus('')}
        onAuthenticated={(token, user) => {
          setSessionToken(token);
          setAuthUser(user);
          setAuthStatus((prev) =>
            prev ? { ...prev, authenticated: true, user } : prev
          );
        }}
      />
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.adminOnly || authUser.isAdmin);
  const safeActiveTab: ActiveTab = visibleNavItems.some((item) => item.id === activeTab)
    ? activeTab
    : 'workspace';

  const activeAccount = accounts.find((a) => a.isActive) ?? accounts[0];
  const currentTitle =
    visibleNavItems.find((n) => n.id === safeActiveTab)?.label || 'GitHub Workspace';
  const telegramLabel = authUser.username
    ? `@${authUser.username}`
    : `${authUser.firstName} (#${authUser.id})`;
  const roleLabel = authUser.isAdmin ? 'Admin' : 'Member';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-14 px-5 border-b border-slate-200 flex items-center">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            OctoPilot
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = safeActiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-2">
          <div className="space-y-0.5">
            <div className="font-medium text-slate-800 truncate">
              {pollingBot.running && pollingBot.username
                ? `Polling · @${pollingBot.username}`
                : 'Polling · Stopped'}
            </div>
            <div className="truncate tabular-nums">
              {activeAccount ? `@${activeAccount.login} · ` : ''}
              {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'}
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400">
              {telegramLabel} · {roleLabel}
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-white h-full border-r border-slate-200 p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                <span className="text-base font-bold text-slate-900">OctoPilot</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = safeActiveTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                        active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-2">
              <div className="text-[11px] font-mono text-slate-500 truncate">
                {telegramLabel} · {roleLabel}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 md:pl-60 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>OctoPilot</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">{currentTitle}</span>
            </div>
          </div>

          {authUser.isAdmin && (
            <button
              type="button"
              onClick={handleDownloadWorkerZip}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Worker ZIP
            </button>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {safeActiveTab === 'polling' && authUser.isAdmin && (
            <LongPollingPanel
              sessionToken={sessionToken}
              onStatusChange={(running, username) => setPollingBot({ running, username })}
            />
          )}
          {safeActiveTab === 'workspace' && (
            <GitHubWorkspace
              sessionToken={sessionToken}
              accounts={accounts}
              onAccountsChanged={() => refreshAccounts()}
            />
          )}
          {safeActiveTab === 'zip' && (
            <ZipPublisher
              sessionToken={sessionToken}
              accounts={accounts}
              isAdmin={authUser.isAdmin}
            />
          )}
          {safeActiveTab === 'access' && authUser.isAdmin && (
            <AccessControlPanel sessionToken={sessionToken} currentUserId={authUser.id} />
          )}
          {safeActiveTab === 'deploy' && authUser.isAdmin && (
            <CloudflareDeploy sessionToken={sessionToken} />
          )}
        </main>
      </div>
    </div>
  );
}
