import React, { useEffect, useState } from 'react';
import { Check, Cloud, Copy, Download, Link2 } from 'lucide-react';
import type { WorkerFileEntry } from '../types/app';

interface CloudflareDeployProps {
  sessionToken: string;
}

const DEPLOY_COMMANDS = `# 1. Unzip & install dependencies
unzip octopilot-cloudflare-worker.zip && cd octopilot-worker
npm install

# 2. Create KV namespace and paste the returned ID into wrangler.toml
npx wrangler kv namespace create BOT_KV

# 3. Configure encrypted Worker secrets
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put ALLOWED_TELEGRAM_USER_IDS

# 4. Deploy to Cloudflare Workers
npm run deploy`;

export function CloudflareDeploy({ sessionToken }: CloudflareDeployProps) {
  const [files, setFiles] = useState<WorkerFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState('wrangler.toml');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [botToken, setBotToken] = useState('');
  const [workerUrl, setWorkerUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [registering, setRegistering] = useState(false);
  const [webhookMsg, setWebhookMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!sessionToken) return;
    (async () => {
      try {
        const res = await fetch('/api/worker/files', {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        const data = await res.json();
        if (Array.isArray(data.files)) {
          setFiles(data.files);
          if (data.files.length > 0 && !data.files.some((f: WorkerFileEntry) => f.path === selectedPath)) {
            setSelectedPath(data.files[0].path);
          }
        }
      } catch {
        // Ignore fetch errors
      }
    })();
  }, [sessionToken]);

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

  function copyText(id: string, content: string) {
    navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleRegisterWebhook(e: React.FormEvent) {
    e.preventDefault();
    setRegistering(true);
    setWebhookMsg(null);
    try {
      const res = await fetch('/api/telegram/register-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ botToken, workerUrl, webhookSecret }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Webhook registration failed');
      setWebhookMsg({
        ok: true,
        text: `Webhook & bot slash commands registered at ${data.webhookEndpoint}`,
      });
    } catch (err) {
      setWebhookMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Webhook registration failed',
      });
    } finally {
      setRegistering(false);
    }
  }

  const activeFile = files.find((f) => f.path === selectedPath);

  return (
    <div className="space-y-6">
      {/* Top Deployment Checklist + Webhook Tool */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-sky-700" />
                Cloudflare Workers Deployment
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Zero Node.js dependencies. Uses Cloudflare KV, Web Crypto AES-256-GCM, and fflate ZIP extraction.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadWorkerZip}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Worker ZIP
            </button>
          </div>

          <div className="relative bg-slate-950 text-slate-100 rounded-xl p-4">
            <button
              type="button"
              onClick={() => copyText('cli', DEPLOY_COMMANDS)}
              className="absolute right-3 top-3 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer"
            >
              {copiedId === 'cli' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedId === 'cli' ? 'Copied' : 'Copy'}
            </button>
            <pre className="text-xs font-mono leading-relaxed overflow-x-auto pr-16">
              {DEPLOY_COMMANDS}
            </pre>
          </div>
        </div>

        {/* Register Webhook Form */}
        <form
          onSubmit={handleRegisterWebhook}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Link2 className="w-4 h-4 text-slate-600" />
              Bind Telegram Webhook
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              After running <code className="font-mono">wrangler deploy</code>, bind your bot token and
              commands to the Worker URL.
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">Telegram Bot Token</label>
              <input
                type="password"
                required
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder="123456789:AAH..."
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">
                Deployed Worker HTTPS URL
              </label>
              <input
                type="url"
                required
                value={workerUrl}
                onChange={(e) => setWorkerUrl(e.target.value)}
                placeholder="https://octopilot-github-bot.your-name.workers.dev"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">
                Webhook Secret (optional, matches TELEGRAM_WEBHOOK_SECRET)
              </label>
              <input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="Random 32+ char secret"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>
          </div>

          {webhookMsg && (
            <div
              className={`px-3 py-2 rounded-lg text-xs border ${
                webhookMsg.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {webhookMsg.text}
            </div>
          )}

          <button
            type="submit"
            disabled={registering}
            className="w-full py-2.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            {registering ? 'Registering Webhook...' : 'Set Telegram Webhook & Commands'}
          </button>
        </form>
      </div>

      {/* Worker Source Code Browser */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Worker Source Bundle</h3>
          {activeFile && (
            <button
              type="button"
              onClick={() => copyText('file', activeFile.content)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {copiedId === 'file' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'file' ? 'Copied' : `Copy ${activeFile.path}`}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12">
          <div className="md:col-span-3 border-b md:border-b-0 md:border-r border-slate-200 p-2 bg-slate-50/70 space-y-0.5">
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedPath(f.path)}
                className={`w-full text-left px-3 py-2 text-xs font-mono rounded-lg transition-colors cursor-pointer truncate ${
                  selectedPath === f.path
                    ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                }`}
              >
                {f.path}
              </button>
            ))}
          </div>

          <div className="md:col-span-9 bg-slate-950 text-slate-100 p-4 overflow-x-auto max-h-[520px]">
            <pre className="text-xs font-mono leading-relaxed">
              {activeFile?.content || 'Loading source files...'}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
