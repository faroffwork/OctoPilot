import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Radio } from 'lucide-react';
import type { AuthStatus, AuthUser } from '../types/app';

interface WebAuthGateProps {
  authStatus: AuthStatus;
  onRefreshStatus: () => Promise<void>;
  onAuthenticated: (sessionToken: string, user: AuthUser) => void;
}

export function WebAuthGate({
  authStatus,
  onRefreshStatus,
  onAuthenticated,
}: WebAuthGateProps) {
  const [accessToken, setAccessToken] = useState('');
  const [showAccessToken, setShowAccessToken] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // First-run Telegram bot connection when polling is not active yet
  const [botToken, setBotToken] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [allowedUserIds, setAllowedUserIds] = useState('');
  const [bootstrapping, setBootstrapping] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!accessToken.trim()) return;
    setVerifying(true);
    setLoginError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: accessToken.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Access token rejected.');
      }
      setAccessToken('');
      onAuthenticated(data.sessionToken, data.user);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setVerifying(false);
    }
  }

  async function handleBootstrapBot(e: React.FormEvent) {
    e.preventDefault();
    setBootstrapping(true);
    setBootstrapError(null);
    try {
      const res = await fetch('/api/auth/bootstrap-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
          allowedUserIds: allowedUserIds.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to connect Telegram bot.');
      }
      setBotToken('');
      await onRefreshStatus();
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'Unable to connect Telegram bot.');
    } finally {
      setBootstrapping(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center px-4 py-12">
      <div className="w-full max-w-md mx-auto space-y-6">
        <div className="space-y-1.5 text-center">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center mx-auto mb-3">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">OctoPilot Console</h1>
          <p className="text-xs text-slate-500">
            Personal GitHub Account Manager · Protected by Telegram Bot Access Token
          </p>
        </div>

        {/* Step 1 if Telegram bot is not running yet */}
        {!authStatus.botRunning && (
          <form
            onSubmit={handleBootstrapBot}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-2.5">
              <Radio className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Step 1 · Start Telegram Bot Polling
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  The Telegram bot is not running yet. Connect your bot token so you can issue a temporary website access token from Telegram.
                </p>
              </div>
            </div>

            {!authStatus.configuredViaEnv && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Telegram Bot Token (from @BotFather)
                  </label>
                  <div className="relative">
                    <input
                      type={showBotToken ? 'text' : 'password'}
                      required
                      value={botToken}
                      onChange={(e) => setBotToken(e.target.value)}
                      placeholder="123456789:AAH..."
                      className="w-full pr-9 pl-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBotToken((v) => !v)}
                      aria-label={showBotToken ? 'Hide bot token' : 'Show bot token'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showBotToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Allowed Telegram User IDs (optional)
                  </label>
                  <input
                    type="text"
                    value={allowedUserIds}
                    onChange={(e) => setAllowedUserIds(e.target.value)}
                    placeholder="e.g. 123456789 (recommended)"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
              </div>
            )}

            {bootstrapError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {bootstrapError}
              </div>
            )}

            <button
              type="submit"
              disabled={bootstrapping || (!authStatus.configuredViaEnv && !botToken.trim())}
              className="w-full py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
            >
              {bootstrapping ? 'Connecting Bot...' : 'Start Telegram Long Polling'}
            </button>
          </form>
        )}

        {/* Step 2 / Main Token Gate */}
        <form
          onSubmit={handleLogin}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-slate-700" />
                Enter Temporary Access Token
              </h2>
              {authStatus.botRunning && authStatus.botUsername && (
                <span className="text-[11px] font-mono text-emerald-700">
                  @{authStatus.botUsername}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              {authStatus.botRunning && authStatus.botUsername ? (
                <>
                  Open <strong>@{authStatus.botUsername}</strong> in Telegram and send{' '}
                  <code className="font-mono text-slate-800">/webtoken</code> (or tap{' '}
                  <strong>Web Access Token</strong>) to generate a single-use 15-minute access token.
                </>
              ) : (
                <>
                  Once the Telegram bot is connected, send{' '}
                  <code className="font-mono text-slate-800">/webtoken</code> in Telegram to get a
                  single-use temporary access token.
                </>
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Bot-Generated Access Token
            </label>
            <div className="relative">
              <input
                type={showAccessToken ? 'text' : 'password'}
                required
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="octo_..."
                autoComplete="off"
                className="w-full pr-9 pl-3 py-2.5 text-xs font-mono text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
              />
              <button
                type="button"
                onClick={() => setShowAccessToken((v) => !v)}
                aria-label={showAccessToken ? 'Hide access token' : 'Show access token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showAccessToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {loginError && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {loginError}
            </div>
          )}

          <button
            type="submit"
            disabled={verifying || !accessToken.trim()}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
          >
            <span>{verifying ? 'Verifying Token...' : 'Unlock Website'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <p className="text-[11px] text-slate-400 text-center">
            Tokens expire after 15 minutes and unlock your Telegram account&apos;s encrypted GitHub workspace.
          </p>
        </form>
      </div>
    </div>
  );
}
