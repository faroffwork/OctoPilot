import { decryptSecret, encryptSecret, maskToken } from './crypto';
import { validateGitHubToken } from './github';
import {
  listDecryptedAccounts,
  setActiveAccount,
  upsertGitHubAccount,
} from './storage';
import { escapeHtml } from './telegram';
import type { KVStore, TelegramClient, WorkerEnv } from './types';

const MAX_RESTORE_ACCOUNTS = 40;

interface BackupAccountEntry {
  login: string;
  token: string;
  isActive: boolean;
  addedAt: string;
}

interface BackupPlaintextPayload {
  userId: number;
  exportedAt: string;
  accounts: BackupAccountEntry[];
}

export interface BackupEnvelope {
  app: 'OctoPilot';
  format: 'octopilot-backup-v1';
  userId: number;
  accountCount: number;
  activeLogin: string | null;
  createdAt: string;
  sealed: true;
  ciphertext: string;
}

export interface RestoreAccountSummary {
  restored: Array<{ login: string; scopes: string[] }>;
  failed: Array<{ login: string; error: string }>;
  activeLogin: string | null;
}

function backupSecretForUser(botToken: string, userId: number): string {
  return `octopilot-backup-v1:${botToken.trim()}:${userId}`;
}

function formatBackupStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`
  );
}

export async function buildEncryptedBackupFile(
  kv: KVStore,
  encryptionKey: string,
  botToken: string,
  userId: number
): Promise<{
  fileName: string;
  content: string;
  caption: string;
  count: number;
  activeLogin: string | null;
} | null> {
  if (!botToken.trim()) {
    throw new Error('Telegram bot token is required to seal the backup file.');
  }
  const accounts = await listDecryptedAccounts(kv, encryptionKey, userId);
  if (accounts.length === 0) {
    return null;
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const active = accounts.find((a) => a.isActive) ?? accounts[0];
  const payload: BackupPlaintextPayload = {
    userId,
    exportedAt: createdAt,
    accounts: accounts.map((acc) => ({
      login: acc.login,
      token: acc.token,
      isActive: acc.isActive,
      addedAt: acc.addedAt,
    })),
  };

  const ciphertext = await encryptSecret(
    JSON.stringify(payload),
    backupSecretForUser(botToken, userId)
  );

  const envelope: BackupEnvelope = {
    app: 'OctoPilot',
    format: 'octopilot-backup-v1',
    userId,
    accountCount: accounts.length,
    activeLogin: active ? active.login : null,
    createdAt,
    sealed: true,
    ciphertext,
  };

  const lines: string[] = [
    '<b>OctoPilot Accounts Backup</b>',
    `Accounts: <b>${accounts.length}</b> · Active: <b>@${escapeHtml(active?.login || 'none')}</b>`,
    '',
  ];

  const preview = accounts.slice(0, 8);
  for (const acc of preview) {
    const marker = acc.isActive ? '🟢' : '⚪';
    lines.push(
      `${marker} <b>@${escapeHtml(acc.login)}</b> — <code>${escapeHtml(maskToken(acc.token))}</code>`
    );
  }
  if (accounts.length > preview.length) {
    lines.push(`… and ${accounts.length - preview.length} more`);
  }

  lines.push(
    '',
    '<i>To restore after restart: reply /restore to this file, or run /restore and send this file.</i>'
  );

  let caption = lines.join('\n');
  if (caption.length > 1000) {
    caption =
      `<b>OctoPilot Accounts Backup</b>\n` +
      `Accounts: <b>${accounts.length}</b> · Active: <b>@${escapeHtml(active?.login || 'none')}</b>\n\n` +
      `<i>Reply /restore to this file after restart to restore all accounts.</i>`;
  }

  return {
    fileName: `octopilot-backup-${userId}-${formatBackupStamp(now)}.octobak.json`,
    content: JSON.stringify(envelope, null, 2),
    caption,
    count: accounts.length,
    activeLogin: active ? active.login : null,
  };
}

export async function uploadAccountsBackupToTelegram(
  env: Pick<WorkerEnv, 'BOT_KV' | 'ENCRYPTION_KEY' | 'TELEGRAM_BOT_TOKEN'>,
  tg: TelegramClient,
  userId: number
): Promise<{
  uploaded: boolean;
  count: number;
  fileName?: string;
  messageId?: number;
}> {
  const built = await buildEncryptedBackupFile(
    env.BOT_KV,
    env.ENCRYPTION_KEY,
    env.TELEGRAM_BOT_TOKEN,
    userId
  );
  if (!built) {
    return { uploaded: false, count: 0 };
  }

  // Always send token backups directly to the user's private Telegram chat (userId)
  const sent = await tg.sendDocument(userId, {
    fileName: built.fileName,
    content: built.content,
    mimeType: 'application/json',
    caption: built.caption,
  });

  return {
    uploaded: true,
    count: built.count,
    fileName: built.fileName,
    messageId: sent.message_id,
  };
}

export function looksLikeBackupJson(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{')) return false;
  return trimmed.includes('octopilot-backup-v1');
}

export async function restoreAccountsFromBackupContent(
  kv: KVStore,
  encryptionKey: string,
  botToken: string,
  userId: number,
  rawText: string
): Promise<RestoreAccountSummary> {
  if (!botToken.trim()) {
    throw new Error('Telegram bot token is required to decrypt the backup file.');
  }

  let parsed: Partial<BackupEnvelope>;
  try {
    parsed = JSON.parse(rawText) as Partial<BackupEnvelope>;
  } catch {
    throw new Error('Invalid backup file: expected JSON format.');
  }

  if (parsed.format !== 'octopilot-backup-v1' || !parsed.sealed || typeof parsed.ciphertext !== 'string') {
    throw new Error('Unrecognized backup format. Please upload an OctoPilot .octobak.json backup.');
  }

  if (Number(parsed.userId) !== userId) {
    throw new Error(
      `This backup belongs to Telegram user ID ${parsed.userId ?? 'unknown'}, not your account (${userId}).`
    );
  }

  let payload: BackupPlaintextPayload;
  try {
    const plainJson = await decryptSecret(
      parsed.ciphertext,
      backupSecretForUser(botToken, userId)
    );
    payload = JSON.parse(plainJson) as BackupPlaintextPayload;
  } catch {
    throw new Error(
      'Unable to decrypt this backup. Make sure you are using the same Telegram bot token and Telegram account that created it.'
    );
  }

  if (Number(payload.userId) !== userId || !Array.isArray(payload.accounts)) {
    throw new Error('Backup payload verification failed.');
  }

  const entries = payload.accounts.slice(0, MAX_RESTORE_ACCOUNTS);
  const restored: Array<{ login: string; scopes: string[] }> = [];
  const failed: Array<{ login: string; error: string }> = [];
  let preferredActive: string | null = null;

  for (const entry of entries) {
    const token = typeof entry.token === 'string' ? entry.token.trim() : '';
    const hintLogin = typeof entry.login === 'string' && entry.login ? entry.login : 'unknown';
    if (!token) {
      failed.push({ login: hintLogin, error: 'Missing token' });
      continue;
    }

    try {
      const info = await validateGitHubToken(token);
      await upsertGitHubAccount(kv, encryptionKey, userId, {
        id: info.id,
        login: info.login,
        name: info.name,
        avatarUrl: info.avatarUrl,
        scopes: info.scopes,
        token,
      });
      restored.push({ login: info.login, scopes: info.scopes });
      if (entry.isActive) {
        preferredActive = info.login;
      }
    } catch (err) {
      failed.push({
        login: hintLogin,
        error: err instanceof Error ? err.message : 'Token validation failed',
      });
    }
  }

  if (preferredActive) {
    await setActiveAccount(kv, userId, preferredActive);
  }

  const activeLogin =
    preferredActive || (restored.length > 0 ? restored[restored.length - 1].login : null);

  return { restored, failed, activeLogin };
}

export async function restoreAccountsFromTokenLines(
  kv: KVStore,
  encryptionKey: string,
  userId: number,
  rawText: string
): Promise<RestoreAccountSummary> {
  const tokens = Array.from(
    new Set(
      rawText
        .split(/[\r\n,\s]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 16)
    )
  ).slice(0, 30);

  if (tokens.length === 0) {
    throw new Error('No valid GitHub tokens found in your message.');
  }

  const restored: Array<{ login: string; scopes: string[] }> = [];
  const failed: Array<{ login: string; error: string }> = [];

  for (const token of tokens) {
    try {
      const info = await validateGitHubToken(token);
      await upsertGitHubAccount(kv, encryptionKey, userId, {
        id: info.id,
        login: info.login,
        name: info.name,
        avatarUrl: info.avatarUrl,
        scopes: info.scopes,
        token,
      });
      restored.push({ login: info.login, scopes: info.scopes });
    } catch (err) {
      failed.push({
        login: maskToken(token),
        error: err instanceof Error ? err.message : 'Invalid token',
      });
    }
  }

  return {
    restored,
    failed,
    activeLogin: restored.length > 0 ? restored[restored.length - 1].login : null,
  };
}
