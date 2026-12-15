import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Play, Radio, RefreshCw, Square } from 'lucide-react';

interface PollingEventLog {
  updateId: number;
  kind: string;
  userId?: number;
  summary: string;
  timestamp: string;
}

interface PollingStatus {
  running: boolean;
  configuredViaEnv: boolean;
  botUsername: string | null;
  botId: number | null;
  allowedUserIds: string | null;
  updatesProcessed: number;
  lastUpdateAt: string | null;
  lastError: string | null;
  startedAt: string | null;
  recentEvents: PollingEventLog[];
}

interface LongPollingPanelProps {
  sessionToken: string;
  onStatusChange?: (running: boolean, botUsername: string | null) => void;
}

export function LongPollingPanel({ sessionToken, onStatusChange }: LongPollingPanelProps) {
  const [status, setStatus] = useState<PollingStatus | null>(null);
  const [botToken, setBotToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [allowedUserIds, setAllowedUserIds] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionToken}`,
  };

  async function fetchStatus() {
    try {
      const res = await fetch('/api/telegram/polling/status', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as PollingStatus;
      setStatus(data);
      onStatusChange?.(data.running, data.botUsername);
    } catch {
      // Ignore transient poll errors
    }
  }

  useEffect(() => {
    if (!sessionToken) return;
    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, [sessionToken]);

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/telegram/polling/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
          allowedUserIds: allowedUserIds.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start long polling');
      }
      setStatus(data);
      setBotToken('');
      onStatusChange?.(data.running, data.botUsername);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start long polling');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStop() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/telegram/polling/stop', {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to stop polling');
      setStatus(data);
      onStatusChange?.(data.running, data.botUsername);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stop polling');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Long Polling Configuration & Control */}
        <form
          onSubmit={handleStart}
          className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Radio className="w-4 h-4 text-sky-700" />
                Telegram Long Polling Runner
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Runs the bot directly from this server using Telegram{' '}
                <code className="font-mono">getUpdates</code> — no public webhook or Cloudflare deployment
                required yet.
              </p>
            </div>
            {status && (
              <span
                className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                  status.running ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {status.running ? 'Running' : 'Stopped'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-4 py-3 border-y border-slate-100 text-xs">
            <div>
              <p className="text-slate-500">Bot Handle</p>
              <p className="font-semibold text-slate-900 mt-0.5 truncate">
                {status?.botUsername ? `@${status.botUsername}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Updates Processed</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {status?.updatesProcessed ?? 0}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Last Update</p>
              <p className="font-mono text-slate-900 tabular-nums mt-0.5">
                {status?.lastUpdateAt
                  ? new Date(status.lastUpdateAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : '—'}
              </p>
            </div>
          </div>

          {!status?.running && (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Telegram Bot Token{' '}
                  {status?.configuredViaEnv
                    ? '(optional — TELEGRAM_BOT_TOKEN detected in environment)'
                    : '(from @BotFather)'}
                </label>
                <div className="relative">
                  <input
                    type={showToken ? 'text' : 'password'}
                    required={!status?.configuredViaEnv}
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder={
                      status?.configuredViaEnv
                        ? 'Leave blank to use TELEGRAM_BOT_TOKEN from secrets'
                        : '123456789:AAH...'
                    }
                    className="w-full pr-9 pl-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    aria-label={showToken ? 'Hide bot token' : 'Show bot token'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Allowed Telegram User IDs (optional, comma-separated)
                </label>
                <input
                  type="text"
                  value={allowedUserIds}
                  onChange={(e) => setAllowedUserIds(e.target.value)}
                  placeholder="e.g. 123456789 (leave empty to allow any user)"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>
          )}

          {(error || status?.lastError) && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error || status?.lastError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-slate-500">
              Automatically clears any active webhook via <code className="font-mono">deleteWebhook</code>{' '}
              on start.
            </p>
            {status?.running ? (
              <button
                type="button"
                disabled={submitting}
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5" />
                {submitting ? 'Stopping...' : 'Stop Polling'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting || (!status?.configuredViaEnv && !botToken.trim())}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5" />
                {submitting ? 'Connecting...' : 'Start Long Polling'}
              </button>
            )}
          </div>
        </form>

        {/* Right: Incoming Update Feed */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Incoming Telegram Updates</h3>
              <p className="text-xs text-slate-500">
                Live stream of updates received via <code className="font-mono">getUpdates</code>
              </p>
            </div>
            <button
              type="button"
              onClick={fetchStatus}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
              title="Refresh updates"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {!status || status.recentEvents.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-1">
              <p className="font-medium text-slate-700">No updates received yet</p>
              <p>
                {status?.running
                  ? `Open @${status.botUsername} in Telegram and send /start.`
                  : 'Start long polling, then send /start to your bot in Telegram.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-500 border-b border-slate-100 bg-slate-50/70">
                    <th className="py-2 px-4 font-medium">Update</th>
                    <th className="py-2 px-3 font-medium">User ID</th>
                    <th className="py-2 px-3 font-medium">Event</th>
                    <th className="py-2 px-4 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {status.recentEvents.map((ev) => (
                    <tr key={ev.updateId} className="hover:bg-slate-50/70">
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                        {ev.updateId}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-700">
                        {ev.userId ?? '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-900 truncate max-w-[200px]">
                        {ev.summary}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">
                        {new Date(ev.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
