import React, { useRef, useState } from 'react';
import { unzipSync } from 'fflate';
import { CheckCircle2, Download, ExternalLink, FileArchive, GitBranchPlus, UploadCloud } from 'lucide-react';
import type { SafeGitHubAccount } from '../types/app';

interface ZipPublisherProps {
  sessionToken: string;
  accounts: SafeGitHubAccount[];
  isAdmin?: boolean;
}

interface ZipPreview {
  fileName: string;
  base64: string;
  entries: Array<{ path: string; size: number }>;
  totalBytes: number;
  rootStripped: string | null;
  skippedCount: number;
}

interface PublishResult {
  repoUrl: string;
  fullName: string;
  branch: string;
  fileCount: number;
  totalBytes: number;
  skippedCount: number;
  rootStripped: string | null;
  commitSha: string;
  commitUrl: string;
}

export function ZipPublisher({ sessionToken, accounts, isAdmin }: ZipPublisherProps) {
  const [repoName, setRepoName] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [zipPreview, setZipPreview] = useState<ZipPreview | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);

  const [ossRepoName, setOssRepoName] = useState('OctoPilot');
  const [ossDescription, setOssDescription] = useState(
    'Multi-account GitHub Manager Telegram Bot & Web Console deployable on Cloudflare Workers and Node.js.'
  );
  const [ossPrivate, setOssPrivate] = useState(false);
  const [ossPublishing, setOssPublishing] = useState(false);
  const [ossError, setOssError] = useState<string | null>(null);
  const [ossResult, setOssResult] = useState<PublishResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeAccount = accounts.find((a) => a.isActive) ?? accounts[0];

  async function handleDownloadProjectZip() {
    setOssError(null);
    const res = await fetch('/api/project/export.zip', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setOssError(data.error || 'Failed to download source ZIP');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ossRepoName.trim() || 'OctoPilot'}-source.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handlePublishSelf(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAccount || !ossRepoName.trim()) return;
    setOssPublishing(true);
    setOssError(null);
    setOssResult(null);
    try {
      const res = await fetch('/api/project/publish-github', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          name: ossRepoName.trim(),
          description: ossDescription.trim(),
          isPrivate: ossPrivate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to publish OctoPilot repository');
      setOssResult(data.result);
    } catch (err) {
      setOssError(err instanceof Error ? err.message : 'Failed to publish project');
    } finally {
      setOssPublishing(false);
    }
  }

  function processZipFile(file: File) {
    setError(null);
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const buffer = reader.result as ArrayBuffer;
        const rawBytes = new Uint8Array(buffer);
        const extracted = unzipSync(rawBytes);

        const entries: Array<{ path: string; size: number }> = [];
        let skippedCount = 0;

        for (const [rawPath, bytes] of Object.entries(extracted)) {
          const norm = rawPath.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
          if (!norm || norm.endsWith('/')) continue;
          const parts = norm.split('/');
          if (
            parts.some((p) => p === '..' || p === '.' || p === '.git' || p === '__MACOSX') ||
            parts[parts.length - 1] === '.DS_Store'
          ) {
            skippedCount++;
            continue;
          }
          entries.push({ path: norm, size: bytes.byteLength });
        }

        let rootStripped: string | null = null;
        const firstParts = new Set(
          entries.map((e) => (e.path.includes('/') ? e.path.split('/')[0] : ''))
        );
        if (firstParts.size === 1) {
          const only = Array.from(firstParts)[0];
          if (only) {
            rootStripped = only;
            for (const entry of entries) {
              entry.path = entry.path.slice(only.length + 1);
            }
          }
        }

        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < rawBytes.length; i += chunk) {
          binary += String.fromCharCode(...rawBytes.subarray(i, i + chunk));
        }

        const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
        setZipPreview({
          fileName: file.name,
          base64: btoa(binary),
          entries,
          totalBytes,
          rootStripped,
          skippedCount,
        });

        if (!repoName.trim()) {
          setRepoName(file.name.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9._-]/g, '-'));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to parse ZIP archive.');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAccount || !repoName.trim()) return;
    setPublishing(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch('/api/repos/create-from-zip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          name: repoName.trim(),
          description: description.trim(),
          isPrivate,
          zipBase64: zipPreview?.base64,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Repository creation failed');
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      {isAdmin && (
        <form
          onSubmit={handlePublishSelf}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <GitBranchPlus className="w-4 h-4 text-slate-700" />
                Publish This Project to GitHub (Open Source)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Creates a new repository under{' '}
                {activeAccount ? <strong>@{activeAccount.login}</strong> : 'your active account'} and
                commits the full OctoPilot source tree including README.md, MIT LICENSE, CONTRIBUTING.md, .gitignore, and Cloudflare Worker files (excluding secrets and build artifacts).
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadProjectZip}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Source ZIP
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-4 space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Repository Name</label>
              <input
                type="text"
                required
                value={ossRepoName}
                onChange={(e) => setOssRepoName(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Visibility</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setOssPrivate(false)}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    !ossPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Public
                </button>
                <button
                  type="button"
                  onClick={() => setOssPrivate(true)}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    ossPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Private
                </button>
              </div>
            </div>

            <div className="md:col-span-5 space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Description</label>
              <input
                type="text"
                value={ossDescription}
                onChange={(e) => setOssDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>
          </div>

          {ossError && (
            <div className="px-3 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {ossError}
            </div>
          )}

          {ossResult && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>OctoPilot Published to GitHub</span>
              </div>
              <p className="text-xs text-emerald-800 font-mono">
                {ossResult.fullName} · branch {ossResult.branch} · {ossResult.fileCount} files · commit{' '}
                {ossResult.commitSha.slice(0, 7)}
              </p>
              <div className="flex items-center gap-3 pt-1">
                <a
                  href={ossResult.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline"
                >
                  Open Repository
                  <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={ossResult.commitUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline"
                >
                  View Commit
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={ossPublishing || !activeAccount || !ossRepoName.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
            >
              <GitBranchPlus className="w-3.5 h-3.5" />
              {ossPublishing
                ? 'Creating Repo & Pushing Files...'
                : `Create & Push ${ossRepoName.trim() || 'OctoPilot'} to GitHub`}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handlePublish}
        className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Create Repository & Extract ZIP
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Creates a new repository under{' '}
            {activeAccount ? <strong>@{activeAccount.login}</strong> : 'your active account'}, extracts
            your ZIP archive in memory, strips single root wrapper directories, and commits via GitHub Git Trees.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Repository Name</label>
            <input
              type="text"
              required
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              placeholder="my-cloudflare-project"
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Visibility</label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setIsPrivate(true)}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  isPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Private
              </button>
              <button
                type="button"
                onClick={() => setIsPrivate(false)}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  !isPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Public
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700">
            Description (optional)
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Uploaded via OctoPilot"
            className="w-full px-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
          />
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files?.[0];
            if (file) processZipFile(file);
          }}
          onClick={() => fileInputRef.current?.click()}
          className="border border-dashed border-slate-300 hover:border-sky-500 bg-slate-50/70 rounded-xl p-6 text-center cursor-pointer transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) processZipFile(f);
            }}
            className="hidden"
          />
          <UploadCloud className="w-7 h-7 text-slate-400 mx-auto mb-2" />
          {zipPreview ? (
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 font-mono">
                {zipPreview.fileName}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                {zipPreview.entries.length} files · {(zipPreview.totalBytes / 1024).toFixed(1)} KB
                extracted
                {zipPreview.rootStripped ? ` · stripped root "${zipPreview.rootStripped}/"` : ''}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-700">
                Drop a .zip archive here or click to browse
              </p>
              <p className="text-xs text-slate-500">
                Up to 350 files / 25 MB uncompressed (skipping .git and __MACOSX automatically)
              </p>
            </div>
          )}
        </div>

        {error && (
          <div className="px-3 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {error}
          </div>
        )}

        {result && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              <span>Repository Created & Committed</span>
            </div>
            <p className="text-xs text-emerald-800 font-mono">
              {result.fullName} · branch {result.branch} · {result.fileCount} files · commit{' '}
              {result.commitSha.slice(0, 7)}
            </p>
            <div className="flex items-center gap-3 pt-1">
              <a
                href={result.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline"
              >
                Open Repository
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={result.commitUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline"
              >
                View Commit
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-1">
          {zipPreview && (
            <button
              type="button"
              onClick={() => setZipPreview(null)}
              className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Clear ZIP
            </button>
          )}
          <button
            type="submit"
            disabled={publishing || !activeAccount || !repoName.trim()}
            className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
          >
            {publishing
              ? 'Creating & Committing...'
              : zipPreview
                ? 'Create Repo & Upload Extracted Files'
                : 'Create Empty Repository'}
          </button>
        </div>
      </form>

      {/* ZIP Inspection Sidebar */}
      <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <FileArchive className="w-4 h-4 text-slate-600" />
            Extracted Tree Preview
          </h3>
          {zipPreview && (
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {zipPreview.entries.length} files
            </span>
          )}
        </div>

        {!zipPreview ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            Select a <code className="font-mono">.zip</code> file to preview the exact repository
            file tree before committing to GitHub.
          </p>
        ) : (
          <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
            {zipPreview.entries.slice(0, 60).map((entry) => (
              <div
                key={entry.path}
                className="py-1.5 flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-mono text-slate-800 truncate">{entry.path}</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                  {entry.size < 1024
                    ? `${entry.size} B`
                    : `${(entry.size / 1024).toFixed(1)} KB`}
                </span>
              </div>
            ))}
            {zipPreview.entries.length > 60 && (
              <div className="py-2 text-xs text-slate-500 font-mono">
                + {zipPreview.entries.length - 60} more files...
              </div>
            )}
          </div>
        )}
      </aside>
      </div>
    </div>
  );
}
