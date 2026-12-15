import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

// Prefer IPv4 and allow generous Happy Eyeballs timeout on cloud hosts (e.g. Render)
// to prevent Node 20+/24 AggregateError [ETIMEDOUT] when IPv6 egress is blackholed.
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}
import { zipSync } from 'fflate';
import { createServer as createViteServer } from 'vite';
import {
  restoreAccountsFromBackupContent,
  restoreAccountsFromTokenLines,
  uploadAccountsBackupToTelegram,
} from './worker/src/backup';
import { handleTelegramUpdate } from './worker/src/bot';
import { timingSafeEqualStr } from './worker/src/crypto';
import {
  addCollaborator,
  createBranch,
  createCodespace,
  createRepoAndUploadZip,
  createRepository,
  deleteBranch,
  deleteRepoFile,
  deleteRepository,
  dispatchWorkflow,
  getRepoContents,
  getRepository,
  getUserProfile,
  getWorkflowInputs,
  listBranches,
  listCodespaceMachines,
  listCodespaces,
  listCollaborators,
  listRepositories,
  listWorkflowRuns,
  listWorkflows,
  manageCodespace,
  removeCollaborator,
  replaceRepoTopics,
  updateRepository,
  updateUserProfile,
  upsertRepoFile,
  validateGitHubToken,
} from './worker/src/github';
import {
  allowTelegramUser,
  checkUserAccess,
  consumeWebAccessToken,
  dismissAccessRequest,
  getActiveDecryptedAccount,
  isAutoBackupEnabled,
  listStoredAccounts,
  removeAllowedTelegramUser,
  removeGitHubAccount,
  revokeWebAccessToken,
  setActiveAccount,
  setAutoBackupEnabled,
  setBotAccessMode,
  upsertGitHubAccount,
} from './worker/src/storage';
import { HttpTelegramClient } from './worker/src/telegram';
import type {
  KVStore,
  TelegramUpdate,
  WorkerEnv,
} from './worker/src/types';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.trim().length >= 16
    ? process.env.ENCRYPTION_KEY.trim()
    : crypto.randomBytes(32).toString('hex');

// In-memory KVStore compatible with Cloudflare Workers KVNamespace
class MemoryKVStore implements KVStore {
  private store = new Map<string, { value: string; expiresAt?: number }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const expiresAt = options?.expirationTtl
      ? Date.now() + options.expirationTtl * 1000
      : undefined;
    this.store.set(key, { value, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

const sharedKv = new MemoryKVStore();

// Session store: bearer token -> authenticated Telegram user session
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

interface SessionRecord {
  token: string;
  userId: number;
  username?: string;
  firstName: string;
  createdAt: number;
  expiresAt: number;
}

const sessions = new Map<string, SessionRecord>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();

function getClientKey(req: Request): string {
  return String(req.ip || req.socket.remoteAddress || 'unknown');
}

function isLoginRateLimited(clientKey: string): boolean {
  const entry = loginFailures.get(clientKey);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    loginFailures.delete(clientKey);
    return false;
  }
  return entry.count >= 10;
}

function recordLoginFailure(clientKey: string): void {
  const now = Date.now();
  const entry = loginFailures.get(clientKey);
  if (!entry || now > entry.resetAt) {
    loginFailures.set(clientKey, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function createAuthenticatedSession(params: {
  userId: number;
  username?: string;
  firstName: string;
}): SessionRecord {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const record: SessionRecord = {
    token,
    userId: params.userId,
    username: params.username,
    firstName: params.firstName,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(token, record);
  return record;
}

function getValidSession(req: Request): SessionRecord | null {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return session;
}

interface AuthedRequest extends Request {
  session?: SessionRecord;
  isAdmin?: boolean;
}

function getEffectiveAccessEnv(): Pick<WorkerEnv, 'ADMIN_TELEGRAM_USER_IDS' | 'ALLOWED_TELEGRAM_USER_IDS'> {
  const pollerAllowed = longPoller?.getAllowedUserIds() || '';
  return {
    ADMIN_TELEGRAM_USER_IDS: process.env.ADMIN_TELEGRAM_USER_IDS || '',
    ALLOWED_TELEGRAM_USER_IDS: pollerAllowed || process.env.ALLOWED_TELEGRAM_USER_IDS || '',
  };
}

function revokeUserSessions(targetUserId: number): void {
  for (const [token, rec] of sessions.entries()) {
    if (rec.userId === targetUserId) {
      sessions.delete(token);
    }
  }
}

async function requireSession(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const session = getValidSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Generate a temporary access token in the Telegram bot.' });
    return;
  }
  const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), session.userId, false);
  if (!access.isAllowed) {
    sessions.delete(session.token);
    res.status(403).json({ error: 'Your Telegram access has been revoked by an admin.' });
    return;
  }
  req.session = session;
  req.isAdmin = access.isAdmin;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.isAdmin) {
    res.status(403).json({ error: 'Admin permission required.' });
    return;
  }
  next();
}

function isSafeHttpsWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const WORKER_FILES = [
  'package.json',
  'tsconfig.json',
  'wrangler.toml',
  'README.md',
  'src/types.ts',
  'src/crypto.ts',
  'src/storage.ts',
  'src/telegram.ts',
  'src/github.ts',
  'src/backup.ts',
  'src/bot.ts',
  'src/index.ts',
];

function readWorkerBundle(): Array<{ path: string; content: string }> {
  const workerRoot = path.resolve(process.cwd(), 'worker');
  return WORKER_FILES.map((relPath) => {
    const fullPath = path.resolve(workerRoot, relPath);
    if (!fullPath.startsWith(workerRoot + path.sep)) {
      throw new Error('Invalid worker path');
    }
    return {
      path: relPath,
      content: fs.readFileSync(fullPath, 'utf-8'),
    };
  });
}

const EXCLUDED_PROJECT_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.wrangler',
  '.aistudio',
]);

function buildCleanProjectZipBytes(): { zipBytes: Uint8Array; fileCount: number } {
  const projectRoot = path.resolve(process.cwd());
  const entries: Record<string, Uint8Array> = {};
  let fileCount = 0;

  function walk(dir: string, relBase: string) {
    const dirEntries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of dirEntries) {
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      const fullPath = path.resolve(dir, name);
      if (!fullPath.startsWith(projectRoot + path.sep)) continue;

      const relPath = relBase ? `${relBase}/${name}` : name;
      if (entry.isDirectory()) {
        if (EXCLUDED_PROJECT_DIRS.has(name)) continue;
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        if (
          name === '.DS_Store' ||
          name.endsWith('.log') ||
          name.endsWith('.octobak.json') ||
          (name.startsWith('.env') && name !== '.env.example')
        ) {
          continue;
        }
        entries[`OctoPilot/${relPath}`] = new Uint8Array(fs.readFileSync(fullPath));
        fileCount += 1;
      }
    }
  }

  walk(projectRoot, '');
  return {
    zipBytes: zipSync(entries, { level: 6 }),
    fileCount,
  };
}

function maskEventSummary(update: TelegramUpdate): { kind: string; userId?: number; summary: string } {
  if (update.callback_query) {
    return {
      kind: 'callback',
      userId: update.callback_query.from.id,
      summary: `Button: ${update.callback_query.data || 'unknown'}`,
    };
  }
  const msg = update.message;
  if (msg?.document) {
    return {
      kind: 'document',
      userId: msg.from?.id,
      summary: `Document: ${msg.document.file_name || 'archive.zip'}`,
    };
  }
  const text = (msg?.text || '').trim();
  const isSecretLike = /(ghp_|github_pat_|gho_|ghu_|ghs_|octopilot-backup-v1)/.test(text);
  return {
    kind: 'message',
    userId: msg?.from?.id,
    summary: isSecretLike
      ? '[Masked token input]'
      : text.startsWith('/')
        ? `Command: ${text.split(/\s+/)[0]}`
        : text
          ? `Text (${text.length} chars)`
          : 'Update',
  };
}

interface PollingEventLog {
  updateId: number;
  kind: string;
  userId?: number;
  summary: string;
  timestamp: string;
}

class TelegramLongPoller {
  private running = false;
  private abortController: AbortController | null = null;
  private botToken = '';
  private allowedUserIds = '';
  private botUsername: string | null = null;
  private botId: number | null = null;
  private updatesProcessed = 0;
  private lastUpdateAt: string | null = null;
  private lastError: string | null = null;
  private startedAt: string | null = null;
  private offset = 0;
  private recentEvents: PollingEventLog[] = [];

  getAllowedUserIds(): string {
    return this.allowedUserIds;
  }

  getBotToken(): string {
    return this.running ? this.botToken : '';
  }

  getStatus() {
    return {
      running: this.running,
      configuredViaEnv: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      botUsername: this.botUsername,
      botId: this.botId,
      allowedUserIds: this.allowedUserIds || null,
      updatesProcessed: this.updatesProcessed,
      lastUpdateAt: this.lastUpdateAt,
      lastError: this.lastError,
      startedAt: this.startedAt,
      recentEvents: this.recentEvents,
    };
  }

  async start(botToken: string, allowedUserIds = ''): Promise<ReturnType<TelegramLongPoller['getStatus']>> {
    const cleanToken = botToken.trim();
    if (!cleanToken) {
      throw new Error('TELEGRAM_BOT_TOKEN is required to start long polling.');
    }

    this.stop();

    const tg = new HttpTelegramClient(cleanToken);
    const me = await tg.getMe();
    await tg.deleteWebhook(false);
    await tg.setMyCommands();

    this.botToken = cleanToken;
    this.allowedUserIds = allowedUserIds.trim();
    this.botUsername = me.username || me.first_name || 'bot';
    this.botId = me.id;
    this.running = true;
    this.lastError = null;
    this.startedAt = new Date().toISOString();
    this.abortController = new AbortController();

    void this.pollLoop(tg, this.abortController);
    return this.getStatus();
  }

  stop(): ReturnType<TelegramLongPoller['getStatus']> {
    this.running = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.botToken = '';
    return this.getStatus();
  }

  private async pollLoop(tg: HttpTelegramClient, controller: AbortController): Promise<void> {
    while (this.running && !controller.signal.aborted) {
      try {
        const updates = await tg.getUpdates(this.offset, 25, controller.signal);
        this.lastError = null;

        const env: WorkerEnv = {
          BOT_KV: sharedKv,
          TELEGRAM_BOT_TOKEN: this.botToken,
          ENCRYPTION_KEY,
          ALLOWED_TELEGRAM_USER_IDS: this.allowedUserIds,
          ADMIN_TELEGRAM_USER_IDS: process.env.ADMIN_TELEGRAM_USER_IDS || '',
        };

        for (const update of updates) {
          this.offset = Math.max(this.offset, update.update_id + 1);
          this.updatesProcessed += 1;
          this.lastUpdateAt = new Date().toISOString();

          const meta = maskEventSummary(update);
          this.recentEvents = [
            {
              updateId: update.update_id,
              ...meta,
              timestamp: this.lastUpdateAt,
            },
            ...this.recentEvents,
          ].slice(0, 25);

          try {
            await handleTelegramUpdate(env, tg, update);
          } catch (err) {
            this.lastError = err instanceof Error ? err.message : 'Update handler failed';
          }
        }
      } catch (err) {
        if (controller.signal.aborted || !this.running) {
          break;
        }
        this.lastError = err instanceof Error ? err.message : 'Polling connection error';
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
}

const longPoller = new TelegramLongPoller();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Auth status, bot bootstrap (first-run only), and temporary bot-token login
  app.get('/api/auth/status', async (req, res) => {
    const session = getValidSession(req);
    const poller = longPoller.getStatus();
    let authedUser: {
      id: number;
      username: string | null;
      firstName: string;
      isAdmin: boolean;
      expiresAt: number;
    } | null = null;

    if (session) {
      const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), session.userId, false);
      if (access.isAllowed) {
        authedUser = {
          id: session.userId,
          username: session.username || null,
          firstName: session.firstName,
          isAdmin: access.isAdmin,
          expiresAt: session.expiresAt,
        };
      } else {
        sessions.delete(session.token);
      }
    }

    res.json({
      authenticated: Boolean(authedUser),
      user: authedUser,
      botRunning: poller.running,
      botUsername: poller.botUsername,
      configuredViaEnv: poller.configuredViaEnv,
    });
  });

  app.post('/api/auth/bootstrap-bot', async (req, res) => {
    const current = longPoller.getStatus();
    if (current.running) {
      res.status(409).json({
        error: 'Telegram bot polling is already running. Generate a temporary token in the bot with /webtoken.',
      });
      return;
    }

    const { botToken, allowedUserIds } = req.body as {
      botToken?: string;
      allowedUserIds?: string;
    };
    const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const tokenToUse = envToken || (typeof botToken === 'string' ? botToken.trim() : '');
    const allowedToUse =
      typeof allowedUserIds === 'string' && allowedUserIds.trim()
        ? allowedUserIds.trim()
        : process.env.ALLOWED_TELEGRAM_USER_IDS || '';

    if (!tokenToUse) {
      res.status(400).json({ error: 'Provide a Telegram Bot Token from @BotFather.' });
      return;
    }

    try {
      const status = await longPoller.start(tokenToUse, allowedToUse);
      res.json({
        botRunning: status.running,
        botUsername: status.botUsername,
        configuredViaEnv: status.configuredViaEnv,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to connect Telegram bot',
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const clientKey = getClientKey(req);
    if (isLoginRateLimited(clientKey)) {
      res.status(429).json({ error: 'Too many failed attempts. Wait 5 minutes and generate a new token.' });
      return;
    }

    const { token } = req.body as { token?: string };
    if (!token || typeof token !== 'string' || !token.trim()) {
      res.status(400).json({ error: 'Temporary access token is required.' });
      return;
    }

    const record = await consumeWebAccessToken(sharedKv, token.trim());
    if (!record) {
      recordLoginFailure(clientKey);
      res.status(401).json({
        error: 'Invalid, expired, or already used access token. Run /webtoken in the Telegram bot to generate a new one.',
      });
      return;
    }

    const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), record.userId, true);
    if (!access.isAllowed) {
      recordLoginFailure(clientKey);
      res.status(403).json({
        error: `Telegram user ID ${record.userId} is not authorized. Ask an admin to allow your ID.`,
      });
      return;
    }

    loginFailures.delete(clientKey);
    const session = createAuthenticatedSession({
      userId: record.userId,
      username: record.username,
      firstName: record.firstName,
    });

    res.json({
      sessionToken: session.token,
      user: {
        id: session.userId,
        username: session.username || null,
        firstName: session.firstName,
        isAdmin: access.isAdmin,
        expiresAt: session.expiresAt,
      },
    });
  });

  app.post('/api/auth/logout', requireSession, (req: AuthedRequest, res) => {
    if (req.session) {
      sessions.delete(req.session.token);
    }
    res.json({ ok: true });
  });

  // Admin: Telegram User Access Management
  app.get('/api/admin/access', requireSession, requireAdmin, async (req: AuthedRequest, res) => {
    const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), req.session!.userId, false);
    res.json({
      allowMode: access.config.allowMode,
      adminIds: access.config.adminIds,
      envAdminIds: access.envAdminIds,
      envAllowedIds: access.envAllowedIds,
      allowedUsers: access.config.allowedUsers,
      pendingRequests: access.config.pendingRequests,
    });
  });

  app.post('/api/admin/access/users', requireSession, requireAdmin, async (req: AuthedRequest, res) => {
    const { userId, label, username } = req.body as {
      userId?: number | string;
      label?: string;
      username?: string;
    };
    const rawId = String(userId ?? '').trim();
    if (!/^\d{3,20}$/.test(rawId)) {
      res.status(400).json({ error: 'Provide a valid numeric Telegram User ID (3–20 digits).' });
      return;
    }
    const targetId = Number(rawId);
    const updated = await allowTelegramUser(sharedKv, {
      userId: targetId,
      label: typeof label === 'string' ? label.trim().slice(0, 60) : undefined,
      username: typeof username === 'string' ? username.trim().replace(/^@/, '').slice(0, 60) : undefined,
      addedBy: req.session!.userId,
    });
    const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), req.session!.userId, false);
    res.json({
      allowMode: updated.allowMode,
      adminIds: updated.adminIds,
      envAdminIds: access.envAdminIds,
      envAllowedIds: access.envAllowedIds,
      allowedUsers: updated.allowedUsers,
      pendingRequests: updated.pendingRequests,
    });
  });

  app.delete('/api/admin/access/users/:userId', requireSession, requireAdmin, async (req: AuthedRequest, res) => {
    const rawId = String(req.params.userId || '').trim();
    if (!/^\d{3,20}$/.test(rawId)) {
      res.status(400).json({ error: 'Invalid Telegram User ID.' });
      return;
    }
    const targetId = Number(rawId);
    const updated = await removeAllowedTelegramUser(sharedKv, targetId);
    await revokeWebAccessToken(sharedKv, targetId);
    revokeUserSessions(targetId);

    const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), req.session!.userId, false);
    res.json({
      allowMode: updated.allowMode,
      adminIds: updated.adminIds,
      envAdminIds: access.envAdminIds,
      envAllowedIds: access.envAllowedIds,
      allowedUsers: updated.allowedUsers,
      pendingRequests: updated.pendingRequests,
    });
  });

  app.post(
    '/api/admin/access/requests/:userId/dismiss',
    requireSession,
    requireAdmin,
    async (req: AuthedRequest, res) => {
      const rawId = String(req.params.userId || '').trim();
      if (!/^\d{3,20}$/.test(rawId)) {
        res.status(400).json({ error: 'Invalid Telegram User ID.' });
        return;
      }
      const updated = await dismissAccessRequest(sharedKv, Number(rawId));
      const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), req.session!.userId, false);
      res.json({
        allowMode: updated.allowMode,
        adminIds: updated.adminIds,
        envAdminIds: access.envAdminIds,
        envAllowedIds: access.envAllowedIds,
        allowedUsers: updated.allowedUsers,
        pendingRequests: updated.pendingRequests,
      });
    }
  );

  app.put('/api/admin/access/mode', requireSession, requireAdmin, async (req: AuthedRequest, res) => {
    const { allowMode } = req.body as { allowMode?: string };
    const mode = allowMode === 'open' ? 'open' : 'allowlist';
    const updated = await setBotAccessMode(sharedKv, mode);
    const access = await checkUserAccess(sharedKv, getEffectiveAccessEnv(), req.session!.userId, false);
    res.json({
      allowMode: updated.allowMode,
      adminIds: updated.adminIds,
      envAdminIds: access.envAdminIds,
      envAllowedIds: access.envAllowedIds,
      allowedUsers: updated.allowedUsers,
      pendingRequests: updated.pendingRequests,
    });
  });

  // Live Telegram Webhook (if user configures TELEGRAM_BOT_TOKEN in AI Studio Secrets)
  app.post('/api/telegram/webhook', async (req, res) => {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!botToken) {
      res.status(503).json({ error: 'TELEGRAM_BOT_TOKEN is not configured.' });
      return;
    }
    if (secret) {
      const headerSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      if (!timingSafeEqualStr(headerSecret, secret)) {
        res.status(403).json({ error: 'Invalid webhook secret.' });
        return;
      }
    }
    const env: WorkerEnv = {
      BOT_KV: sharedKv,
      TELEGRAM_BOT_TOKEN: botToken,
      TELEGRAM_WEBHOOK_SECRET: secret,
      ENCRYPTION_KEY,
      ALLOWED_TELEGRAM_USER_IDS: process.env.ALLOWED_TELEGRAM_USER_IDS || '',
      ADMIN_TELEGRAM_USER_IDS: process.env.ADMIN_TELEGRAM_USER_IDS || '',
    };
    const tg = new HttpTelegramClient(botToken);
    try {
      await handleTelegramUpdate(env, tg, req.body as TelegramUpdate);
    } catch (err) {
      console.error('Webhook error:', err);
    }
    res.json({ ok: true });
  });

  function getActiveBotToken(): string {
    return longPoller.getBotToken() || process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  }

  // Accounts API
  app.get('/api/accounts', requireSession, async (req: AuthedRequest, res) => {
    const accounts = await listStoredAccounts(sharedKv, req.session!.userId);
    res.json({
      accounts: accounts.map(({ encryptedToken: _omit, ...safe }) => safe),
    });
  });

  app.post('/api/accounts', requireSession, async (req: AuthedRequest, res) => {
    const { token } = req.body as { token?: string };
    if (!token || typeof token !== 'string' || !token.trim()) {
      res.status(400).json({ error: 'GitHub token is required.' });
      return;
    }
    try {
      const info = await validateGitHubToken(token.trim());
      const accounts = await upsertGitHubAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId, {
        id: info.id,
        login: info.login,
        name: info.name,
        avatarUrl: info.avatarUrl,
        scopes: info.scopes,
        token: token.trim(),
      });

      let backupUploaded = false;
      let backupError: string | null = null;
      const botToken = getActiveBotToken();
      if (botToken && (await isAutoBackupEnabled(sharedKv, req.session!.userId))) {
        try {
          const tg = new HttpTelegramClient(botToken);
          const bak = await uploadAccountsBackupToTelegram(
            {
              BOT_KV: sharedKv,
              ENCRYPTION_KEY,
              TELEGRAM_BOT_TOKEN: botToken,
            },
            tg,
            req.session!.userId
          );
          backupUploaded = bak.uploaded;
        } catch (err) {
          backupError = err instanceof Error ? err.message : 'Backup upload failed';
        }
      }

      res.json({
        account: info,
        accounts: accounts.map(({ encryptedToken: _omit, ...safe }) => safe),
        backupUploaded,
        backupError,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to validate GitHub token',
      });
    }
  });

  app.get('/api/accounts/backup/status', requireSession, async (req: AuthedRequest, res) => {
    const autoBackupEnabled = await isAutoBackupEnabled(sharedKv, req.session!.userId);
    res.json({
      autoBackupEnabled,
      botConnected: Boolean(getActiveBotToken()),
    });
  });

  app.put('/api/accounts/backup/settings', requireSession, async (req: AuthedRequest, res) => {
    const { autoBackupEnabled } = req.body as { autoBackupEnabled?: boolean };
    const next = await setAutoBackupEnabled(sharedKv, req.session!.userId, Boolean(autoBackupEnabled));
    res.json({ autoBackupEnabled: next });
  });

  app.post('/api/accounts/backup', requireSession, async (req: AuthedRequest, res) => {
    const botToken = getActiveBotToken();
    if (!botToken) {
      res.status(400).json({ error: 'Telegram bot is not running. Start Long Polling first.' });
      return;
    }
    try {
      const tg = new HttpTelegramClient(botToken);
      const result = await uploadAccountsBackupToTelegram(
        {
          BOT_KV: sharedKv,
          ENCRYPTION_KEY,
          TELEGRAM_BOT_TOKEN: botToken,
        },
        tg,
        req.session!.userId
      );
      if (!result.uploaded) {
        res.status(400).json({ error: 'No GitHub accounts connected to back up.' });
        return;
      }
      res.json({
        ok: true,
        count: result.count,
        fileName: result.fileName,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to upload backup to Telegram',
      });
    }
  });

  app.post('/api/accounts/restore', requireSession, async (req: AuthedRequest, res) => {
    const { backupContent, tokenLines } = req.body as {
      backupContent?: string;
      tokenLines?: string;
    };

    try {
      let summary;
      if (typeof backupContent === 'string' && backupContent.trim()) {
        if (backupContent.length > 2 * 1024 * 1024) {
          res.status(400).json({ error: 'Backup file exceeds 2 MB limit.' });
          return;
        }
        const botToken = getActiveBotToken();
        if (!botToken) {
          res.status(400).json({ error: 'Telegram bot token is required to decrypt backup.' });
          return;
        }
        summary = await restoreAccountsFromBackupContent(
          sharedKv,
          ENCRYPTION_KEY,
          botToken,
          req.session!.userId,
          backupContent
        );
      } else if (typeof tokenLines === 'string' && tokenLines.trim()) {
        summary = await restoreAccountsFromTokenLines(
          sharedKv,
          ENCRYPTION_KEY,
          req.session!.userId,
          tokenLines
        );
      } else {
        res.status(400).json({ error: 'Provide a backup file or GitHub tokens to restore.' });
        return;
      }

      const accounts = await listStoredAccounts(sharedKv, req.session!.userId);
      res.json({
        ...summary,
        accounts: accounts.map(({ encryptedToken: _omit, ...safe }) => safe),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to restore accounts',
      });
    }
  });

  app.post('/api/accounts/switch', requireSession, async (req: AuthedRequest, res) => {
    const { login } = req.body as { login?: string };
    if (!login) {
      res.status(400).json({ error: 'Account login is required.' });
      return;
    }
    const switched = await setActiveAccount(sharedKv, req.session!.userId, login);
    if (!switched) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const accounts = await listStoredAccounts(sharedKv, req.session!.userId);
    res.json({
      accounts: accounts.map(({ encryptedToken: _omit, ...safe }) => safe),
    });
  });

  app.delete('/api/accounts/:login', requireSession, async (req: AuthedRequest, res) => {
    const login = String(req.params.login || '');
    const accounts = await removeGitHubAccount(sharedKv, req.session!.userId, login);
    res.json({
      accounts: accounts.map(({ encryptedToken: _omit, ...safe }) => safe),
    });
  });

  // Repositories, Workflows, Codespaces API (proxied with active encrypted account)
  app.get('/api/repos', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const visibility =
      req.query.visibility === 'private' || req.query.visibility === 'public'
        ? req.query.visibility
        : 'all';
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;

    try {
      const result = await listRepositories(active.token, {
        page,
        perPage: 15,
        visibility,
        query,
        login: active.login,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'GitHub repository fetch failed',
      });
    }
  });

  app.get('/api/repos/:owner/:repo/details', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    try {
      const repo = await getRepository(active.token, fullName);
      const [workflows, runs, codespaces, machines] = await Promise.all([
        listWorkflows(active.token, fullName).catch(() => []),
        listWorkflowRuns(active.token, fullName, 6).catch(() => []),
        listCodespaces(active.token, fullName).catch(() => []),
        listCodespaceMachines(active.token, fullName, repo.default_branch).catch(() => []),
      ]);
      res.json({ repo, workflows, runs, codespaces, machines });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load repository details',
      });
    }
  });

  app.get(
    '/api/repos/:owner/:repo/workflow-inputs',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      const wfPath = String(req.query.path || '');
      const ref = String(req.query.ref || 'main');
      const inputs = await getWorkflowInputs(active.token, fullName, wfPath, ref);
      res.json({ inputs });
    }
  );

  app.post(
    '/api/repos/:owner/:repo/workflows/:workflowId/dispatch',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      const workflowId = Number(req.params.workflowId);
      const { ref, inputs } = req.body as { ref: string; inputs?: Record<string, string> };
      try {
        await dispatchWorkflow(active.token, fullName, workflowId, ref, inputs);
        res.json({ ok: true });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Workflow dispatch failed',
        });
      }
    }
  );

  // Active Account Profile
  app.get('/api/account/profile', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    try {
      const profile = await getUserProfile(active.token);
      res.json({ profile });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load profile',
      });
    }
  });

  app.patch('/api/account/profile', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const { name, bio, company, location, blog } = req.body as {
      name?: string;
      bio?: string;
      company?: string;
      location?: string;
      blog?: string;
    };
    try {
      const profile = await updateUserProfile(active.token, {
        ...(name !== undefined ? { name } : {}),
        ...(bio !== undefined ? { bio } : {}),
        ...(company !== undefined ? { company } : {}),
        ...(location !== undefined ? { location } : {}),
        ...(blog !== undefined ? { blog } : {}),
      });
      res.json({ profile });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to update profile',
      });
    }
  });

  // Create Repository directly
  app.post('/api/repos', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const { name, description, isPrivate, autoInit, gitignoreTemplate, licenseTemplate } =
      req.body as {
        name: string;
        description?: string;
        isPrivate?: boolean;
        autoInit?: boolean;
        gitignoreTemplate?: string;
        licenseTemplate?: string;
      };
    try {
      const repo = await createRepository(active.token, {
        name: (name || '').trim(),
        description,
        isPrivate: isPrivate ?? true,
        autoInit: autoInit ?? true,
        gitignoreTemplate: gitignoreTemplate || undefined,
        licenseTemplate: licenseTemplate || undefined,
      });
      res.json({ repo });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create repository',
      });
    }
  });

  // Update Repository settings
  app.patch('/api/repos/:owner/:repo', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    try {
      const repo = await updateRepository(active.token, fullName, req.body);
      res.json({ repo });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to update repository',
      });
    }
  });

  // Replace Repository topics
  app.put('/api/repos/:owner/:repo/topics', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    const { names } = req.body as { names: string[] };
    try {
      const topics = await replaceRepoTopics(active.token, fullName, Array.isArray(names) ? names : []);
      res.json({ topics });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to update topics',
      });
    }
  });

  // Delete Repository
  app.delete('/api/repos/:owner/:repo', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    try {
      await deleteRepository(active.token, fullName);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to delete repository',
      });
    }
  });

  // Branches CRUD
  app.get('/api/repos/:owner/:repo/branches', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    try {
      const branches = await listBranches(active.token, fullName);
      res.json({ branches });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list branches',
      });
    }
  });

  app.post('/api/repos/:owner/:repo/branches', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    const { name, fromBranch } = req.body as { name: string; fromBranch: string };
    try {
      await createBranch(active.token, fullName, name, fromBranch);
      const branches = await listBranches(active.token, fullName);
      res.json({ branches });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create branch',
      });
    }
  });

  app.delete(
    '/api/repos/:owner/:repo/branches/:branch',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      try {
        await deleteBranch(active.token, fullName, String(req.params.branch));
        const branches = await listBranches(active.token, fullName);
        res.json({ branches });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to delete branch',
        });
      }
    }
  );

  // Files Browser / Editor / Creator / Deleter
  app.get('/api/repos/:owner/:repo/contents', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    const ref = typeof req.query.ref === 'string' ? req.query.ref : undefined;
    try {
      const contents = await getRepoContents(active.token, fullName, filePath, ref);
      res.json(contents);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch repository contents',
      });
    }
  });

  app.put('/api/repos/:owner/:repo/contents', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    const { path: filePath, content, message, branch, sha } = req.body as {
      path: string;
      content: string;
      message?: string;
      branch: string;
      sha?: string;
    };
    try {
      const result = await upsertRepoFile(active.token, fullName, {
        path: filePath,
        content: content ?? '',
        message: message?.trim() || (sha ? `Update ${filePath}` : `Create ${filePath}`),
        branch,
        sha,
      });
      res.json({ result });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to commit file',
      });
    }
  });

  app.delete('/api/repos/:owner/:repo/contents', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
    const { path: filePath, message, branch, sha } = req.body as {
      path: string;
      message?: string;
      branch: string;
      sha: string;
    };
    try {
      await deleteRepoFile(active.token, fullName, {
        path: filePath,
        message: message?.trim() || `Delete ${filePath}`,
        branch,
        sha,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to delete file',
      });
    }
  });

  // Collaborators
  app.get(
    '/api/repos/:owner/:repo/collaborators',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      try {
        const collaborators = await listCollaborators(active.token, fullName);
        res.json({ collaborators });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to list collaborators',
        });
      }
    }
  );

  app.put(
    '/api/repos/:owner/:repo/collaborators',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      const { username, permission } = req.body as {
        username: string;
        permission?: 'pull' | 'push' | 'admin' | 'maintain' | 'triage';
      };
      try {
        await addCollaborator(active.token, fullName, username, permission || 'push');
        const collaborators = await listCollaborators(active.token, fullName);
        res.json({ collaborators });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to invite collaborator',
        });
      }
    }
  );

  app.delete(
    '/api/repos/:owner/:repo/collaborators/:username',
    requireSession,
    async (req: AuthedRequest, res) => {
      const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
      if (!active) {
        res.status(400).json({ error: 'No active GitHub account connected.' });
        return;
      }
      const fullName = `${String(req.params.owner)}/${String(req.params.repo)}`;
      try {
        await removeCollaborator(active.token, fullName, String(req.params.username));
        const collaborators = await listCollaborators(active.token, fullName);
        res.json({ collaborators });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to remove collaborator',
        });
      }
    }
  );

  app.get('/api/codespaces', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    try {
      const codespaces = await listCodespaces(active.token);
      res.json({ codespaces });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list Codespaces',
      });
    }
  });

  app.post('/api/codespaces', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const { fullName, ref, machine } = req.body as {
      fullName: string;
      ref: string;
      machine?: string;
    };
    try {
      const codespace = await createCodespace(active.token, fullName, { ref, machine });
      res.json({ codespace });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create Codespace',
      });
    }
  });

  app.post('/api/codespaces/:name/:action', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const action = req.params.action === 'start' ? 'start' : 'stop';
    try {
      const codespace = await manageCodespace(active.token, String(req.params.name), action);
      res.json({ codespace });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Codespace action failed',
      });
    }
  });

  app.post('/api/repos/create-from-zip', requireSession, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'No active GitHub account connected.' });
      return;
    }
    const { name, description, isPrivate, zipBase64 } = req.body as {
      name: string;
      description?: string;
      isPrivate: boolean;
      zipBase64?: string;
    };

    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Repository name is required.' });
      return;
    }

    try {
      if (zipBase64) {
        const bytes = Uint8Array.from(Buffer.from(zipBase64, 'base64'));
        const result = await createRepoAndUploadZip(active.token, {
          repoName: name.trim(),
          description: description || '',
          isPrivate: Boolean(isPrivate),
          zipBytes: bytes,
        });
        res.json({ result });
      } else {
        const repo = await createRepository(active.token, {
          name: name.trim(),
          description: description || '',
          isPrivate: Boolean(isPrivate),
          autoInit: true,
        });
        res.json({
          result: {
            repoUrl: repo.html_url,
            fullName: repo.full_name,
            branch: repo.default_branch,
            fileCount: 0,
            totalBytes: 0,
            skippedCount: 0,
            rootStripped: null,
            commitSha: 'initial',
            commitUrl: repo.html_url,
          },
        });
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create repository',
      });
    }
  });

  // Cloudflare Worker Bundle Inspection & ZIP Download (Admin only)
  app.get('/api/worker/files', requireSession, requireAdmin, (_req, res) => {
    try {
      const files = readWorkerBundle();
      res.json({ files });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to read worker files',
      });
    }
  });

  app.get('/api/worker/download.zip', requireSession, requireAdmin, (_req, res) => {
    try {
      const files = readWorkerBundle();
      const entries: Record<string, Uint8Array> = {};
      const enc = new TextEncoder();
      for (const file of files) {
        entries[`octopilot-worker/${file.path}`] = enc.encode(file.content);
      }
      const zipped = zipSync(entries, { level: 6 });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="octopilot-cloudflare-worker.zip"');
      res.send(Buffer.from(zipped));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build worker ZIP',
      });
    }
  });

  // Open-Source Project Source Export & 1-Click GitHub Publisher (Admin only)
  app.get('/api/project/export.zip', requireSession, requireAdmin, (_req, res) => {
    try {
      const { zipBytes } = buildCleanProjectZipBytes();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="OctoPilot-source.zip"');
      res.send(Buffer.from(zipBytes));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to export project source ZIP',
      });
    }
  });

  app.post('/api/project/publish-github', requireSession, requireAdmin, async (req: AuthedRequest, res) => {
    const active = await getActiveDecryptedAccount(sharedKv, ENCRYPTION_KEY, req.session!.userId);
    if (!active) {
      res.status(400).json({ error: 'Connect a GitHub account first to publish OctoPilot.' });
      return;
    }

    const { name, description, isPrivate } = req.body as {
      name?: string;
      description?: string;
      isPrivate?: boolean;
    };

    const repoName = (typeof name === 'string' && name.trim()) ? name.trim() : 'OctoPilot';
    if (!/^[a-zA-Z0-9._-]+$/.test(repoName) || repoName === '.' || repoName === '..') {
      res.status(400).json({ error: 'Repository name may only contain letters, numbers, ., _, and -.' });
      return;
    }

    const repoDescription =
      typeof description === 'string' && description.trim()
        ? description.trim()
        : 'Multi-account GitHub Manager Telegram Bot & Web Console deployable on Cloudflare Workers and Node.js.';

    try {
      const { zipBytes } = buildCleanProjectZipBytes();
      const result = await createRepoAndUploadZip(active.token, {
        repoName,
        description: repoDescription,
        isPrivate: Boolean(isPrivate),
        zipBytes,
      });
      res.json({ result });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to publish OctoPilot to GitHub',
      });
    }
  });

  // Register Telegram Webhook helper (Admin only)
  app.post('/api/telegram/register-webhook', requireSession, requireAdmin, async (req, res) => {
    const { botToken, workerUrl, webhookSecret } = req.body as {
      botToken?: string;
      workerUrl?: string;
      webhookSecret?: string;
    };
    if (!botToken || !workerUrl) {
      res.status(400).json({ error: 'Bot token and Worker HTTPS URL are required.' });
      return;
    }
    const normalizedUrl = workerUrl.trim().replace(/\/+$/, '');
    const webhookEndpoint = normalizedUrl.endsWith('/webhook')
      ? normalizedUrl
      : `${normalizedUrl}/webhook`;

    if (!isSafeHttpsWebhookUrl(webhookEndpoint)) {
      res.status(400).json({
        error: 'Worker URL must be a public HTTPS URL (e.g. https://octopilot-github-bot.your-subdomain.workers.dev).',
      });
      return;
    }

    try {
      const tg = new HttpTelegramClient(botToken.trim());
      await tg.setWebhook(webhookEndpoint, webhookSecret?.trim() || undefined);
      await tg.setMyCommands();
      res.json({ ok: true, webhookEndpoint });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Telegram setWebhook failed',
      });
    }
  });

  // Long Polling control API (Admin only)
  app.get('/api/telegram/polling/status', requireSession, requireAdmin, (_req, res) => {
    res.json(longPoller.getStatus());
  });

  app.post('/api/telegram/polling/start', requireSession, requireAdmin, async (req, res) => {
    const { botToken, allowedUserIds } = req.body as {
      botToken?: string;
      allowedUserIds?: string;
    };
    const tokenToUse = (botToken && botToken.trim()) || process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const allowedToUse =
      typeof allowedUserIds === 'string' && allowedUserIds.trim()
        ? allowedUserIds.trim()
        : process.env.ALLOWED_TELEGRAM_USER_IDS || '';

    if (!tokenToUse) {
      res.status(400).json({
        error: 'Provide a Telegram Bot Token or set TELEGRAM_BOT_TOKEN in environment secrets.',
      });
      return;
    }

    try {
      const status = await longPoller.start(tokenToUse, allowedToUse);
      res.json(status);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to start Telegram long polling',
      });
    }
  });

  app.post('/api/telegram/polling/stop', requireSession, requireAdmin, (_req, res) => {
    const status = longPoller.stop();
    res.json(status);
  });

  // Mount Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  let shuttingDown = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetryTimer = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const startEnvPollerWithRetry = (envToken: string, attempt = 1) => {
    if (shuttingDown || longPoller.getStatus().running) return;
    longPoller
      .start(envToken, process.env.ALLOWED_TELEGRAM_USER_IDS || '')
      .then((status) => {
        clearRetryTimer();
        console.log(`Telegram long polling active for @${status.botUsername}`);
      })
      .catch((err) => {
        if (shuttingDown) return;
        const msg = err instanceof Error ? err.message : String(err);
        const delayMs = Math.min(30000, 3000 * attempt);
        console.error(
          `Failed to auto-start Telegram long polling (attempt ${attempt}): ${msg}. Retrying in ${Math.round(
            delayMs / 1000
          )}s...`
        );
        clearRetryTimer();
        retryTimer = setTimeout(() => startEnvPollerWithRetry(envToken, attempt + 1), delayMs);
      });
  };

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`OctoPilot Console running on http://0.0.0.0:${PORT}`);
    const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (envToken) {
      startEnvPollerWithRetry(envToken, 1);
    }
  });

  const handleShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearRetryTimer();
    console.log(`Received ${signal}, shutting down OctoPilot cleanly...`);
    longPoller.stop();
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

startServer();
