import { decryptSecret, encryptSecret, generateRandomToken, maskToken, sha256Hex } from './crypto';
import type {
  AllowedTelegramUser,
  BotAccessConfig,
  ChatState,
  DecryptedGitHubAccount,
  KVStore,
  StoredGitHubAccount,
  WebAccessTokenRecord,
  WorkerEnv,
} from './types';

const ACCOUNTS_KEY = (userId: number) => `user:${userId}:accounts`;
const STATE_KEY = (userId: number) => `user:${userId}:state`;
const WEB_AUTH_HASH_KEY = (userId: number) => `user:${userId}:web_auth_hash`;
const WEB_AUTH_KEY = (hash: string) => `web_auth:${hash}`;
const AUTO_BACKUP_KEY = (userId: number) => `user:${userId}:auto_backup`;
const ACCESS_CONFIG_KEY = 'bot:access_config';

export async function listStoredAccounts(
  kv: KVStore,
  userId: number
): Promise<StoredGitHubAccount[]> {
  const raw = await kv.get(ACCOUNTS_KEY(userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveStoredAccounts(
  kv: KVStore,
  userId: number,
  accounts: StoredGitHubAccount[]
): Promise<void> {
  await kv.put(ACCOUNTS_KEY(userId), JSON.stringify(accounts));
}

export async function upsertGitHubAccount(
  kv: KVStore,
  encryptionKey: string,
  userId: number,
  params: {
    id: number;
    login: string;
    name: string | null;
    avatarUrl: string;
    scopes: string[];
    token: string;
  }
): Promise<StoredGitHubAccount[]> {
  const existing = await listStoredAccounts(kv, userId);
  const encryptedToken = await encryptSecret(params.token.trim(), encryptionKey);
  const tokenHint = maskToken(params.token);

  const updated: StoredGitHubAccount[] = existing.map((acc) => ({
    ...acc,
    isActive: false,
  }));

  const idx = updated.findIndex(
    (acc) => acc.login.toLowerCase() === params.login.toLowerCase()
  );
  const record: StoredGitHubAccount = {
    id: params.id,
    login: params.login,
    name: params.name,
    avatarUrl: params.avatarUrl,
    scopes: params.scopes,
    encryptedToken,
    tokenHint,
    addedAt: new Date().toISOString(),
    isActive: true,
  };

  if (idx >= 0) {
    updated[idx] = record;
  } else {
    updated.push(record);
  }

  await saveStoredAccounts(kv, userId, updated);
  return updated;
}

export async function setActiveAccount(
  kv: KVStore,
  userId: number,
  login: string
): Promise<StoredGitHubAccount | null> {
  const accounts = await listStoredAccounts(kv, userId);
  let target: StoredGitHubAccount | null = null;
  const updated = accounts.map((acc) => {
    const match = acc.login.toLowerCase() === login.toLowerCase();
    if (match) target = { ...acc, isActive: true };
    return { ...acc, isActive: match };
  });
  if (!target) return null;
  await saveStoredAccounts(kv, userId, updated);
  return target;
}

export async function removeGitHubAccount(
  kv: KVStore,
  userId: number,
  login: string
): Promise<StoredGitHubAccount[]> {
  const accounts = await listStoredAccounts(kv, userId);
  const filtered = accounts.filter(
    (acc) => acc.login.toLowerCase() !== login.toLowerCase()
  );
  if (filtered.length > 0 && !filtered.some((a) => a.isActive)) {
    filtered[0] = { ...filtered[0], isActive: true };
  }
  await saveStoredAccounts(kv, userId, filtered);
  return filtered;
}

export async function getActiveDecryptedAccount(
  kv: KVStore,
  encryptionKey: string,
  userId: number
): Promise<DecryptedGitHubAccount | null> {
  const accounts = await listStoredAccounts(kv, userId);
  if (accounts.length === 0) return null;
  const active = accounts.find((a) => a.isActive) ?? accounts[0];
  const token = await decryptSecret(active.encryptedToken, encryptionKey);
  return { ...active, token };
}

export async function listDecryptedAccounts(
  kv: KVStore,
  encryptionKey: string,
  userId: number
): Promise<DecryptedGitHubAccount[]> {
  const accounts = await listStoredAccounts(kv, userId);
  const out: DecryptedGitHubAccount[] = [];
  for (const acc of accounts) {
    try {
      const token = await decryptSecret(acc.encryptedToken, encryptionKey);
      out.push({ ...acc, token });
    } catch {
      // Skip unreadable entries
    }
  }
  return out;
}

export async function isAutoBackupEnabled(kv: KVStore, userId: number): Promise<boolean> {
  const val = await kv.get(AUTO_BACKUP_KEY(userId));
  return val !== '0';
}

export async function setAutoBackupEnabled(
  kv: KVStore,
  userId: number,
  enabled: boolean
): Promise<boolean> {
  await kv.put(AUTO_BACKUP_KEY(userId), enabled ? '1' : '0');
  return enabled;
}

export async function getChatState(kv: KVStore, userId: number): Promise<ChatState> {
  const raw = await kv.get(STATE_KEY(userId));
  if (!raw) return { mode: 'idle' };
  try {
    return JSON.parse(raw) as ChatState;
  } catch {
    return { mode: 'idle' };
  }
}

export async function saveChatState(
  kv: KVStore,
  userId: number,
  state: ChatState
): Promise<void> {
  await kv.put(STATE_KEY(userId), JSON.stringify(state), {
    expirationTtl: 3600,
  });
}

export async function patchChatState(
  kv: KVStore,
  userId: number,
  patch: Partial<ChatState>
): Promise<ChatState> {
  const current = await getChatState(kv, userId);
  const next: ChatState = { ...current, ...patch };
  await saveChatState(kv, userId, next);
  return next;
}

export async function revokeWebAccessToken(kv: KVStore, userId: number): Promise<boolean> {
  const existingHash = await kv.get(WEB_AUTH_HASH_KEY(userId));
  if (!existingHash) return false;
  await kv.delete(WEB_AUTH_KEY(existingHash));
  await kv.delete(WEB_AUTH_HASH_KEY(userId));
  return true;
}

export async function issueWebAccessToken(
  kv: KVStore,
  params: {
    userId: number;
    username?: string;
    firstName: string;
    ttlSeconds?: number;
  }
): Promise<{ token: string; expiresAt: number; ttlMinutes: number }> {
  const ttlSeconds = params.ttlSeconds ?? 900; // 15 minutes
  await revokeWebAccessToken(kv, params.userId);

  const token = generateRandomToken('octo_', 16);
  const hash = await sha256Hex(token);
  const expiresAt = Date.now() + ttlSeconds * 1000;

  const record: WebAccessTokenRecord = {
    userId: params.userId,
    username: params.username,
    firstName: params.firstName,
    createdAt: new Date().toISOString(),
    expiresAt,
  };

  await kv.put(WEB_AUTH_KEY(hash), JSON.stringify(record), { expirationTtl: ttlSeconds });
  await kv.put(WEB_AUTH_HASH_KEY(params.userId), hash, { expirationTtl: ttlSeconds });

  return {
    token,
    expiresAt,
    ttlMinutes: Math.round(ttlSeconds / 60),
  };
}

export async function consumeWebAccessToken(
  kv: KVStore,
  rawToken: string
): Promise<WebAccessTokenRecord | null> {
  const clean = rawToken.trim();
  if (!clean || clean.length < 16 || clean.length > 128) return null;

  const hash = await sha256Hex(clean);
  const raw = await kv.get(WEB_AUTH_KEY(hash));
  if (!raw) return null;

  await kv.delete(WEB_AUTH_KEY(hash));

  try {
    const record = JSON.parse(raw) as WebAccessTokenRecord;
    await kv.delete(WEB_AUTH_HASH_KEY(record.userId));
    if (Date.now() > record.expiresAt) {
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export function parseTelegramIdList(raw?: string): number[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<number>();
  for (const part of raw.split(',')) {
    const clean = part.trim();
    if (/^\d{3,20}$/.test(clean)) {
      const num = Number(clean);
      if (Number.isSafeInteger(num) && num > 0) {
        seen.add(num);
      }
    }
  }
  return Array.from(seen);
}

function emptyAccessConfig(): BotAccessConfig {
  return {
    adminIds: [],
    allowedUsers: [],
    pendingRequests: [],
    allowMode: 'allowlist',
    updatedAt: new Date().toISOString(),
  };
}

export async function getAccessConfig(kv: KVStore): Promise<BotAccessConfig | null> {
  const raw = await kv.get(ACCESS_CONFIG_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BotAccessConfig>;
    return {
      adminIds: Array.isArray(parsed.adminIds) ? parsed.adminIds : [],
      allowedUsers: Array.isArray(parsed.allowedUsers) ? parsed.allowedUsers : [],
      pendingRequests: Array.isArray(parsed.pendingRequests) ? parsed.pendingRequests : [],
      allowMode: parsed.allowMode === 'open' ? 'open' : 'allowlist',
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function saveAccessConfig(kv: KVStore, config: BotAccessConfig): Promise<void> {
  await kv.put(
    ACCESS_CONFIG_KEY,
    JSON.stringify({ ...config, updatedAt: new Date().toISOString() })
  );
}

export async function checkUserAccess(
  kv: KVStore,
  env: Pick<WorkerEnv, 'ADMIN_TELEGRAM_USER_IDS' | 'ALLOWED_TELEGRAM_USER_IDS'>,
  userId: number,
  autoClaimFirstAdmin = false
): Promise<{
  isAllowed: boolean;
  isAdmin: boolean;
  isEnvAdmin: boolean;
  justClaimedAdmin: boolean;
  envAdminIds: number[];
  envAllowedIds: number[];
  config: BotAccessConfig;
}> {
  const explicitEnvAdmins = parseTelegramIdList(env.ADMIN_TELEGRAM_USER_IDS);
  const envAllowedIds = parseTelegramIdList(env.ALLOWED_TELEGRAM_USER_IDS);
  const effectiveEnvAdmins =
    explicitEnvAdmins.length > 0
      ? explicitEnvAdmins
      : envAllowedIds.length > 0
        ? [envAllowedIds[0]]
        : [];

  let config = await getAccessConfig(kv);
  let justClaimedAdmin = false;

  if (!config) {
    config = emptyAccessConfig();
    if (effectiveEnvAdmins.length === 0 && autoClaimFirstAdmin) {
      config.adminIds = [userId];
      config.allowMode = 'allowlist';
      await saveAccessConfig(kv, config);
      justClaimedAdmin = true;
    }
  } else if (
    config.adminIds.length === 0 &&
    effectiveEnvAdmins.length === 0 &&
    autoClaimFirstAdmin
  ) {
    config.adminIds = [userId];
    await saveAccessConfig(kv, config);
    justClaimedAdmin = true;
  }

  const isEnvAdmin = effectiveEnvAdmins.includes(userId);
  const isAdmin = isEnvAdmin || config.adminIds.includes(userId);
  const isAllowed =
    isAdmin ||
    envAllowedIds.includes(userId) ||
    config.allowedUsers.some((u) => u.userId === userId) ||
    config.allowMode === 'open';

  return {
    isAllowed,
    isAdmin,
    isEnvAdmin,
    justClaimedAdmin,
    envAdminIds: effectiveEnvAdmins,
    envAllowedIds,
    config,
  };
}

export async function allowTelegramUser(
  kv: KVStore,
  params: {
    userId: number;
    username?: string;
    label?: string;
    addedBy: number;
  }
): Promise<BotAccessConfig> {
  const config = (await getAccessConfig(kv)) ?? emptyAccessConfig();
  const pending = config.pendingRequests.find((r) => r.userId === params.userId);
  const existingIdx = config.allowedUsers.findIndex((u) => u.userId === params.userId);

  const entry: AllowedTelegramUser = {
    userId: params.userId,
    username: params.username || pending?.username,
    label: params.label?.trim() || pending?.firstName || undefined,
    addedBy: params.addedBy,
    addedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    config.allowedUsers[existingIdx] = {
      ...config.allowedUsers[existingIdx],
      ...entry,
    };
  } else {
    config.allowedUsers.push(entry);
  }

  config.pendingRequests = config.pendingRequests.filter((r) => r.userId !== params.userId);
  await saveAccessConfig(kv, config);
  return config;
}

export async function removeAllowedTelegramUser(
  kv: KVStore,
  targetUserId: number
): Promise<BotAccessConfig> {
  const config = (await getAccessConfig(kv)) ?? emptyAccessConfig();
  config.allowedUsers = config.allowedUsers.filter((u) => u.userId !== targetUserId);
  await saveAccessConfig(kv, config);
  return config;
}

export async function setBotAccessMode(
  kv: KVStore,
  mode: 'allowlist' | 'open'
): Promise<BotAccessConfig> {
  const config = (await getAccessConfig(kv)) ?? emptyAccessConfig();
  config.allowMode = mode;
  await saveAccessConfig(kv, config);
  return config;
}

export async function submitAccessRequest(
  kv: KVStore,
  params: { userId: number; username?: string; firstName: string }
): Promise<{ added: boolean; config: BotAccessConfig }> {
  const config = (await getAccessConfig(kv)) ?? emptyAccessConfig();
  const exists = config.pendingRequests.some((r) => r.userId === params.userId);
  if (exists) {
    return { added: false, config };
  }
  config.pendingRequests = [
    {
      userId: params.userId,
      username: params.username,
      firstName: params.firstName,
      requestedAt: new Date().toISOString(),
    },
    ...config.pendingRequests,
  ].slice(0, 20);
  await saveAccessConfig(kv, config);
  return { added: true, config };
}

export async function dismissAccessRequest(
  kv: KVStore,
  targetUserId: number
): Promise<BotAccessConfig> {
  const config = (await getAccessConfig(kv)) ?? emptyAccessConfig();
  config.pendingRequests = config.pendingRequests.filter((r) => r.userId !== targetUserId);
  await saveAccessConfig(kv, config);
  return config;
}
