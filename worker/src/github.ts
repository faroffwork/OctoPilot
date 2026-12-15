import { unzipSync } from 'fflate';
import type {
  GitHubBranch,
  GitHubCodespace,
  GitHubCodespaceMachine,
  GitHubCollaborator,
  GitHubContentItem,
  GitHubRepo,
  GitHubUserProfile,
  GitHubWorkflow,
  GitHubWorkflowRun,
  WorkflowInputSpec,
  ZipUploadResult,
} from './types';

const GH_API = 'https://api.github.com';
const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function assertSegment(value: string, label: string): string {
  if (!SAFE_SEGMENT.test(value) || value === '.' || value === '..') {
    throw new Error(`Invalid ${label}: "${value}"`);
  }
  return encodeURIComponent(value);
}

function splitFullName(fullName: string): { owner: string; repo: string } {
  const parts = fullName.split('/');
  if (parts.length !== 2) {
    throw new Error(`Invalid repository full name: "${fullName}"`);
  }
  return {
    owner: assertSegment(parts[0], 'owner'),
    repo: assertSegment(parts[1], 'repo'),
  };
}

async function ghFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {}
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(`${GH_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'OctoPilot-Telegram-Bot/1.0',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (res.status === 204) {
    return { data: undefined as T, headers: res.headers };
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { message: text };
    }
  }

  if (!res.ok) {
    const baseMsg = typeof json.message === 'string' ? json.message : res.statusText;
    const errorsArr = Array.isArray(json.errors) ? json.errors : [];
    const detail =
      errorsArr.length > 0 && typeof errorsArr[0] === 'object' && errorsArr[0] !== null
        ? (errorsArr[0] as { message?: string }).message
        : undefined;
    throw new Error(
      `GitHub API (${res.status}): ${baseMsg}${detail ? ` — ${detail}` : ''}`
    );
  }

  return { data: json as T, headers: res.headers };
}

export async function validateGitHubToken(token: string): Promise<{
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  scopes: string[];
  publicRepos: number;
  privateRepos: number;
}> {
  const { data, headers } = await ghFetch<{
    id: number;
    login: string;
    name: string | null;
    avatar_url: string;
    public_repos: number;
    total_private_repos?: number;
  }>(token, '/user');

  const rawScopes = headers.get('x-oauth-scopes') || '';
  const scopes = rawScopes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: data.id,
    login: data.login,
    name: data.name,
    avatarUrl: data.avatar_url,
    scopes: scopes.length > 0 ? scopes : ['fine-grained'],
    publicRepos: data.public_repos ?? 0,
    privateRepos: data.total_private_repos ?? 0,
  };
}

export async function getUserProfile(token: string): Promise<GitHubUserProfile> {
  const { data } = await ghFetch<GitHubUserProfile>(token, '/user');
  return data;
}

export async function updateUserProfile(
  token: string,
  updates: {
    name?: string;
    bio?: string;
    company?: string;
    location?: string;
    blog?: string;
  }
): Promise<GitHubUserProfile> {
  const { data } = await ghFetch<GitHubUserProfile>(token, '/user', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  return data;
}

export async function listRepositories(
  token: string,
  options: {
    page?: number;
    perPage?: number;
    visibility?: 'all' | 'public' | 'private';
    query?: string;
    login?: string;
  } = {}
): Promise<{ repos: GitHubRepo[]; hasNext: boolean; totalCount?: number }> {
  const page = options.page ?? 1;
  const perPage = options.perPage ?? 8;

  if (options.query && options.query.trim()) {
    const q = encodeURIComponent(`${options.query.trim()} user:${options.login || '@me'}`);
    const { data } = await ghFetch<{ total_count: number; items: GitHubRepo[] }>(
      token,
      `/search/repositories?q=${q}&sort=updated&per_page=${perPage}&page=${page}`
    );
    return {
      repos: data.items || [],
      hasNext: page * perPage < (data.total_count ?? 0),
      totalCount: data.total_count,
    };
  }

  const vis = options.visibility ?? 'all';
  const { data, headers } = await ghFetch<GitHubRepo[]>(
    token,
    `/user/repos?visibility=${vis}&affiliation=owner,collaborator,organization_member&sort=pushed&direction=desc&per_page=${perPage}&page=${page}`
  );
  const link = headers.get('link') || '';
  return {
    repos: Array.isArray(data) ? data : [],
    hasNext: link.includes('rel="next"'),
  };
}

export async function getRepository(
  token: string,
  fullName: string
): Promise<GitHubRepo> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<GitHubRepo>(token, `/repos/${owner}/${repo}`);
  return data;
}

export async function listWorkflows(
  token: string,
  fullName: string
): Promise<GitHubWorkflow[]> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<{ workflows: GitHubWorkflow[] }>(
    token,
    `/repos/${owner}/${repo}/actions/workflows?per_page=30`
  );
  return (data.workflows || []).filter((w) => w.state === 'active');
}

export async function listWorkflowRuns(
  token: string,
  fullName: string,
  limit = 5
): Promise<GitHubWorkflowRun[]> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<{ workflow_runs: GitHubWorkflowRun[] }>(
    token,
    `/repos/${owner}/${repo}/actions/runs?per_page=${limit}`
  );
  return data.workflow_runs || [];
}

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function encodeBase64Bytes(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Lightweight parser for GitHub Actions workflow_dispatch.inputs in YAML
 * avoiding external YAML dependencies in Cloudflare Workers.
 */
export function parseWorkflowDispatchInputs(yamlText: string): WorkflowInputSpec[] {
  const lines = yamlText.split(/\r?\n/);
  let inWorkflowDispatch = false;
  let wdIndent = -1;
  let inInputs = false;
  let inputsIndent = -1;
  let currentInput: WorkflowInputSpec | null = null;
  let currentKeyIndent = -1;
  const result: WorkflowInputSpec[] = [];

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.search(/\S/);
    const trimmed = rawLine.trim();

    if (!inWorkflowDispatch) {
      if (/^workflow_dispatch\s*:/.test(trimmed)) {
        inWorkflowDispatch = true;
        wdIndent = indent;
      }
      continue;
    }

    if (indent <= wdIndent) {
      break;
    }

    if (!inInputs) {
      if (/^inputs\s*:/.test(trimmed)) {
        inInputs = true;
        inputsIndent = indent;
      }
      continue;
    }

    if (indent <= inputsIndent) {
      break;
    }

    if (currentKeyIndent === -1 || indent === currentKeyIndent) {
      const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:/);
      if (match) {
        if (currentInput) result.push(currentInput);
        currentKeyIndent = indent;
        currentInput = { name: match[1] };
      }
      continue;
    }

    if (currentInput && indent > currentKeyIndent) {
      const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (kv) {
        const [, k, rawVal] = kv;
        const val = rawVal.replace(/^['"]|['"]$/g, '').trim();
        if (k === 'description') currentInput.description = val;
        if (k === 'required') currentInput.required = val === 'true';
        if (k === 'default') currentInput.default = val;
        if (k === 'type') currentInput.type = val;
      } else if (trimmed.startsWith('- ') && currentInput) {
        currentInput.options = currentInput.options || [];
        currentInput.options.push(trimmed.slice(2).replace(/^['"]|['"]$/g, '').trim());
      }
    }
  }

  if (currentInput) result.push(currentInput);
  return result;
}

export async function getWorkflowInputs(
  token: string,
  fullName: string,
  workflowPath: string,
  ref: string
): Promise<WorkflowInputSpec[]> {
  try {
    const { owner, repo } = splitFullName(fullName);
    const cleanPath = workflowPath.replace(/^\/+/, '');
    const { data } = await ghFetch<{ content?: string; encoding?: string }>(
      token,
      `/repos/${owner}/${repo}/contents/${cleanPath}?ref=${encodeURIComponent(ref)}`
    );
    if (!data.content || data.encoding !== 'base64') return [];
    const yamlText = decodeBase64Utf8(data.content);
    return parseWorkflowDispatchInputs(yamlText);
  } catch {
    return [];
  }
}

export async function dispatchWorkflow(
  token: string,
  fullName: string,
  workflowId: number,
  ref: string,
  inputs?: Record<string, string>
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  await ghFetch<void>(
    token,
    `/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`,
    {
      method: 'POST',
      body: JSON.stringify({
        ref,
        ...(inputs && Object.keys(inputs).length > 0 ? { inputs } : {}),
      }),
    }
  );
}

export async function listCodespaces(
  token: string,
  fullName?: string
): Promise<GitHubCodespace[]> {
  const path = fullName
    ? (() => {
        const { owner, repo } = splitFullName(fullName);
        return `/repos/${owner}/${repo}/codespaces`;
      })()
    : '/user/codespaces';
  const { data } = await ghFetch<{ codespaces: GitHubCodespace[] }>(token, path);
  return data.codespaces || [];
}

export async function listCodespaceMachines(
  token: string,
  fullName: string,
  ref?: string
): Promise<GitHubCodespaceMachine[]> {
  const { owner, repo } = splitFullName(fullName);
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const { data } = await ghFetch<{ machines: GitHubCodespaceMachine[] }>(
    token,
    `/repos/${owner}/${repo}/codespaces/machines${qs}`
  );
  return data.machines || [];
}

export async function createCodespace(
  token: string,
  fullName: string,
  options: { ref: string; machine?: string; displayName?: string }
): Promise<GitHubCodespace> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<GitHubCodespace>(
    token,
    `/repos/${owner}/${repo}/codespaces`,
    {
      method: 'POST',
      body: JSON.stringify({
        ref: options.ref,
        ...(options.machine ? { machine: options.machine } : {}),
        ...(options.displayName ? { display_name: options.displayName } : {}),
      }),
    }
  );
  return data;
}

export async function manageCodespace(
  token: string,
  codespaceName: string,
  action: 'start' | 'stop'
): Promise<GitHubCodespace> {
  const safeName = assertSegment(codespaceName, 'codespace');
  const { data } = await ghFetch<GitHubCodespace>(
    token,
    `/user/codespaces/${safeName}/${action}`,
    { method: 'POST' }
  );
  return data;
}

export async function createRepository(
  token: string,
  options: {
    name: string;
    description?: string;
    isPrivate: boolean;
    autoInit?: boolean;
    gitignoreTemplate?: string;
    licenseTemplate?: string;
  }
): Promise<GitHubRepo> {
  assertSegment(options.name, 'repository name');
  const { data } = await ghFetch<GitHubRepo>(token, '/user/repos', {
    method: 'POST',
    body: JSON.stringify({
      name: options.name,
      description: options.description || '',
      private: options.isPrivate,
      auto_init: options.autoInit ?? true,
      ...(options.gitignoreTemplate ? { gitignore_template: options.gitignoreTemplate } : {}),
      ...(options.licenseTemplate ? { license_template: options.licenseTemplate } : {}),
    }),
  });
  return data;
}

export async function updateRepository(
  token: string,
  fullName: string,
  updates: {
    name?: string;
    description?: string;
    homepage?: string;
    private?: boolean;
    archived?: boolean;
    default_branch?: string;
    has_issues?: boolean;
    has_wiki?: boolean;
    has_projects?: boolean;
  }
): Promise<GitHubRepo> {
  const { owner, repo } = splitFullName(fullName);
  if (updates.name !== undefined) {
    assertSegment(updates.name, 'new repository name');
  }
  const { data } = await ghFetch<GitHubRepo>(token, `/repos/${owner}/${repo}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  return data;
}

export async function replaceRepoTopics(
  token: string,
  fullName: string,
  names: string[]
): Promise<string[]> {
  const { owner, repo } = splitFullName(fullName);
  const cleaned = names
    .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-'))
    .filter(Boolean)
    .slice(0, 20);
  const { data } = await ghFetch<{ names: string[] }>(
    token,
    `/repos/${owner}/${repo}/topics`,
    {
      method: 'PUT',
      body: JSON.stringify({ names: cleaned }),
    }
  );
  return data.names || [];
}

export async function deleteRepository(token: string, fullName: string): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  await ghFetch<void>(token, `/repos/${owner}/${repo}`, {
    method: 'DELETE',
  });
}

export async function listBranches(
  token: string,
  fullName: string
): Promise<GitHubBranch[]> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<GitHubBranch[]>(
    token,
    `/repos/${owner}/${repo}/branches?per_page=50`
  );
  return Array.isArray(data) ? data : [];
}

export async function createBranch(
  token: string,
  fullName: string,
  newBranchName: string,
  fromBranch: string
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  const cleanBranch = newBranchName.trim().replace(/^refs\/heads\//, '');
  if (!cleanBranch || cleanBranch.includes('..') || /\s/.test(cleanBranch)) {
    throw new Error(`Invalid branch name: "${newBranchName}"`);
  }
  const { data: refData } = await ghFetch<{ object: { sha: string } }>(
    token,
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(fromBranch)}`
  );
  await ghFetch(token, `/repos/${owner}/${repo}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${cleanBranch}`,
      sha: refData.object.sha,
    }),
  });
}

export async function deleteBranch(
  token: string,
  fullName: string,
  branchName: string
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  await ghFetch<void>(
    token,
    `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branchName)}`,
    { method: 'DELETE' }
  );
}

function encodeContentPath(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return '';
  const segments = clean.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('\0')) {
      throw new Error(`Invalid file path segment: "${seg}"`);
    }
  }
  return segments.map(encodeURIComponent).join('/');
}

export async function getRepoContents(
  token: string,
  fullName: string,
  filePath = '',
  ref?: string
): Promise<{ kind: 'dir'; items: GitHubContentItem[] } | { kind: 'file'; file: GitHubContentItem }> {
  const { owner, repo } = splitFullName(fullName);
  const encoded = encodeContentPath(filePath);
  const pathPart = encoded ? `/${encoded}` : '';
  const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const { data } = await ghFetch<GitHubContentItem | GitHubContentItem[]>(
    token,
    `/repos/${owner}/${repo}/contents${pathPart}${qs}`
  );

  if (Array.isArray(data)) {
    const sorted = [...data].sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (a.type !== 'dir' && b.type === 'dir') return 1;
      return a.name.localeCompare(b.name);
    });
    return { kind: 'dir', items: sorted };
  }

  let decodedText: string | null = null;
  if (data.content && data.encoding === 'base64') {
    try {
      decodedText = decodeBase64Utf8(data.content);
    } catch {
      decodedText = null;
    }
  }

  return { kind: 'file', file: { ...data, decodedText } };
}

export async function upsertRepoFile(
  token: string,
  fullName: string,
  options: {
    path: string;
    content: string;
    message: string;
    branch: string;
    sha?: string;
  }
): Promise<{ commitSha: string; fileSha: string; htmlUrl: string }> {
  const { owner, repo } = splitFullName(fullName);
  const encoded = encodeContentPath(options.path);
  if (!encoded) throw new Error('File path cannot be empty.');
  const bytes = new TextEncoder().encode(options.content);
  const b64 = encodeBase64Bytes(bytes);

  const { data } = await ghFetch<{
    content: { sha: string; html_url: string };
    commit: { sha: string };
  }>(token, `/repos/${owner}/${repo}/contents/${encoded}`, {
    method: 'PUT',
    body: JSON.stringify({
      message: options.message,
      content: b64,
      branch: options.branch,
      ...(options.sha ? { sha: options.sha } : {}),
    }),
  });

  return {
    commitSha: data.commit.sha,
    fileSha: data.content.sha,
    htmlUrl: data.content.html_url,
  };
}

export async function deleteRepoFile(
  token: string,
  fullName: string,
  options: {
    path: string;
    message: string;
    branch: string;
    sha: string;
  }
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  const encoded = encodeContentPath(options.path);
  if (!encoded) throw new Error('File path cannot be empty.');
  await ghFetch<void>(token, `/repos/${owner}/${repo}/contents/${encoded}`, {
    method: 'DELETE',
    body: JSON.stringify({
      message: options.message,
      sha: options.sha,
      branch: options.branch,
    }),
  });
}

export async function listCollaborators(
  token: string,
  fullName: string
): Promise<GitHubCollaborator[]> {
  const { owner, repo } = splitFullName(fullName);
  const { data } = await ghFetch<GitHubCollaborator[]>(
    token,
    `/repos/${owner}/${repo}/collaborators?per_page=30`
  );
  return Array.isArray(data) ? data : [];
}

export async function addCollaborator(
  token: string,
  fullName: string,
  username: string,
  permission: 'pull' | 'push' | 'admin' | 'maintain' | 'triage' = 'push'
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  const safeUser = assertSegment(username.trim(), 'username');
  await ghFetch<void>(token, `/repos/${owner}/${repo}/collaborators/${safeUser}`, {
    method: 'PUT',
    body: JSON.stringify({ permission }),
  });
}

export async function removeCollaborator(
  token: string,
  fullName: string,
  username: string
): Promise<void> {
  const { owner, repo } = splitFullName(fullName);
  const safeUser = assertSegment(username.trim(), 'username');
  await ghFetch<void>(token, `/repos/${owner}/${repo}/collaborators/${safeUser}`, {
    method: 'DELETE',
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryDecodeUtf8Text(bytes: Uint8Array): string | null {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) return null; // Binary file marker
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

export async function createRepoAndUploadZip(
  token: string,
  options: {
    repoName: string;
    description?: string;
    isPrivate: boolean;
    zipBytes: Uint8Array;
    commitMessage?: string;
  }
): Promise<ZipUploadResult> {
  const rawEntries = unzipSync(options.zipBytes);
  const candidates: Array<{ path: string; bytes: Uint8Array }> = [];
  let skippedCount = 0;

  for (const [rawPath, bytes] of Object.entries(rawEntries)) {
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
    if (!normalized || normalized.endsWith('/')) {
      continue;
    }
    const parts = normalized.split('/');
    if (
      parts.some((p) => p === '..' || p === '.' || p === '.git' || p === '__MACOSX' || p.includes('\0')) ||
      parts[parts.length - 1] === '.DS_Store'
    ) {
      skippedCount++;
      continue;
    }
    candidates.push({ path: normalized, bytes });
  }

  if (candidates.length === 0) {
    throw new Error('The ZIP archive contains no valid files to upload.');
  }

  // Strip single common root wrapper directory (e.g. my-project-main/src/index.ts -> src/index.ts)
  let rootStripped: string | null = null;
  const firstParts = new Set(
    candidates.map((c) => (c.path.includes('/') ? c.path.split('/')[0] : ''))
  );
  if (firstParts.size === 1) {
    const onlyPrefix = Array.from(firstParts)[0];
    if (onlyPrefix) {
      rootStripped = onlyPrefix;
      for (const item of candidates) {
        item.path = item.path.slice(onlyPrefix.length + 1);
      }
    }
  }

  const MAX_FILES = 350;
  const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
  if (candidates.length > MAX_FILES) {
    throw new Error(
      `ZIP has ${candidates.length} files (limit ${MAX_FILES} per upload). Remove build/node_modules folders and try again.`
    );
  }

  let totalBytes = 0;
  for (const item of candidates) {
    totalBytes += item.bytes.byteLength;
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error('Extracted ZIP content exceeds 25 MB limit.');
  }

  // Step 1: Create repository with auto_init so the default branch exists immediately
  const createdRepo = await createRepository(token, {
    name: options.repoName,
    description: options.description,
    isPrivate: options.isPrivate,
    autoInit: true,
  });

  const { owner, repo } = splitFullName(createdRepo.full_name);
  const branch = createdRepo.default_branch || 'main';

  // Step 2: Fetch HEAD ref with short retry for GitHub eventual consistency
  let headSha = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { data: refData } = await ghFetch<{ object: { sha: string } }>(
        token,
        `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`
      );
      headSha = refData.object.sha;
      break;
    } catch (err) {
      if (attempt === 4) throw err;
      await sleep(450 * (attempt + 1));
    }
  }

  // Step 3: Build Git Tree entries (inline UTF-8 text saves subrequests; binary files use blobs)
  interface TreeEntry {
    path: string;
    mode: '100644';
    type: 'blob';
    content?: string;
    sha?: string;
  }

  const treeEntries: TreeEntry[] = [];
  const binaryQueue: Array<{ path: string; bytes: Uint8Array }> = [];

  for (const file of candidates) {
    const utf8 = tryDecodeUtf8Text(file.bytes);
    if (utf8 !== null) {
      treeEntries.push({
        path: file.path,
        mode: '100644',
        type: 'blob',
        content: utf8,
      });
    } else {
      binaryQueue.push(file);
    }
  }

  // Upload binary blobs in controlled batches of 5
  const BATCH_SIZE = 5;
  for (let i = 0; i < binaryQueue.length; i += BATCH_SIZE) {
    const batch = binaryQueue.slice(i, i + BATCH_SIZE);
    const createdBlobs = await Promise.all(
      batch.map(async (item) => {
        const { data: blob } = await ghFetch<{ sha: string }>(
          token,
          `/repos/${owner}/${repo}/git/blobs`,
          {
            method: 'POST',
            body: JSON.stringify({
              content: encodeBase64Bytes(item.bytes),
              encoding: 'base64',
            }),
          }
        );
        return { path: item.path, sha: blob.sha };
      })
    );
    for (const blob of createdBlobs) {
      treeEntries.push({
        path: blob.path,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      });
    }
  }

  // Step 4: Create Git Tree (omit base_tree so repo root cleanly reflects extracted ZIP)
  const { data: treeData } = await ghFetch<{ sha: string }>(
    token,
    `/repos/${owner}/${repo}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({ tree: treeEntries }),
    }
  );

  // Step 5: Create Git Commit on top of initial commit
  const { data: commitData } = await ghFetch<{ sha: string; html_url: string }>(
    token,
    `/repos/${owner}/${repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: options.commitMessage || `Initial upload from ZIP (${candidates.length} files)`,
        tree: treeData.sha,
        parents: [headSha],
      }),
    }
  );

  // Step 6: Advance branch ref
  await ghFetch(
    token,
    `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ sha: commitData.sha, force: false }),
    }
  );

  return {
    repoUrl: createdRepo.html_url,
    fullName: createdRepo.full_name,
    branch,
    fileCount: candidates.length,
    totalBytes,
    skippedCount,
    rootStripped,
    commitSha: commitData.sha,
    commitUrl: commitData.html_url || `${createdRepo.html_url}/commit/${commitData.sha}`,
  };
}
