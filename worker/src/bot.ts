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
} from './github';
import {
  looksLikeBackupJson,
  restoreAccountsFromBackupContent,
  restoreAccountsFromTokenLines,
  uploadAccountsBackupToTelegram,
  type RestoreAccountSummary,
} from './backup';
import {
  allowTelegramUser,
  checkUserAccess,
  dismissAccessRequest,
  getActiveDecryptedAccount,
  getChatState,
  isAutoBackupEnabled,
  issueWebAccessToken,
  listStoredAccounts,
  patchChatState,
  removeAllowedTelegramUser,
  removeGitHubAccount,
  revokeWebAccessToken,
  setActiveAccount,
  setAutoBackupEnabled,
  setBotAccessMode,
  submitAccessRequest,
  upsertGitHubAccount,
} from './storage';
import { escapeHtml } from './telegram';
import type {
  GitHubRepo,
  InlineKeyboardButton,
  TelegramCallbackQuery,
  TelegramClient,
  TelegramMessage,
  TelegramUpdate,
  WorkerEnv,
} from './types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(iso: string): string {
  if (!iso) return 'n/a';
  return iso.slice(0, 10);
}

function formatScopeSummary(scopes: string[]): string {
  if (!scopes || scopes.length === 0) return 'no scopes';
  if (scopes.length === 1 && scopes[0] === 'fine-grained') return 'Fine-grained PAT';

  const priority = ['repo', 'workflow', 'codespace', 'delete_repo', 'admin:org'];
  const featured = priority.filter((p) => scopes.includes(p)).slice(0, 3);
  const shown = featured.length > 0 ? featured : scopes.slice(0, 3);
  const remaining = scopes.length - shown.length;

  return remaining > 0
    ? `${shown.join(' · ')} (+${remaining})`
    : shown.join(' · ');
}

async function renderMainMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  editMessageId?: number
): Promise<void> {
  const accounts = await listStoredAccounts(env.BOT_KV, userId);
  const active = accounts.find((a) => a.isActive) ?? accounts[0];
  const access = await checkUserAccess(env.BOT_KV, env, userId);

  const lines: string[] = ['<b>OctoPilot — GitHub Manager</b>', ''];
  if (active) {
    lines.push(
      `<blockquote>🟢 <b>@${escapeHtml(active.login)}</b>` +
        (active.name ? ` (${escapeHtml(active.name)})` : '') +
        `\nToken: <code>${escapeHtml(active.tokenHint)}</code>\nAccess: <code>${escapeHtml(
          formatScopeSummary(active.scopes)
        )}</code></blockquote>`
    );
    lines.push('');
    lines.push(`Connected accounts: <b>${accounts.length}</b>`);
  } else {
    lines.push('No GitHub account connected yet.');
    lines.push('Tap <b>Add GitHub Account</b> and send a Personal Access Token to get started.');
  }

  const pendingBadge =
    access.config.pendingRequests.length > 0
      ? ` (${access.config.pendingRequests.length} pending)`
      : '';

  const keyboard: InlineKeyboardButton[][] = active
    ? [
        [
          { text: 'Repositories', callback_data: 'rp:l:all:1' },
          { text: 'New Repo + ZIP', callback_data: 'nr:start' },
        ],
        [
          { text: 'Codespaces', callback_data: 'cs:all' },
          { text: `Accounts (${accounts.length})`, callback_data: 'acc:l:1' },
        ],
        [
          { text: '+ Add GitHub Account', callback_data: 'acc:add' },
          { text: 'Web Access Token', callback_data: 'wt:new' },
        ],
        ...(access.isAdmin
          ? [[{ text: `Manage Users${pendingBadge}`, callback_data: 'usr:l:1' }]]
          : []),
      ]
    : [
        [
          { text: '+ Add GitHub Account', callback_data: 'acc:add' },
          { text: 'Restore Backup', callback_data: 'acc:rst' },
        ],
        [
          { text: 'Web Access Token', callback_data: 'wt:new' },
          { text: 'Help & Token Scopes', callback_data: 'm:help' },
        ],
        ...(access.isAdmin
          ? [[{ text: `Manage Users${pendingBadge}`, callback_data: 'usr:l:1' }]]
          : []),
      ];

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

const ACCOUNTS_PER_PAGE = 5;

async function renderAccountsMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  page = 1,
  query?: string,
  editMessageId?: number
): Promise<void> {
  const allAccounts = await listStoredAccounts(env.BOT_KV, userId);
  const autoBackup = await isAutoBackupEnabled(env.BOT_KV, userId);
  const activeGlobal = allAccounts.find((a) => a.isActive);

  // Put active account first, keep others in saved order
  const ordered = [...allAccounts].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  const cleanQuery = query?.trim().toLowerCase() || '';
  const filtered = cleanQuery
    ? ordered.filter(
        (acc) =>
          acc.login.toLowerCase().includes(cleanQuery) ||
          (acc.name && acc.name.toLowerCase().includes(cleanQuery))
      )
    : ordered;

  const totalPages = Math.max(1, Math.ceil(filtered.length / ACCOUNTS_PER_PAGE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const sliceStart = (safePage - 1) * ACCOUNTS_PER_PAGE;
  const pageItems = filtered.slice(sliceStart, sliceStart + ACCOUNTS_PER_PAGE);

  const lines: string[] = [
    `<b>GitHub Accounts</b> · <b>${allAccounts.length}</b> connected · Auto-Backup: <b>${autoBackup ? 'ON' : 'OFF'}</b>`,
    ...(activeGlobal
      ? [`Active: <b>@${escapeHtml(activeGlobal.login)}</b>`]
      : []),
    ...(cleanQuery ? [`Filter: <code>${escapeHtml(query!.trim())}</code> (${filtered.length} found)`] : []),
    '',
  ];

  const accMap: Record<string, string> = {};
  const keyboard: InlineKeyboardButton[][] = [];

  if (filtered.length === 0) {
    lines.push(
      cleanQuery
        ? 'No saved accounts match that search.'
        : 'No accounts saved yet. Tap <b>+ Add GitHub Account</b> to connect one.'
    );
  } else {
    pageItems.forEach((acc, idx) => {
      const key = `a${idx}`;
      accMap[key] = acc.login;
      const icon = acc.isActive ? '🟢' : '⚪';
      const statusTag = acc.isActive ? ' · <b>Active</b>' : '';
      const displayName = acc.name ? ` (${escapeHtml(acc.name)})` : '';
      const scopeSummary = formatScopeSummary(acc.scopes);

      lines.push(
        `${icon} <b>@${escapeHtml(acc.login)}</b>${displayName}${statusTag}\n` +
          `     <code>${escapeHtml(acc.tokenHint)}</code> · ${escapeHtml(scopeSummary)}`
      );

      keyboard.push([
        {
          text: acc.isActive ? `✓ @${acc.login}` : `Switch → @${acc.login}`,
          callback_data: `acc:sw:${key}:${safePage}`,
        },
        {
          text: 'Details',
          callback_data: `acc:in:${key}:${safePage}`,
        },
      ]);
    });
  }

  await patchChatState(env.BOT_KV, userId, { mode: 'idle', accMap });

  if (totalPages > 1) {
    const navRow: InlineKeyboardButton[] = [];
    if (safePage > 1) {
      navRow.push({ text: '← Prev', callback_data: `acc:l:${safePage - 1}` });
    }
    navRow.push({ text: `${safePage} / ${totalPages}`, callback_data: `acc:l:${safePage}` });
    if (safePage < totalPages) {
      navRow.push({ text: 'Next →', callback_data: `acc:l:${safePage + 1}` });
    }
    keyboard.push(navRow);
  }

  const actionRow: InlineKeyboardButton[] = [
    { text: '+ Add Account', callback_data: 'acc:add' },
  ];
  if (cleanQuery) {
    actionRow.push({ text: 'Clear Filter', callback_data: 'acc:l:1' });
  } else if (allAccounts.length >= 4) {
    actionRow.push({ text: 'Search', callback_data: 'acc:search' });
  }
  actionRow.push({ text: 'Main Menu', callback_data: 'm:home' });
  keyboard.push(actionRow);

  const backupRow: InlineKeyboardButton[] = [];
  if (allAccounts.length > 0) {
    backupRow.push({ text: 'Backup Now', callback_data: 'acc:bak' });
  }
  backupRow.push({ text: 'Restore', callback_data: 'acc:rst' });
  backupRow.push({
    text: autoBackup ? 'Auto-Backup: ON' : 'Auto-Backup: OFF',
    callback_data: 'acc:abak',
  });
  keyboard.push(backupRow);

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderAccountDetail(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  accKey: string,
  page: number,
  confirmDelete: boolean,
  editMessageId?: number
): Promise<void> {
  const state = await getChatState(env.BOT_KV, userId);
  const login = state.accMap?.[accKey];
  const accounts = await listStoredAccounts(env.BOT_KV, userId);
  const acc = login
    ? accounts.find((a) => a.login.toLowerCase() === login.toLowerCase())
    : undefined;

  if (!acc) {
    await renderAccountsMenu(env, tg, chatId, userId, page, undefined, editMessageId);
    return;
  }

  const lines = [
    `<b>Account Details</b>`,
    '',
    `${acc.isActive ? '🟢' : '⚪'} <b>@${escapeHtml(acc.login)}</b>` +
      (acc.name ? ` (${escapeHtml(acc.name)})` : ''),
    `Status: <b>${acc.isActive ? 'Active' : 'Standby'}</b>`,
    `Token: <code>${escapeHtml(acc.tokenHint)}</code>`,
    `Added: <code>${formatShortDate(acc.addedAt)}</code>`,
    '',
    `<b>Token Scopes (${acc.scopes.length}):</b>`,
    `<blockquote>${escapeHtml(acc.scopes.join(', '))}</blockquote>`,
  ];

  const keyboard: InlineKeyboardButton[][] = [];
  if (!acc.isActive) {
    keyboard.push([
      { text: `Set @${acc.login} Active`, callback_data: `acc:sw:${accKey}:${page}` },
    ]);
  }

  if (confirmDelete) {
    lines.push('', `<i>Confirm removing @${escapeHtml(acc.login)}? Your GitHub repo data is untouched.</i>`);
    keyboard.push([
      { text: `Confirm Remove @${acc.login}`, callback_data: `acc:rmy:${accKey}:${page}` },
      { text: 'Cancel', callback_data: `acc:in:${accKey}:${page}` },
    ]);
  } else {
    keyboard.push([
      { text: 'Remove Account', callback_data: `acc:rm:${accKey}:${page}` },
      { text: 'Edit GitHub Profile', callback_data: `acc:prof:${accKey}:${page}` },
    ]);
    keyboard.push([
      { text: '← Back to Accounts', callback_data: `acc:l:${page}` },
    ]);
  }

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderRepoList(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  visibility: 'all' | 'public' | 'private',
  page: number,
  query?: string,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  if (!active) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const { repos, hasNext } = await listRepositories(active.token, {
    page,
    perPage: 8,
    visibility,
    query,
    login: active.login,
  });

  const repoMap: Record<string, string> = {};
  const keyboard: InlineKeyboardButton[][] = [];

  repos.forEach((repo, idx) => {
    const key = `r${idx}`;
    repoMap[key] = repo.full_name;
    const lock = repo.private ? '🔒 ' : '';
    const lang = repo.language ? ` · ${repo.language}` : '';
    keyboard.push([
      {
        text: `${lock}${repo.name}${lang} ★${repo.stargazers_count}`,
        callback_data: `rp:v:${key}`,
      },
    ]);
  });

  await patchChatState(env.BOT_KV, userId, { mode: 'idle', repoMap });

  const filterRow: InlineKeyboardButton[] = [
    {
      text: visibility === 'all' ? '• All' : 'All',
      callback_data: 'rp:l:all:1',
    },
    {
      text: visibility === 'private' ? '• Private' : 'Private',
      callback_data: 'rp:l:private:1',
    },
    {
      text: visibility === 'public' ? '• Public' : 'Public',
      callback_data: 'rp:l:public:1',
    },
    {
      text: 'Search',
      callback_data: 'rp:search',
    },
  ];
  keyboard.push(filterRow);

  const navRow: InlineKeyboardButton[] = [];
  if (page > 1 && !query) {
    navRow.push({ text: '← Prev', callback_data: `rp:l:${visibility}:${page - 1}` });
  }
  if (hasNext && !query) {
    navRow.push({ text: 'Next →', callback_data: `rp:l:${visibility}:${page + 1}` });
  }
  navRow.push({ text: 'Main Menu', callback_data: 'm:home' });
  keyboard.push(navRow);

  const header = query
    ? `<b>Search results for "${escapeHtml(query)}"</b> (@${escapeHtml(active.login)})`
    : `<b>Repositories</b> · @${escapeHtml(active.login)} · ${visibility} · Page ${page}`;

  const body =
    repos.length === 0
      ? `${header}\n\nNo repositories found for this filter.`
      : `${header}\n\nSelect a repository to inspect details, run workflows, or launch a Codespace:`;

  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, body, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, body, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderRepoDetails(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  repoKey: string,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  if (!active) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const state = await getChatState(env.BOT_KV, userId);
  const fullName = state.repoMap?.[repoKey];
  if (!fullName) {
    await tg.sendMessage(chatId, 'Repository menu expired. Reopening repository list.');
    await renderRepoList(env, tg, chatId, userId, 'all', 1);
    return;
  }

  const repo: GitHubRepo = await getRepository(active.token, fullName);
  const updatedRepoMap = { ...(state.repoMap || {}), cur: repo.full_name };
  await patchChatState(env.BOT_KV, userId, {
    repoMap: updatedRepoMap,
    currentBranch: repo.default_branch,
    currentPath: '',
  });

  const tagsLine =
    repo.topics && repo.topics.length > 0
      ? `Topics: <code>${escapeHtml(repo.topics.join(' · '))}</code>`
      : '';

  const lines = [
    `<b>${escapeHtml(repo.full_name)}</b> (${repo.private ? 'Private' : 'Public'}${
      repo.archived ? ' · Archived' : ''
    })`,
    repo.description ? escapeHtml(repo.description) : '<i>No description</i>',
    '',
    `Default branch: <code>${escapeHtml(repo.default_branch)}</code>`,
    `Language: <b>${escapeHtml(repo.language || 'Unknown')}</b> · Size: <b>${formatBytes(repo.size * 1024)}</b>`,
    `Stars: <b>${repo.stargazers_count}</b> · Forks: <b>${repo.forks_count}</b> · Open Issues: <b>${repo.open_issues_count}</b>`,
    `License: <b>${escapeHtml(repo.license?.spdx_id || 'None')}</b> · Last pushed: <code>${formatShortDate(repo.pushed_at)}</code>`,
    ...(tagsLine ? [tagsLine] : []),
    `Clone: <code>${escapeHtml(repo.clone_url)}</code>`,
  ];

  const keyboard: InlineKeyboardButton[][] = [
    [
      { text: 'Files', callback_data: 'fl:l:cur' },
      { text: 'Branches', callback_data: 'br:l:cur' },
    ],
    [
      { text: 'Run Workflow', callback_data: 'wf:l:cur' },
      { text: 'Recent Runs', callback_data: 'wf:r:cur' },
    ],
    [
      { text: 'Create Codespace', callback_data: 'cs:n:cur' },
      { text: 'Repo Codespaces', callback_data: 'cs:rp:cur' },
    ],
    [
      { text: 'Edit Repo', callback_data: 'rp:ed:cur' },
      { text: 'Collaborators', callback_data: 'co:l:cur' },
    ],
    [
      { text: 'Delete Repo', callback_data: 'rp:del:cur' },
      { text: 'Open on GitHub', url: repo.html_url },
    ],
    [
      { text: '← Repositories', callback_data: 'rp:l:all:1' },
      { text: 'Main Menu', callback_data: 'm:home' },
    ],
  ];

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderRepoEditMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  const state = await getChatState(env.BOT_KV, userId);
  const fullName = state.repoMap?.cur;
  if (!active || !fullName) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const repo = await getRepository(active.token, fullName);
  const lines = [
    `<b>Edit Repository · ${escapeHtml(repo.full_name)}</b>`,
    '',
    `Name: <code>${escapeHtml(repo.name)}</code>`,
    `Visibility: <b>${repo.private ? 'Private' : 'Public'}</b>`,
    `Status: <b>${repo.archived ? 'Archived' : 'Active'}</b>`,
    `Description: ${repo.description ? escapeHtml(repo.description) : '<i>None</i>'}`,
    `Topics: ${repo.topics && repo.topics.length > 0 ? `<code>${escapeHtml(repo.topics.join(', '))}</code>` : '<i>None</i>'}`,
  ];

  const keyboard: InlineKeyboardButton[][] = [
    [
      { text: 'Rename Repo', callback_data: 'rp:ed:name' },
      { text: 'Edit Description', callback_data: 'rp:ed:desc' },
    ],
    [
      { text: repo.private ? 'Make Public' : 'Make Private', callback_data: 'rp:ed:vis' },
      { text: repo.archived ? 'Unarchive Repo' : 'Archive Repo', callback_data: 'rp:ed:arch' },
    ],
    [{ text: 'Edit Topics', callback_data: 'rp:ed:top' }],
    [{ text: '← Back to Repo', callback_data: 'rp:v:cur' }],
  ];

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderRepoFiles(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  folderPath: string,
  branch: string,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  const state = await getChatState(env.BOT_KV, userId);
  const fullName = state.repoMap?.cur;
  if (!active || !fullName) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const res = await getRepoContents(active.token, fullName, folderPath, branch);
  if (res.kind === 'file') {
    const file = res.file;
    const rawPreview = file.decodedText ?? '[Binary or large file cannot be previewed as UTF-8 text]';
    const clipped =
      rawPreview.length > 2600 ? `${rawPreview.slice(0, 2600)}\n\n... (truncated)` : rawPreview;

    await patchChatState(env.BOT_KV, userId, {
      mode: 'idle',
      currentBranch: branch,
      pendingFileEdit: { path: file.path, sha: file.sha, branch },
    });

    const text = [
      `<b>${escapeHtml(fullName)}</b> · <code>${escapeHtml(branch)}</code>`,
      `File: <code>${escapeHtml(file.path)}</code> (${formatBytes(file.size)})`,
      '',
      `<blockquote><code>${escapeHtml(clipped)}</code></blockquote>`,
    ].join('\n');

    const keyboard: InlineKeyboardButton[][] = [
      ...(file.decodedText !== null
        ? [
            [
              { text: 'Edit File Content', callback_data: 'fl:ed' },
              { text: 'Delete File', callback_data: 'fl:del' },
            ],
          ]
        : [[{ text: 'Delete File', callback_data: 'fl:del' }]]),
      [
        { text: '← Back to Folder', callback_data: 'fl:bk' },
        { text: 'Open on GitHub', url: file.html_url },
      ],
    ];

    if (editMessageId) {
      await tg.editMessageText(chatId, editMessageId, text, {
        reply_markup: { inline_keyboard: keyboard },
      });
    } else {
      await tg.sendMessage(chatId, text, {
        reply_markup: { inline_keyboard: keyboard },
      });
    }
    return;
  }

  const fileMap: Record<string, { path: string; type: 'file' | 'dir'; sha: string }> = {};
  const keyboard: InlineKeyboardButton[][] = [];

  res.items.slice(0, 14).forEach((item, idx) => {
    const key = `f${idx}`;
    fileMap[key] = {
      path: item.path,
      type: item.type === 'dir' ? 'dir' : 'file',
      sha: item.sha,
    };
    const icon = item.type === 'dir' ? '📁' : '📄';
    const meta = item.type === 'dir' ? '/' : ` · ${formatBytes(item.size)}`;
    keyboard.push([
      {
        text: `${icon} ${item.name}${meta}`.slice(0, 48),
        callback_data: `fl:o:${key}`,
      },
    ]);
  });

  await patchChatState(env.BOT_KV, userId, {
    mode: 'idle',
    currentPath: folderPath,
    currentBranch: branch,
    fileMap,
  });

  const navRow: InlineKeyboardButton[] = [];
  if (folderPath) {
    navRow.push({ text: '↑ Parent Folder', callback_data: 'fl:up' });
  }
  navRow.push({ text: '+ New File', callback_data: 'fl:new' });
  keyboard.push(navRow);
  keyboard.push([{ text: '← Back to Repo', callback_data: 'rp:v:cur' }]);

  const text = [
    `<b>Files · ${escapeHtml(fullName)}</b>`,
    `Branch: <code>${escapeHtml(branch)}</code> · Path: <code>/${escapeHtml(folderPath)}</code>`,
    res.items.length === 0 ? '\n<i>Directory is empty.</i>' : `\nShowing ${Math.min(res.items.length, 14)} of ${res.items.length} entries:`,
  ].join('\n');

  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderBranchesMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  const state = await getChatState(env.BOT_KV, userId);
  const fullName = state.repoMap?.cur;
  if (!active || !fullName) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const [repo, branches] = await Promise.all([
    getRepository(active.token, fullName),
    listBranches(active.token, fullName),
  ]);
  const curBranch = state.currentBranch || repo.default_branch;
  const branchMap: Record<string, string> = {};
  const keyboard: InlineKeyboardButton[][] = [];

  branches.slice(0, 10).forEach((br, idx) => {
    const key = `b${idx}`;
    branchMap[key] = br.name;
    const isCurrent = br.name === curBranch;
    const isDefault = br.name === repo.default_branch;
    const row: InlineKeyboardButton[] = [
      {
        text: `${isCurrent ? '✓ ' : ''}${br.name}${isDefault ? ' (default)' : ''}`,
        callback_data: `br:sw:${key}`,
      },
    ];
    if (!isDefault && !br.protected) {
      row.push({ text: 'Delete', callback_data: `br:del:${key}` });
    }
    keyboard.push(row);
  });

  keyboard.push([
    { text: '+ New Branch', callback_data: 'br:new' },
    { text: '← Back to Repo', callback_data: 'rp:v:cur' },
  ]);

  await patchChatState(env.BOT_KV, userId, { mode: 'idle', branchMap, currentBranch: curBranch });

  const text = [
    `<b>Branches · ${escapeHtml(fullName)}</b>`,
    `Active browsing branch: <code>${escapeHtml(curBranch)}</code>`,
    `Total branches: <b>${branches.length}</b>`,
  ].join('\n');

  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderCollaboratorsMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  const state = await getChatState(env.BOT_KV, userId);
  const fullName = state.repoMap?.cur;
  if (!active || !fullName) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const collabs = await listCollaborators(active.token, fullName);
  const collabMap: Record<string, string> = {};
  const keyboard: InlineKeyboardButton[][] = [];
  const lines = [`<b>Collaborators · ${escapeHtml(fullName)}</b>`, ''];

  if (collabs.length === 0) {
    lines.push('No collaborators found.');
  } else {
    collabs.slice(0, 10).forEach((c, idx) => {
      const key = `u${idx}`;
      collabMap[key] = c.login;
      const role = c.role_name || (c.permissions?.admin ? 'admin' : 'member');
      lines.push(`• <b>@${escapeHtml(c.login)}</b> · ${escapeHtml(role)}`);
      if (c.login.toLowerCase() !== active.login.toLowerCase()) {
        keyboard.push([{ text: `Remove @${c.login}`, callback_data: `co:rm:${key}` }]);
      }
    });
  }

  keyboard.push([
    { text: '+ Add Collaborator', callback_data: 'co:add' },
    { text: '← Back to Repo', callback_data: 'rp:v:cur' },
  ]);

  await patchChatState(env.BOT_KV, userId, { mode: 'idle', collabMap });

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderCodespacesList(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  fullName?: string,
  editMessageId?: number
): Promise<void> {
  const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
  if (!active) {
    await renderMainMenu(env, tg, chatId, userId, editMessageId);
    return;
  }

  const codespaces = await listCodespaces(active.token, fullName);
  const csMap: Record<string, string> = {};
  const lines: string[] = [
    fullName
      ? `<b>Codespaces · ${escapeHtml(fullName)}</b>`
      : `<b>All Codespaces · @${escapeHtml(active.login)}</b>`,
    '',
  ];
  const keyboard: InlineKeyboardButton[][] = [];

  if (codespaces.length === 0) {
    lines.push('No active or stopped Codespaces found.');
  } else {
    codespaces.slice(0, 8).forEach((cs, idx) => {
      const key = `c${idx}`;
      csMap[key] = cs.name;
      const spec = cs.machine
        ? `${cs.machine.cpus}vCPU / ${Math.round(cs.machine.memory_in_bytes / 1024 ** 3)}GB`
        : 'Standard';
      lines.push(
        `<b>${escapeHtml(cs.display_name || cs.name)}</b> (${escapeHtml(cs.state)})`
      );
      lines.push(
        `   ${escapeHtml(cs.repository.full_name)} · <code>${escapeHtml(cs.git_status.ref)}</code> · ${spec}`
      );

      const actionBtn: InlineKeyboardButton =
        cs.state === 'Available'
          ? { text: `Stop ${cs.display_name || cs.name}`.slice(0, 24), callback_data: `cs:stop:${key}` }
          : { text: `Start ${cs.display_name || cs.name}`.slice(0, 24), callback_data: `cs:start:${key}` };

      keyboard.push([
        { text: 'Open in Browser', url: cs.web_url },
        actionBtn,
      ]);
    });
  }

  await patchChatState(env.BOT_KV, userId, { csMap });

  if (fullName) {
    keyboard.push([
      { text: 'New Codespace', callback_data: 'cs:n:cur' },
      { text: '← Back to Repo', callback_data: 'rp:v:cur' },
    ]);
  } else {
    keyboard.push([
      { text: 'Repositories', callback_data: 'rp:l:all:1' },
      { text: 'Main Menu', callback_data: 'm:home' },
    ]);
  }

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderWebAccessToken(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  user: { id: number; username?: string; first_name: string },
  editMessageId?: number
): Promise<void> {
  const issued = await issueWebAccessToken(env.BOT_KV, {
    userId: user.id,
    username: user.username,
    firstName: user.first_name,
    ttlSeconds: 900,
  });

  const text = [
    '<b>Temporary Website Access Token</b>',
    '',
    `<code>${escapeHtml(issued.token)}</code>`,
    '',
    `• Expires in <b>${issued.ttlMinutes} minutes</b> (single-use)`,
    '• Bound to your Telegram account workspace',
    '• Any previously unused web token has been replaced',
    '',
    'Paste this token into the OctoPilot website sign-in screen to unlock the console.',
  ].join('\n');

  const keyboard: InlineKeyboardButton[][] = [
    [
      { text: 'Regenerate Token', callback_data: 'wt:new' },
      { text: 'Revoke Token', callback_data: 'wt:rev' },
    ],
    [{ text: 'Main Menu', callback_data: 'm:home' }],
  ];

  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

async function renderUsersAdminMenu(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  page = 1,
  editMessageId?: number
): Promise<void> {
  const access = await checkUserAccess(env.BOT_KV, env, userId);
  if (!access.isAdmin) {
    await tg.sendMessage(chatId, 'Only bot admins can manage Telegram user access.');
    return;
  }

  const { config, envAdminIds, envAllowedIds } = access;
  const allAdmins = Array.from(new Set([...envAdminIds, ...config.adminIds]));
  const envOnlyAllowed = envAllowedIds.filter((id) => !allAdmins.includes(id));

  const lines: string[] = [
    '<b>Telegram User Access Control</b>',
    '',
    `Mode: <b>${config.allowMode === 'open' ? 'Open to Any User' : 'Allowlist Only'}</b>`,
    `Admins: <code>${allAdmins.join(', ') || 'none'}</code>`,
  ];

  if (envOnlyAllowed.length > 0) {
    lines.push(`Env Allowlist: <code>${envOnlyAllowed.join(', ')}</code>`);
  }

  const userMap: Record<string, number> = {};
  const reqMap: Record<string, number> = {};
  const keyboard: InlineKeyboardButton[][] = [];

  if (config.pendingRequests.length > 0) {
    lines.push('', `<b>Pending Access Requests (${config.pendingRequests.length}):</b>`);
    config.pendingRequests.slice(0, 4).forEach((req, idx) => {
      const key = `q${idx}`;
      reqMap[key] = req.userId;
      const handle = req.username ? `@${escapeHtml(req.username)}` : escapeHtml(req.firstName);
      lines.push(`• ${handle} — <code>${req.userId}</code>`);
      keyboard.push([
        { text: `✓ Approve ${req.userId}`, callback_data: `usr:ok:${key}` },
        { text: `✕ Dismiss`, callback_data: `usr:no:${key}` },
      ]);
    });
  }

  const PER_PAGE = 5;
  const totalPages = Math.max(1, Math.ceil(config.allowedUsers.length / PER_PAGE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pageUsers = config.allowedUsers.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);

  lines.push('', `<b>Allowed Telegram Users (${config.allowedUsers.length}):</b>`);
  if (config.allowedUsers.length === 0) {
    lines.push('No additional Telegram users added yet.');
  } else {
    pageUsers.forEach((u, idx) => {
      const key = `u${idx}`;
      userMap[key] = u.userId;
      const label = [u.label, u.username ? `@${u.username}` : null].filter(Boolean).join(' · ');
      lines.push(
        `• <code>${u.userId}</code>${label ? ` (${escapeHtml(label)})` : ''}`
      );
      keyboard.push([
        {
          text: `Remove ${u.label || u.userId}`,
          callback_data: `usr:rm:${key}`,
        },
      ]);
    });
  }

  await patchChatState(env.BOT_KV, userId, { mode: 'idle', userMap, reqMap });

  if (totalPages > 1) {
    const nav: InlineKeyboardButton[] = [];
    if (safePage > 1) nav.push({ text: '← Prev', callback_data: `usr:l:${safePage - 1}` });
    nav.push({ text: `${safePage}/${totalPages}`, callback_data: `usr:l:${safePage}` });
    if (safePage < totalPages) nav.push({ text: 'Next →', callback_data: `usr:l:${safePage + 1}` });
    keyboard.push(nav);
  }

  keyboard.push([
    { text: '+ Allow User ID', callback_data: 'usr:add' },
    {
      text: config.allowMode === 'open' ? 'Switch to Allowlist' : 'Allow Anyone',
      callback_data: 'usr:mode',
    },
  ]);
  keyboard.push([{ text: 'Main Menu', callback_data: 'm:home' }]);

  const text = lines.join('\n');
  if (editMessageId) {
    await tg.editMessageText(chatId, editMessageId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  } else {
    await tg.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: keyboard },
    });
  }
}

function formatRestoreSummary(summary: RestoreAccountSummary): string {
  const lines: string[] = [
    `<b>Account Restore Complete</b>`,
    '',
    `Restored: <b>${summary.restored.length}</b> · Failed: <b>${summary.failed.length}</b>`,
  ];

  if (summary.restored.length > 0) {
    lines.push('');
    for (const acc of summary.restored.slice(0, 15)) {
      const activeTag = summary.activeLogin === acc.login ? ' · <b>Active</b>' : '';
      lines.push(
        `🟢 <b>@${escapeHtml(acc.login)}</b>${activeTag} — <code>${escapeHtml(
          formatScopeSummary(acc.scopes)
        )}</code>`
      );
    }
    if (summary.restored.length > 15) {
      lines.push(`… and ${summary.restored.length - 15} more`);
    }
  }

  if (summary.failed.length > 0) {
    lines.push('', '<b>Failed / Skipped:</b>');
    for (const item of summary.failed.slice(0, 8)) {
      lines.push(`• <code>${escapeHtml(item.login)}</code>: ${escapeHtml(item.error)}`);
    }
  }

  return lines.join('\n');
}

async function restoreFromTelegramDocument(
  env: WorkerEnv,
  tg: TelegramClient,
  chatId: number,
  userId: number,
  fileId: string,
  fileName: string,
  fileSize?: number
): Promise<void> {
  if (fileSize && fileSize > 2 * 1024 * 1024) {
    await tg.sendMessage(chatId, 'Backup file is too large (maximum 2 MB).');
    return;
  }

  const progress = await tg.sendMessage(
    chatId,
    `Reading <code>${escapeHtml(fileName)}</code> and verifying saved GitHub tokens...`
  );

  try {
    const { bytes } = await tg.downloadFile(fileId);
    const rawText = new TextDecoder().decode(bytes);
    const summary = await restoreAccountsFromBackupContent(
      env.BOT_KV,
      env.ENCRYPTION_KEY,
      env.TELEGRAM_BOT_TOKEN,
      userId,
      rawText
    );
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });

    const text = formatRestoreSummary(summary);
    const kb: InlineKeyboardButton[][] = [
      [
        { text: 'Browse Repositories', callback_data: 'rp:l:all:1' },
        { text: 'Accounts', callback_data: 'acc:l:1' },
      ],
      [{ text: 'Main Menu', callback_data: 'm:home' }],
    ];

    if (progress.message_id) {
      await tg.editMessageText(chatId, progress.message_id, text, {
        reply_markup: { inline_keyboard: kb },
      });
    } else {
      await tg.sendMessage(chatId, text, { reply_markup: { inline_keyboard: kb } });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Restore failed';
    const failText = `<b>Restore failed:</b>\n<code>${escapeHtml(message)}</code>`;
    if (progress.message_id) {
      await tg.editMessageText(chatId, progress.message_id, failText, {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] },
      });
    } else {
      await tg.sendMessage(chatId, failText);
    }
  }
}

async function handleTextMessage(
  env: WorkerEnv,
  tg: TelegramClient,
  msg: TelegramMessage
): Promise<void> {
  const userId = msg.from?.id;
  if (!userId) return;
  const chatId = msg.chat.id;

  const access = await checkUserAccess(env.BOT_KV, env, userId, true);
  if (!access.isAllowed) {
    await tg.sendMessage(
      chatId,
      [
        '<b>Access Denied</b>',
        '',
        `Your Telegram user ID (<code>${userId}</code>) is not on the approved access list.`,
        'Share this ID with the bot admin, or tap <b>Request Access</b> below.',
      ].join('\n'),
      {
        reply_markup: {
          inline_keyboard: [[{ text: 'Request Access', callback_data: 'usr:req' }]],
        },
      }
    );
    return;
  }

  // Handle Backup JSON or ZIP document upload
  if (msg.document) {
    const fileName = msg.document.file_name || 'archive.zip';
    const lowerName = fileName.toLowerCase();
    const state = await getChatState(env.BOT_KV, userId);

    const isBackupFile =
      lowerName.endsWith('.octobak.json') ||
      lowerName.endsWith('.octobak') ||
      (lowerName.endsWith('.json') && state.mode !== 'awaiting_zip_file');

    if (isBackupFile || (state.mode === 'awaiting_restore' && !lowerName.endsWith('.zip'))) {
      await restoreFromTelegramDocument(
        env,
        tg,
        chatId,
        userId,
        msg.document.file_id,
        fileName,
        msg.document.file_size
      );
      return;
    }

    const isZip =
      lowerName.endsWith('.zip') ||
      msg.document.mime_type === 'application/zip' ||
      msg.document.mime_type === 'application/x-zip-compressed';

    if (!isZip) {
      await tg.sendMessage(
        chatId,
        'Please upload a valid <code>.zip</code> archive for a repository, or an <code>.octobak.json</code> backup file to restore accounts.'
      );
      return;
    }

    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    if (!active) {
      await tg.sendMessage(chatId, 'Add a GitHub account first with /addaccount, or restore with /restore.');
      return;
    }

    let repoName = state.pendingNewRepo?.name;
    let isPrivate = state.pendingNewRepo?.isPrivate ?? true;
    let description = state.pendingNewRepo?.description || '';

    // Also allow direct ZIP upload with caption as repo name (e.g. "my-new-app --public")
    if (!repoName && msg.caption) {
      const parts = msg.caption.trim().split(/\s+/);
      repoName = parts[0];
      if (parts.includes('--public')) isPrivate = false;
      if (parts.includes('--private')) isPrivate = true;
    }

    if (!repoName) {
      const baseName = fileName.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9._-]/g, '-');
      await patchChatState(env.BOT_KV, userId, {
        mode: 'awaiting_new_repo_name',
        pendingNewRepo: {},
      });
      await tg.sendMessage(
        chatId,
        `Send a repository name first (for example: <code>${escapeHtml(baseName)}</code>), or tap /newrepo to configure visibility and description, then send your ZIP file.`
      );
      return;
    }

    if (msg.document.file_size && msg.document.file_size > 20 * 1024 * 1024) {
      await tg.sendMessage(
        chatId,
        'Telegram Bot API limits direct file downloads to 20 MB. Please upload a smaller ZIP archive.'
      );
      return;
    }

    const progress = await tg.sendMessage(
      chatId,
      `Downloading <code>${escapeHtml(fileName)}</code>, extracting files, creating <b>${escapeHtml(repoName)}</b> (${isPrivate ? 'Private' : 'Public'}), and pushing commit to GitHub...`
    );

    try {
      const { bytes } = await tg.downloadFile(msg.document.file_id);
      const result = await createRepoAndUploadZip(active.token, {
        repoName,
        description,
        isPrivate,
        zipBytes: bytes,
      });

      await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingNewRepo: undefined });

      const summary = [
        `<b>Repository created and ZIP uploaded!</b>`,
        '',
        `Repository: <b>${escapeHtml(result.fullName)}</b> (${isPrivate ? 'Private' : 'Public'})`,
        `Branch: <code>${escapeHtml(result.branch)}</code>`,
        `Files committed: <b>${result.fileCount}</b> (${formatBytes(result.totalBytes)})`,
        ...(result.rootStripped
          ? [`Stripped root wrapper folder: <code>${escapeHtml(result.rootStripped)}/</code>`]
          : []),
        ...(result.skippedCount > 0
          ? [`Skipped metadata/unsafe entries: ${result.skippedCount}`]
          : []),
        `Commit: <code>${result.commitSha.slice(0, 7)}</code>`,
      ].join('\n');

      const kb: InlineKeyboardButton[][] = [
        [
          { text: 'Open Repository', url: result.repoUrl },
          { text: 'View Commit', url: result.commitUrl },
        ],
        [{ text: 'Main Menu', callback_data: 'm:home' }],
      ];

      if (progress.message_id) {
        await tg.editMessageText(chatId, progress.message_id, summary, {
          reply_markup: { inline_keyboard: kb },
        });
      } else {
        await tg.sendMessage(chatId, summary, {
          reply_markup: { inline_keyboard: kb },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      await tg.sendMessage(
        chatId,
        `<b>ZIP upload failed:</b>\n<code>${escapeHtml(message)}</code>`
      );
    }
    return;
  }

  const text = (msg.text || '').trim();
  if (!text) return;

  // Handle slash commands first
  const cmd = text.split(/\s+/)[0].toLowerCase().split('@')[0];
  if (cmd === '/start' || cmd === '/menu') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingNewRepo: undefined });
    await renderMainMenu(env, tg, chatId, userId);
    return;
  }

  if (cmd === '/cancel') {
    await patchChatState(env.BOT_KV, userId, {
      mode: 'idle',
      pendingNewRepo: undefined,
      pendingWorkflow: undefined,
    });
    await tg.sendMessage(chatId, 'Operation cancelled.');
    await renderMainMenu(env, tg, chatId, userId);
    return;
  }

  if (cmd === '/help') {
    await tg.sendMessage(
      chatId,
      [
        '<b>OctoPilot Commands & Required Scopes</b>',
        '',
        '/start — Main control dashboard',
        '/accounts — List, switch, or remove GitHub accounts',
        '/addaccount — Connect a GitHub Personal Access Token',
        '/repos — Browse & search repositories',
        '/codespaces — List, start, stop, or create Codespaces',
        '/newrepo — Create repository & upload ZIP archive',
        '/backup — Upload encrypted accounts backup to Telegram',
        '/restore — Restore GitHub accounts from backup or tokens',
        '/webtoken — Generate temporary website access token',
        ...(access.isAdmin ? ['/users — Admin: allow or remove Telegram users'] : []),
        '/cancel — Abort current input flow',
        '',
        '<b>Recommended GitHub Token Scopes (Classic PAT):</b>',
        '• <code>repo</code> — list/create repos and commit extracted ZIP files',
        '• <code>workflow</code> — trigger GitHub Actions workflows',
        '• <code>codespace</code> — list, create, start, and stop Codespaces',
      ].join('\n'),
      { reply_markup: { inline_keyboard: [[{ text: 'Main Menu', callback_data: 'm:home' }]] } }
    );
    return;
  }

  if (cmd === '/backup') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    try {
      const result = await uploadAccountsBackupToTelegram(env, tg, userId);
      if (!result.uploaded) {
        await tg.sendMessage(
          chatId,
          'No GitHub accounts are saved right now. Use /addaccount or /restore first.',
          { reply_markup: { inline_keyboard: [[{ text: 'Main Menu', callback_data: 'm:home' }]] } }
        );
      } else if (chatId !== userId) {
        await tg.sendMessage(
          chatId,
          `Uploaded encrypted backup for <b>${result.count}</b> GitHub account(s) to your private Telegram chat.`
        );
      }
    } catch (err) {
      await tg.sendMessage(
        chatId,
        `Backup upload failed: <code>${escapeHtml(err instanceof Error ? err.message : 'Error')}</code>`
      );
    }
    return;
  }

  if (cmd === '/restore') {
    const repliedDoc = msg.reply_to_message?.document;
    if (repliedDoc) {
      await restoreFromTelegramDocument(
        env,
        tg,
        chatId,
        userId,
        repliedDoc.file_id,
        repliedDoc.file_name || 'backup.octobak.json',
        repliedDoc.file_size
      );
      return;
    }

    await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_restore' });
    await tg.sendMessage(
      chatId,
      [
        '<b>Restore GitHub Accounts</b>',
        '',
        'Choose any of these ways to restore:',
        '1. Send or forward your <code>.octobak.json</code> backup file here',
        '2. Reply <code>/restore</code> directly to a backup file already in this chat',
        '3. Paste one or more GitHub tokens (one per line) to add them all at once',
      ].join('\n'),
      { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
    );
    return;
  }

  if (cmd === '/users') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderUsersAdminMenu(env, tg, chatId, userId, 1);
    return;
  }

  if (cmd === '/webtoken') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderWebAccessToken(env, tg, chatId, {
      id: userId,
      username: msg.from?.username,
      first_name: msg.from?.first_name || 'User',
    });
    return;
  }

  if (cmd === '/accounts') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderAccountsMenu(env, tg, chatId, userId, 1);
    return;
  }

  if (cmd === '/addaccount') {
    await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_token' });
    await tg.sendMessage(
      chatId,
      'Send your GitHub Personal Access Token (<code>ghp_...</code> or <code>github_pat_...</code>).\n\nFor security, your message will be deleted immediately after verification and the token is encrypted with AES-256-GCM before storage.',
      { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
    );
    return;
  }

  if (cmd === '/repos') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderRepoList(env, tg, chatId, userId, 'all', 1);
    return;
  }

  if (cmd === '/codespaces') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderCodespacesList(env, tg, chatId, userId);
    return;
  }

  if (cmd === '/newrepo') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    if (!active) {
      await tg.sendMessage(chatId, 'Add a GitHub account first with /addaccount.');
      return;
    }
    await patchChatState(env.BOT_KV, userId, {
      mode: 'awaiting_new_repo_name',
      pendingNewRepo: {},
    });
    await tg.sendMessage(
      chatId,
      `Creating repository under <b>@${escapeHtml(active.login)}</b>.\n\nStep 1/4: Enter the new repository name (letters, numbers, <code>.</code>, <code>_</code>, <code>-</code>):`,
      { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
    );
    return;
  }

  // Interactive conversation states
  const state = await getChatState(env.BOT_KV, userId);

  if (state.mode === 'awaiting_token') {
    await tg.deleteMessage(chatId, msg.message_id);
    const token = text.trim();
    try {
      const info = await validateGitHubToken(token);
      await upsertGitHubAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId, {
        id: info.id,
        login: info.login,
        name: info.name,
        avatarUrl: info.avatarUrl,
        scopes: info.scopes,
        token,
      });
      await patchChatState(env.BOT_KV, userId, { mode: 'idle' });

      let backupLine = 'Auto-backup is turned off (use /backup anytime).';
      if (await isAutoBackupEnabled(env.BOT_KV, userId)) {
        try {
          const bak = await uploadAccountsBackupToTelegram(env, tg, userId);
          backupLine = bak.uploaded
            ? `Auto-backup uploaded to your private Telegram chat (<code>${escapeHtml(
                bak.fileName || 'backup.octobak.json'
              )}</code>).`
            : 'No accounts to back up.';
        } catch (bakErr) {
          backupLine = `Auto-backup upload failed: <code>${escapeHtml(
            bakErr instanceof Error ? bakErr.message : 'Error'
          )}</code> (use /backup to retry).`;
        }
      }

      await tg.sendMessage(
        chatId,
        [
          `<b>Connected @${escapeHtml(info.login)}</b>` +
            (info.name ? ` (${escapeHtml(info.name)})` : ''),
          `Public repos: <b>${info.publicRepos}</b> · Private repos: <b>${info.privateRepos}</b>`,
          `Detected scopes: <code>${escapeHtml(info.scopes.join(', '))}</code>`,
          '',
          'This account is now active.',
          backupLine,
        ].join('\n'),
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: 'Browse Repositories', callback_data: 'rp:l:all:1' },
                { text: 'Main Menu', callback_data: 'm:home' },
              ],
            ],
          },
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid token';
      await tg.sendMessage(
        chatId,
        `Token validation failed: <code>${escapeHtml(message)}</code>\n\nSend a valid GitHub token or tap Cancel.`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
    }
    return;
  }

  if (state.mode === 'awaiting_account_search') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderAccountsMenu(env, tg, chatId, userId, 1, text);
    return;
  }

  if (state.mode === 'awaiting_repo_search') {
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await renderRepoList(env, tg, chatId, userId, 'all', 1, text);
    return;
  }

  if (state.mode === 'awaiting_new_repo_name') {
    const cleanName = text.trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(cleanName) || cleanName === '.' || cleanName === '..') {
      await tg.sendMessage(
        chatId,
        'Invalid repository name. Use only letters, numbers, <code>.</code>, <code>_</code>, and <code>-</code>.'
      );
      return;
    }
    await patchChatState(env.BOT_KV, userId, {
      mode: 'idle',
      pendingNewRepo: { ...(state.pendingNewRepo || {}), name: cleanName },
    });
    await tg.sendMessage(
      chatId,
      `Repository name: <b>${escapeHtml(cleanName)}</b>\n\nStep 2/4: Choose repository visibility:`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: 'Private', callback_data: 'nr:vis:priv' },
              { text: 'Public', callback_data: 'nr:vis:pub' },
            ],
            [{ text: 'Cancel', callback_data: 'cancel' }],
          ],
        },
      }
    );
    return;
  }

  if (state.mode === 'awaiting_new_repo_desc') {
    await patchChatState(env.BOT_KV, userId, {
      mode: 'awaiting_zip_file',
      pendingNewRepo: { ...(state.pendingNewRepo || {}), description: text },
    });
    await tg.sendMessage(
      chatId,
      `Step 4/4: Send your <code>.zip</code> file now to extract and commit its contents to <b>${escapeHtml(
        state.pendingNewRepo?.name || 'repo'
      )}</b>, or create an empty repository.`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Create Empty Repo (No ZIP)', callback_data: 'nr:empty' }],
            [{ text: 'Cancel', callback_data: 'cancel' }],
          ],
        },
      }
    );
    return;
  }

  if (state.mode === 'awaiting_workflow_inputs' && state.pendingWorkflow) {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    if (!active) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const parsedInputs: Record<string, string> = {};
    for (const spec of state.pendingWorkflow.inputs) {
      if (spec.default !== undefined) parsedInputs[spec.name] = spec.default;
    }
    for (const line of text.split(/\r?\n/)) {
      const eq = line.indexOf('=');
      if (eq > 0) {
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim();
        if (k) parsedInputs[k] = v;
      }
    }

    try {
      await dispatchWorkflow(
        active.token,
        state.pendingWorkflow.fullName,
        state.pendingWorkflow.workflowId,
        state.pendingWorkflow.ref,
        parsedInputs
      );
      const repoUrl = `https://github.com/${state.pendingWorkflow.fullName}/actions`;
      const wfName = state.pendingWorkflow.workflowName;
      const ref = state.pendingWorkflow.ref;
      await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingWorkflow: undefined });
      await tg.sendMessage(
        chatId,
        `<b>Workflow dispatched!</b>\n\nWorkflow: <b>${escapeHtml(wfName)}</b>\nBranch: <code>${escapeHtml(ref)}</code>`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'View Actions Runs', url: repoUrl }],
              [{ text: '← Back to Repo', callback_data: 'rp:v:cur' }],
            ],
          },
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Dispatch failed';
      await tg.sendMessage(
        chatId,
        `Workflow dispatch failed: <code>${escapeHtml(message)}</code>`
      );
    }
    return;
  }

  if (state.mode === 'awaiting_profile_edit') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    if (!active) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const updates: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const eq = line.indexOf('=');
      if (eq > 0) {
        const k = line.slice(0, eq).trim().toLowerCase();
        const v = line.slice(eq + 1).trim();
        if (['name', 'bio', 'company', 'location', 'blog'].includes(k)) {
          updates[k] = v;
        }
      }
    }
    if (Object.keys(updates).length === 0) {
      await tg.sendMessage(
        chatId,
        'Send one or more lines like:\n<code>name=Your Name</code>\n<code>bio=Building with OctoPilot</code>\n<code>location=Remote</code>'
      );
      return;
    }
    const updated = await updateUserProfile(active.token, updates);
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await tg.sendMessage(
      chatId,
      `<b>GitHub Profile Updated</b>\n\n<b>@${escapeHtml(updated.login)}</b>\nName: ${escapeHtml(
        updated.name || '—'
      )}\nBio: ${escapeHtml(updated.bio || '—')}`,
      { reply_markup: { inline_keyboard: [[{ text: 'Accounts', callback_data: 'acc:l:1' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_repo_edit_name') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const newName = text.trim();
    const updated = await updateRepository(active.token, fullName, { name: newName });
    await patchChatState(env.BOT_KV, userId, {
      mode: 'idle',
      repoMap: { ...(state.repoMap || {}), cur: updated.full_name },
    });
    await tg.sendMessage(
      chatId,
      `Repository renamed to <b>${escapeHtml(updated.full_name)}</b>.`,
      { reply_markup: { inline_keyboard: [[{ text: 'View Repository', callback_data: 'rp:v:cur' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_repo_edit_desc') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    await updateRepository(active.token, fullName, { description: text === '-' ? '' : text });
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await tg.sendMessage(chatId, `Updated description for <b>${escapeHtml(fullName)}</b>.`, {
      reply_markup: { inline_keyboard: [[{ text: '← Back to Edit', callback_data: 'rp:ed:cur' }]] },
    });
    return;
  }

  if (state.mode === 'awaiting_repo_edit_topics') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const topics = text === '-' ? [] : text.split(',').map((t) => t.trim()).filter(Boolean);
    const saved = await replaceRepoTopics(active.token, fullName, topics);
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await tg.sendMessage(
      chatId,
      `Updated topics for <b>${escapeHtml(fullName)}</b>: <code>${escapeHtml(
        saved.join(', ') || 'none'
      )}</code>`,
      { reply_markup: { inline_keyboard: [[{ text: '← Back to Edit', callback_data: 'rp:ed:cur' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_repo_delete_confirm') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.pendingDeleteRepo || state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const expectedRepo = fullName.split('/')[1] || fullName;
    if (text.trim() !== expectedRepo && text.trim() !== fullName) {
      await tg.sendMessage(
        chatId,
        `Confirmation mismatch. Type <code>${escapeHtml(expectedRepo)}</code> to permanently delete, or tap Cancel.`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'rp:v:cur' }]] } }
      );
      return;
    }
    await deleteRepository(active.token, fullName);
    await patchChatState(env.BOT_KV, userId, {
      mode: 'idle',
      pendingDeleteRepo: undefined,
      repoMap: undefined,
    });
    await tg.sendMessage(
      chatId,
      `<b>Repository Deleted</b>\n\n<code>${escapeHtml(fullName)}</code> has been permanently deleted.`,
      { reply_markup: { inline_keyboard: [[{ text: 'Repositories', callback_data: 'rp:l:all:1' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_branch_name') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const fromBranch = state.currentBranch || 'main';
    await createBranch(active.token, fullName, text.trim(), fromBranch);
    await patchChatState(env.BOT_KV, userId, { mode: 'idle', currentBranch: text.trim() });
    await tg.sendMessage(
      chatId,
      `Created branch <code>${escapeHtml(text.trim())}</code> from <code>${escapeHtml(fromBranch)}</code>.`,
      { reply_markup: { inline_keyboard: [[{ text: 'View Branches', callback_data: 'br:l:cur' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_file_path') {
    const cleanPath = text.trim().replace(/^\/+/, '');
    const branch = state.currentBranch || 'main';
    await patchChatState(env.BOT_KV, userId, {
      mode: 'awaiting_file_content',
      pendingFileEdit: { path: cleanPath, branch },
    });
    await tg.sendMessage(
      chatId,
      `Path: <code>${escapeHtml(cleanPath)}</code> (branch <code>${escapeHtml(
        branch
      )}</code>)\n\nNow send the file content as your next message:`,
      { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'fl:bk' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_file_content' && state.pendingFileEdit) {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const pending = state.pendingFileEdit;
    const result = await upsertRepoFile(active.token, fullName, {
      path: pending.path,
      content: text,
      message: pending.sha ? `Update ${pending.path}` : `Create ${pending.path}`,
      branch: pending.branch,
      sha: pending.sha,
    });
    await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingFileEdit: undefined });
    await tg.sendMessage(
      chatId,
      `<b>File Committed</b>\n\n<code>${escapeHtml(pending.path)}</code> on <code>${escapeHtml(
        pending.branch
      )}</code>\nCommit: <code>${result.commitSha.slice(0, 7)}</code>`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Open File on GitHub', url: result.htmlUrl }],
            [{ text: '← Back to Files', callback_data: 'fl:bk' }],
          ],
        },
      }
    );
    return;
  }

  if (state.mode === 'awaiting_collab_username') {
    const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
    const fullName = state.repoMap?.cur;
    if (!active || !fullName) {
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    await addCollaborator(active.token, fullName, text.trim(), 'push');
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await tg.sendMessage(
      chatId,
      `Invited <b>@${escapeHtml(text.trim())}</b> as collaborator on <b>${escapeHtml(fullName)}</b>.`,
      { reply_markup: { inline_keyboard: [[{ text: 'Collaborators', callback_data: 'co:l:cur' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_allow_user_id') {
    if (!access.isAdmin) {
      await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
      await renderMainMenu(env, tg, chatId, userId);
      return;
    }
    const parts = text.trim().split(/\s+/);
    const rawId = parts[0] || '';
    const label = parts.slice(1).join(' ').trim();
    if (!/^\d{3,20}$/.test(rawId)) {
      await tg.sendMessage(
        chatId,
        'Send a valid numeric Telegram User ID (and optional label), e.g.:\n<code>123456789 Alex</code>',
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'usr:l:1' }]] } }
      );
      return;
    }
    const targetId = Number(rawId);
    await allowTelegramUser(env.BOT_KV, {
      userId: targetId,
      label: label || undefined,
      addedBy: userId,
    });
    await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
    await tg.sendMessage(
      chatId,
      `<b>User Allowed</b>\n\nTelegram user <code>${targetId}</code>${
        label ? ` (${escapeHtml(label)})` : ''
      } can now use this bot and generate web access tokens.`,
      { reply_markup: { inline_keyboard: [[{ text: 'Manage Users', callback_data: 'usr:l:1' }]] } }
    );
    return;
  }

  if (state.mode === 'awaiting_restore') {
    await tg.deleteMessage(chatId, msg.message_id);
    try {
      const summary = looksLikeBackupJson(text)
        ? await restoreAccountsFromBackupContent(
            env.BOT_KV,
            env.ENCRYPTION_KEY,
            env.TELEGRAM_BOT_TOKEN,
            userId,
            text
          )
        : await restoreAccountsFromTokenLines(
            env.BOT_KV,
            env.ENCRYPTION_KEY,
            userId,
            text
          );
      await patchChatState(env.BOT_KV, userId, { mode: 'idle' });
      await tg.sendMessage(chatId, formatRestoreSummary(summary), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: 'Browse Repositories', callback_data: 'rp:l:all:1' },
              { text: 'Accounts', callback_data: 'acc:l:1' },
            ],
            [{ text: 'Main Menu', callback_data: 'm:home' }],
          ],
        },
      });
    } catch (err) {
      await tg.sendMessage(
        chatId,
        `Restore failed: <code>${escapeHtml(
          err instanceof Error ? err.message : 'Invalid backup or tokens'
        )}</code>\n\nSend a valid <code>.octobak.json</code> file, paste tokens (one per line), or tap Cancel.`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
    }
    return;
  }

  await renderMainMenu(env, tg, chatId, userId);
}

async function handleCallbackQuery(
  env: WorkerEnv,
  tg: TelegramClient,
  cq: TelegramCallbackQuery
): Promise<void> {
  const userId = cq.from.id;
  const chatId = cq.message?.chat.id;
  const msgId = cq.message?.message_id;
  const data = cq.data || '';

  if (!chatId) {
    await tg.answerCallbackQuery(cq.id);
    return;
  }

  if (data === 'usr:req') {
    const check = await checkUserAccess(env.BOT_KV, env, userId, false);
    if (check.isAllowed) {
      await tg.answerCallbackQuery(cq.id, 'You already have access!');
      await renderMainMenu(env, tg, chatId, userId, msgId);
      return;
    }
    const { added } = await submitAccessRequest(env.BOT_KV, {
      userId,
      username: cq.from.username,
      firstName: cq.from.first_name || 'User',
    });
    await tg.answerCallbackQuery(
      cq.id,
      added ? 'Access request sent to admin.' : 'Request already pending.'
    );
    if (msgId) {
      await tg.editMessageText(
        chatId,
        msgId,
        `<b>Access Requested</b>\n\nYour Telegram ID <code>${userId}</code> has been queued for admin approval.`
      );
    }
    return;
  }

  const access = await checkUserAccess(env.BOT_KV, env, userId, true);
  if (!access.isAllowed) {
    await tg.answerCallbackQuery(cq.id, `Unauthorized ID (${userId}). Tap Request Access.`, true);
    return;
  }

  try {
    if (data === 'm:home') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingNewRepo: undefined });
      await renderMainMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'cancel') {
      await tg.answerCallbackQuery(cq.id, 'Cancelled');
      await patchChatState(env.BOT_KV, userId, {
        mode: 'idle',
        pendingNewRepo: undefined,
        pendingWorkflow: undefined,
      });
      await renderMainMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'wt:new') {
      await tg.answerCallbackQuery(cq.id, 'Generated temporary access token');
      await renderWebAccessToken(env, tg, chatId, cq.from, msgId);
      return;
    }

    if (data === 'wt:rev') {
      const revoked = await revokeWebAccessToken(env.BOT_KV, userId);
      await tg.answerCallbackQuery(
        cq.id,
        revoked ? 'Web access token revoked' : 'No active unused token'
      );
      await tg.editMessageText(
        chatId,
        msgId!,
        '<b>Web Access Token Revoked</b>\n\nAny unused temporary website token has been invalidated. Generate a new token whenever you need to sign in.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Generate New Token', callback_data: 'wt:new' }],
              [{ text: 'Main Menu', callback_data: 'm:home' }],
            ],
          },
        }
      );
      return;
    }

    // Admin: Telegram User Access Management
    if (data.startsWith('usr:')) {
      if (!access.isAdmin) {
        await tg.answerCallbackQuery(cq.id, 'Admin permission required.', true);
        return;
      }

      if (data.startsWith('usr:l:')) {
        const page = Math.max(1, parseInt(data.slice('usr:l:'.length) || '1', 10) || 1);
        await tg.answerCallbackQuery(cq.id);
        await renderUsersAdminMenu(env, tg, chatId, userId, page, msgId);
        return;
      }

      if (data === 'usr:add') {
        await tg.answerCallbackQuery(cq.id);
        await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_allow_user_id' });
        await tg.sendMessage(
          chatId,
          'Send the numeric Telegram User ID to allow (optionally followed by a name/label):\n\nExample: <code>123456789 Teammate</code>',
          { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'usr:l:1' }]] } }
        );
        return;
      }

      if (data === 'usr:mode') {
        const nextMode = access.config.allowMode === 'open' ? 'allowlist' : 'open';
        await setBotAccessMode(env.BOT_KV, nextMode);
        await tg.answerCallbackQuery(
          cq.id,
          nextMode === 'open' ? 'Mode: Open to any Telegram user' : 'Mode: Allowlist only'
        );
        await renderUsersAdminMenu(env, tg, chatId, userId, 1, msgId);
        return;
      }

      if (data.startsWith('usr:rm:')) {
        const key = data.slice('usr:rm:'.length);
        const state = await getChatState(env.BOT_KV, userId);
        const targetId = state.userMap?.[key];
        if (!targetId) {
          await tg.answerCallbackQuery(cq.id, 'Session expired', true);
          return;
        }
        await removeAllowedTelegramUser(env.BOT_KV, targetId);
        await revokeWebAccessToken(env.BOT_KV, targetId);
        await tg.answerCallbackQuery(cq.id, `Removed ${targetId}`);
        await renderUsersAdminMenu(env, tg, chatId, userId, 1, msgId);
        return;
      }

      if (data.startsWith('usr:ok:') || data.startsWith('usr:no:')) {
        const approve = data.startsWith('usr:ok:');
        const key = data.slice('usr:ok:'.length);
        const state = await getChatState(env.BOT_KV, userId);
        const targetId = state.reqMap?.[key];
        if (!targetId) {
          await tg.answerCallbackQuery(cq.id, 'Session expired', true);
          return;
        }
        if (approve) {
          await allowTelegramUser(env.BOT_KV, { userId: targetId, addedBy: userId });
          await tg.answerCallbackQuery(cq.id, `Approved ${targetId}`);
        } else {
          await dismissAccessRequest(env.BOT_KV, targetId);
          await tg.answerCallbackQuery(cq.id, `Dismissed ${targetId}`);
        }
        await renderUsersAdminMenu(env, tg, chatId, userId, 1, msgId);
        return;
      }
    }

    if (data === 'm:help') {
      await tg.answerCallbackQuery(cq.id);
      await tg.editMessageText(
        chatId,
        msgId!,
        [
          '<b>Required GitHub Token Scopes</b>',
          '',
          'Create a Classic Personal Access Token at GitHub Settings → Developer settings → Personal access tokens with:',
          '• <code>repo</code> (repos & ZIP commits)',
          '• <code>workflow</code> (GitHub Actions dispatch)',
          '• <code>codespace</code> (Codespaces management)',
        ].join('\n'),
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Add GitHub Account', callback_data: 'acc:add' }],
              [{ text: '← Back', callback_data: 'm:home' }],
            ],
          },
        }
      );
      return;
    }

    // Accounts
    if (data === 'acc:list' || data.startsWith('acc:l:')) {
      const page = data.startsWith('acc:l:')
        ? Math.max(1, parseInt(data.slice('acc:l:'.length) || '1', 10) || 1)
        : 1;
      await tg.answerCallbackQuery(cq.id);
      await renderAccountsMenu(env, tg, chatId, userId, page, undefined, msgId);
      return;
    }

    if (data === 'acc:search') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_account_search' });
      await tg.sendMessage(chatId, 'Send a username or name to filter your saved GitHub accounts:', {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] },
      });
      return;
    }

    if (data === 'acc:add') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_token' });
      await tg.sendMessage(
        chatId,
        'Paste your GitHub Personal Access Token (<code>ghp_...</code> or <code>github_pat_...</code>).\n\nYour message will be auto-deleted after verification.',
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
      return;
    }

    if (data === 'acc:bak') {
      const res = await uploadAccountsBackupToTelegram(env, tg, userId);
      await tg.answerCallbackQuery(
        cq.id,
        res.uploaded
          ? `Backup uploaded (${res.count} accounts)`
          : 'No GitHub accounts to back up'
      );
      return;
    }

    if (data === 'acc:abak') {
      const current = await isAutoBackupEnabled(env.BOT_KV, userId);
      const next = await setAutoBackupEnabled(env.BOT_KV, userId, !current);
      await tg.answerCallbackQuery(
        cq.id,
        next ? 'Auto-Backup enabled' : 'Auto-Backup paused'
      );
      await renderAccountsMenu(env, tg, chatId, userId, 1, undefined, msgId);
      return;
    }

    if (data === 'acc:rst') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_restore' });
      await tg.sendMessage(
        chatId,
        [
          '<b>Restore GitHub Accounts</b>',
          '',
          'Choose any of these ways to restore:',
          '1. Send or forward your <code>.octobak.json</code> backup file here',
          '2. Reply <code>/restore</code> directly to a backup file already in this chat',
          '3. Paste one or more GitHub tokens (one per line) to add them all at once',
        ].join('\n'),
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
      return;
    }

    if (data.startsWith('acc:sw:')) {
      const [, , keyOrLogin, pageRaw] = data.split(':');
      const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
      const state = await getChatState(env.BOT_KV, userId);
      const login = state.accMap?.[keyOrLogin] || keyOrLogin;
      const switched = await setActiveAccount(env.BOT_KV, userId, login);
      await tg.answerCallbackQuery(
        cq.id,
        switched ? `Switched to @${switched.login}` : 'Account not found'
      );
      await renderAccountsMenu(env, tg, chatId, userId, page, undefined, msgId);
      return;
    }

    if (data.startsWith('acc:in:')) {
      const [, , accKey, pageRaw] = data.split(':');
      const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
      await tg.answerCallbackQuery(cq.id);
      await renderAccountDetail(env, tg, chatId, userId, accKey, page, false, msgId);
      return;
    }

    if (data.startsWith('acc:rm:')) {
      const [, , accKey, pageRaw] = data.split(':');
      const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
      await tg.answerCallbackQuery(cq.id);
      await renderAccountDetail(env, tg, chatId, userId, accKey, page, true, msgId);
      return;
    }

    if (data.startsWith('acc:rmy:')) {
      const [, , accKey, pageRaw] = data.split(':');
      const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
      const state = await getChatState(env.BOT_KV, userId);
      const login = state.accMap?.[accKey];
      if (!login) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await removeGitHubAccount(env.BOT_KV, userId, login);
      await tg.answerCallbackQuery(cq.id, `Removed @${login}`);
      await renderAccountsMenu(env, tg, chatId, userId, page, undefined, msgId);
      return;
    }

    if (data.startsWith('acc:prof:')) {
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      if (!active) {
        await tg.answerCallbackQuery(cq.id, 'No active account', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      const profile = await getUserProfile(active.token);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_profile_edit' });
      await tg.sendMessage(
        chatId,
        [
          `<b>Edit Profile · @${escapeHtml(profile.login)}</b>`,
          '',
          `Name: ${escapeHtml(profile.name || '—')}`,
          `Bio: ${escapeHtml(profile.bio || '—')}`,
          `Company: ${escapeHtml(profile.company || '—')}`,
          `Location: ${escapeHtml(profile.location || '—')}`,
          `Blog: ${escapeHtml(profile.blog || '—')}`,
          '',
          'Send updates as <code>key=value</code> lines (supported: <code>name</code>, <code>bio</code>, <code>company</code>, <code>location</code>, <code>blog</code>):',
        ].join('\n'),
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
      return;
    }

    // Repo Edit & Delete
    if (data === 'rp:ed:cur') {
      await tg.answerCallbackQuery(cq.id);
      await renderRepoEditMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'rp:ed:name') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_repo_edit_name' });
      await tg.sendMessage(chatId, 'Send the new repository name:', {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'rp:ed:cur' }]] },
      });
      return;
    }

    if (data === 'rp:ed:desc') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_repo_edit_desc' });
      await tg.sendMessage(chatId, 'Send the new description (or <code>-</code> to clear):', {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'rp:ed:cur' }]] },
      });
      return;
    }

    if (data === 'rp:ed:top') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_repo_edit_topics' });
      await tg.sendMessage(
        chatId,
        'Send comma-separated topics (e.g. <code>telegram, cloudflare, bot</code> or <code>-</code> to clear):',
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'rp:ed:cur' }]] } }
      );
      return;
    }

    if (data === 'rp:ed:vis' || data === 'rp:ed:arch') {
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      if (!active || !fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      const repo = await getRepository(active.token, fullName);
      if (data === 'rp:ed:vis') {
        await updateRepository(active.token, fullName, { private: !repo.private });
        await tg.answerCallbackQuery(cq.id, repo.private ? 'Changed to Public' : 'Changed to Private');
      } else {
        await updateRepository(active.token, fullName, { archived: !repo.archived });
        await tg.answerCallbackQuery(cq.id, repo.archived ? 'Unarchived repository' : 'Archived repository');
      }
      await renderRepoEditMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'rp:del:cur') {
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      if (!fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      const shortRepo = fullName.split('/')[1] || fullName;
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, {
        mode: 'awaiting_repo_delete_confirm',
        pendingDeleteRepo: fullName,
      });
      await tg.sendMessage(
        chatId,
        `<b>Confirm Permanent Deletion</b>\n\nType <code>${escapeHtml(
          shortRepo
        )}</code> to permanently delete <b>${escapeHtml(fullName)}</b>.`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'rp:v:cur' }]] } }
      );
      return;
    }

    // Files browser & editor
    if (data === 'fl:l:cur' || data === 'fl:bk') {
      const state = await getChatState(env.BOT_KV, userId);
      const branch = state.currentBranch || 'main';
      const folderPath = data === 'fl:bk' ? state.currentPath || '' : '';
      await tg.answerCallbackQuery(cq.id);
      await renderRepoFiles(env, tg, chatId, userId, folderPath, branch, msgId);
      return;
    }

    if (data === 'fl:up') {
      const state = await getChatState(env.BOT_KV, userId);
      const curPath = state.currentPath || '';
      const parts = curPath.split('/').filter(Boolean);
      parts.pop();
      await tg.answerCallbackQuery(cq.id);
      await renderRepoFiles(env, tg, chatId, userId, parts.join('/'), state.currentBranch || 'main', msgId);
      return;
    }

    if (data.startsWith('fl:o:')) {
      const key = data.slice('fl:o:'.length);
      const state = await getChatState(env.BOT_KV, userId);
      const item = state.fileMap?.[key];
      if (!item) {
        await tg.answerCallbackQuery(cq.id, 'Menu expired', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      await renderRepoFiles(env, tg, chatId, userId, item.path, state.currentBranch || 'main', msgId);
      return;
    }

    if (data === 'fl:new') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_file_path' });
      await tg.sendMessage(
        chatId,
        'Send the new file path (e.g. <code>README.md</code> or <code>src/config.ts</code>):',
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'fl:bk' }]] } }
      );
      return;
    }

    if (data === 'fl:ed') {
      const state = await getChatState(env.BOT_KV, userId);
      if (!state.pendingFileEdit) {
        await tg.answerCallbackQuery(cq.id, 'Select a file first', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_file_content' });
      await tg.sendMessage(
        chatId,
        `Send the new text content for <code>${escapeHtml(state.pendingFileEdit.path)}</code>:`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'fl:bk' }]] } }
      );
      return;
    }

    if (data === 'fl:del') {
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      const pending = state.pendingFileEdit;
      if (!active || !fullName || !pending || !pending.sha) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await deleteRepoFile(active.token, fullName, {
        path: pending.path,
        message: `Delete ${pending.path}`,
        branch: pending.branch,
        sha: pending.sha,
      });
      await tg.answerCallbackQuery(cq.id, `Deleted ${pending.path}`);
      await renderRepoFiles(env, tg, chatId, userId, state.currentPath || '', pending.branch, msgId);
      return;
    }

    // Branches
    if (data === 'br:l:cur') {
      await tg.answerCallbackQuery(cq.id);
      await renderBranchesMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data.startsWith('br:sw:')) {
      const key = data.slice('br:sw:'.length);
      const state = await getChatState(env.BOT_KV, userId);
      const branch = state.branchMap?.[key];
      if (!branch) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await patchChatState(env.BOT_KV, userId, { currentBranch: branch });
      await tg.answerCallbackQuery(cq.id, `Branch: ${branch}`);
      await renderBranchesMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'br:new') {
      const state = await getChatState(env.BOT_KV, userId);
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_branch_name' });
      await tg.sendMessage(
        chatId,
        `Send the new branch name (will branch from <code>${escapeHtml(
          state.currentBranch || 'main'
        )}</code>):`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'br:l:cur' }]] } }
      );
      return;
    }

    if (data.startsWith('br:del:')) {
      const key = data.slice('br:del:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      const branch = state.branchMap?.[key];
      if (!active || !fullName || !branch) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await deleteBranch(active.token, fullName, branch);
      await tg.answerCallbackQuery(cq.id, `Deleted branch ${branch}`);
      await renderBranchesMenu(env, tg, chatId, userId, msgId);
      return;
    }

    // Collaborators
    if (data === 'co:l:cur') {
      await tg.answerCallbackQuery(cq.id);
      await renderCollaboratorsMenu(env, tg, chatId, userId, msgId);
      return;
    }

    if (data === 'co:add') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_collab_username' });
      await tg.sendMessage(chatId, 'Send the GitHub username to invite as a collaborator:', {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'co:l:cur' }]] },
      });
      return;
    }

    if (data.startsWith('co:rm:')) {
      const key = data.slice('co:rm:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      const username = state.collabMap?.[key];
      if (!active || !fullName || !username) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await removeCollaborator(active.token, fullName, username);
      await tg.answerCallbackQuery(cq.id, `Removed @${username}`);
      await renderCollaboratorsMenu(env, tg, chatId, userId, msgId);
      return;
    }

    // Repositories
    if (data.startsWith('rp:l:')) {
      const [, , visRaw, pageRaw] = data.split(':');
      const vis = (visRaw === 'private' || visRaw === 'public' ? visRaw : 'all') as
        | 'all'
        | 'private'
        | 'public';
      const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
      await tg.answerCallbackQuery(cq.id);
      await renderRepoList(env, tg, chatId, userId, vis, page, undefined, msgId);
      return;
    }

    if (data === 'rp:search') {
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, { mode: 'awaiting_repo_search' });
      await tg.sendMessage(chatId, 'Send a keyword to search your repositories:', {
        reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] },
      });
      return;
    }

    if (data.startsWith('rp:v:')) {
      const key = data.slice('rp:v:'.length);
      await tg.answerCallbackQuery(cq.id);
      await renderRepoDetails(env, tg, chatId, userId, key, msgId);
      return;
    }

    // Workflows
    if (data.startsWith('wf:l:')) {
      const repoKey = data.slice('wf:l:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.[repoKey];
      if (!active || !fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }

      await tg.answerCallbackQuery(cq.id);
      const workflows = await listWorkflows(active.token, fullName);
      const wfMap: Record<string, { id: number; name: string; path: string }> = {};
      const keyboard: InlineKeyboardButton[][] = [];

      workflows.slice(0, 12).forEach((wf, idx) => {
        const key = `w${idx}`;
        wfMap[key] = { id: wf.id, name: wf.name, path: wf.path };
        keyboard.push([{ text: wf.name, callback_data: `wf:s:${key}` }]);
      });
      keyboard.push([{ text: '← Back to Repo', callback_data: 'rp:v:cur' }]);

      await patchChatState(env.BOT_KV, userId, { wfMap });

      const text =
        workflows.length === 0
          ? `<b>${escapeHtml(fullName)}</b>\n\nNo active GitHub Actions workflows found.`
          : `<b>Workflows · ${escapeHtml(fullName)}</b>\n\nSelect a workflow to dispatch:`;

      await tg.editMessageText(chatId, msgId!, text, {
        reply_markup: { inline_keyboard: keyboard },
      });
      return;
    }

    if (data.startsWith('wf:r:')) {
      const repoKey = data.slice('wf:r:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.[repoKey];
      if (!active || !fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      const runs = await listWorkflowRuns(active.token, fullName, 6);
      const lines = [`<b>Recent Workflow Runs · ${escapeHtml(fullName)}</b>`, ''];
      if (runs.length === 0) {
        lines.push('No workflow runs found.');
      } else {
        for (const run of runs) {
          const outcome = run.conclusion || run.status;
          lines.push(
            `#${run.run_number} <b>${escapeHtml(run.name || 'Workflow')}</b> — ${escapeHtml(outcome)}`
          );
          lines.push(
            `   Branch: <code>${escapeHtml(run.head_branch || 'n/a')}</code> · ${formatShortDate(run.created_at)}`
          );
        }
      }
      await tg.editMessageText(chatId, msgId!, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Open Actions on GitHub', url: `https://github.com/${fullName}/actions` }],
            [{ text: '← Back to Repo', callback_data: 'rp:v:cur' }],
          ],
        },
      });
      return;
    }

    if (data.startsWith('wf:s:')) {
      const wfKey = data.slice('wf:s:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      const wf = state.wfMap?.[wfKey];
      if (!active || !fullName || !wf) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }

      await tg.answerCallbackQuery(cq.id);
      const repo = await getRepository(active.token, fullName);
      const ref = repo.default_branch;
      const inputs = await getWorkflowInputs(active.token, fullName, wf.path, ref);

      if (inputs.length === 0) {
        await tg.editMessageText(
          chatId,
          msgId!,
          `<b>Dispatch Workflow</b>\n\nRepo: <b>${escapeHtml(fullName)}</b>\nWorkflow: <b>${escapeHtml(wf.name)}</b>\nFile: <code>${escapeHtml(wf.path)}</code>\nBranch: <code>${escapeHtml(ref)}</code>`,
          {
            reply_markup: {
              inline_keyboard: [
                [{ text: `Run on ${ref}`, callback_data: `wf:g:${wfKey}` }],
                [{ text: '← Workflows', callback_data: 'wf:l:cur' }],
              ],
            },
          }
        );
      } else {
        await patchChatState(env.BOT_KV, userId, {
          mode: 'awaiting_workflow_inputs',
          pendingWorkflow: {
            fullName,
            workflowId: wf.id,
            workflowName: wf.name,
            ref,
            inputs,
          },
        });
        const inputLines = inputs.map((inp) => {
          const def = inp.default !== undefined ? ` (default: <code>${escapeHtml(inp.default)}</code>)` : '';
          const req = inp.required ? ' [required]' : '';
          return `• <code>${escapeHtml(inp.name)}</code>${req}${def}${inp.description ? ` — ${escapeHtml(inp.description)}` : ''}`;
        });
        await tg.editMessageText(
          chatId,
          msgId!,
          [
            `<b>Workflow Inputs · ${escapeHtml(wf.name)}</b>`,
            `Branch: <code>${escapeHtml(ref)}</code>`,
            '',
            ...inputLines,
            '',
            'Reply with <code>key=value</code> lines to set inputs, or tap <b>Run with Defaults</b>:',
          ].join('\n'),
          {
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Run with Defaults', callback_data: `wf:g:${wfKey}` }],
                [{ text: '← Workflows', callback_data: 'wf:l:cur' }],
              ],
            },
          }
        );
      }
      return;
    }

    if (data.startsWith('wf:g:')) {
      const wfKey = data.slice('wf:g:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      const wf = state.wfMap?.[wfKey];
      if (!active || !fullName || !wf) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }

      const repo = await getRepository(active.token, fullName);
      const defaultInputs: Record<string, string> = {};
      if (state.pendingWorkflow && state.pendingWorkflow.workflowId === wf.id) {
        for (const inp of state.pendingWorkflow.inputs) {
          if (inp.default !== undefined) defaultInputs[inp.name] = inp.default;
        }
      }

      await dispatchWorkflow(active.token, fullName, wf.id, repo.default_branch, defaultInputs);
      await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingWorkflow: undefined });
      await tg.answerCallbackQuery(cq.id, 'Workflow triggered!');

      await tg.editMessageText(
        chatId,
        msgId!,
        `<b>Workflow Dispatched</b>\n\nRepo: <b>${escapeHtml(fullName)}</b>\nWorkflow: <b>${escapeHtml(wf.name)}</b>\nBranch: <code>${escapeHtml(repo.default_branch)}</code>`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'View Actions Runs', url: `https://github.com/${fullName}/actions` }],
              [{ text: '← Back to Repo', callback_data: 'rp:v:cur' }],
            ],
          },
        }
      );
      return;
    }

    // Codespaces
    if (data === 'cs:all') {
      await tg.answerCallbackQuery(cq.id);
      await renderCodespacesList(env, tg, chatId, userId, undefined, msgId);
      return;
    }

    if (data.startsWith('cs:rp:')) {
      const repoKey = data.slice('cs:rp:'.length);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.[repoKey];
      if (!fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      await renderCodespacesList(env, tg, chatId, userId, fullName, msgId);
      return;
    }

    if (data.startsWith('cs:n:')) {
      const repoKey = data.slice('cs:n:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.[repoKey];
      if (!active || !fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      const repo = await getRepository(active.token, fullName);
      const machines = await listCodespaceMachines(active.token, fullName, repo.default_branch);
      const machineMap: Record<string, string> = {};
      const keyboard: InlineKeyboardButton[][] = [];

      if (machines.length > 0) {
        machines.slice(0, 6).forEach((m, idx) => {
          const key = `m${idx}`;
          machineMap[key] = m.name;
          const ramGb = Math.round(m.memory_in_bytes / 1024 ** 3);
          const diskGb = Math.round(m.storage_in_bytes / 1024 ** 3);
          keyboard.push([
            {
              text: `${m.display_name} (${m.cpus} cores · ${ramGb}GB RAM · ${diskGb}GB)`,
              callback_data: `cs:mk:${key}`,
            },
          ]);
        });
      } else {
        machineMap['def'] = '';
        keyboard.push([{ text: 'Create Default Codespace', callback_data: 'cs:mk:def' }]);
      }

      keyboard.push([{ text: '← Back to Repo', callback_data: 'rp:v:cur' }]);
      await patchChatState(env.BOT_KV, userId, { machineMap });

      await tg.editMessageText(
        chatId,
        msgId!,
        `<b>Create Codespace</b>\n\nRepository: <b>${escapeHtml(fullName)}</b>\nBranch: <code>${escapeHtml(repo.default_branch)}</code>\n\nSelect a machine configuration:`,
        { reply_markup: { inline_keyboard: keyboard } }
      );
      return;
    }

    if (data.startsWith('cs:mk:')) {
      const mKey = data.slice('cs:mk:'.length);
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const fullName = state.repoMap?.cur;
      if (!active || !fullName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      const machineName = state.machineMap?.[mKey] || undefined;
      await tg.answerCallbackQuery(cq.id, 'Provisioning Codespace...');
      const repo = await getRepository(active.token, fullName);
      const cs = await createCodespace(active.token, fullName, {
        ref: repo.default_branch,
        machine: machineName,
      });

      await tg.editMessageText(
        chatId,
        msgId!,
        [
          `<b>Codespace Created</b>`,
          '',
          `Name: <code>${escapeHtml(cs.display_name || cs.name)}</code>`,
          `Repository: <b>${escapeHtml(cs.repository.full_name)}</b>`,
          `Branch: <code>${escapeHtml(cs.git_status.ref)}</code>`,
          `State: <b>${escapeHtml(cs.state)}</b>`,
        ].join('\n'),
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Open Codespace in Browser', url: cs.web_url }],
              [{ text: 'All Codespaces', callback_data: 'cs:all' }],
              [{ text: '← Back to Repo', callback_data: 'rp:v:cur' }],
            ],
          },
        }
      );
      return;
    }

    if (data.startsWith('cs:start:') || data.startsWith('cs:stop:')) {
      const isStart = data.startsWith('cs:start:');
      const action = isStart ? 'start' : 'stop';
      const csKey = data.split(':')[2];
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      const csName = state.csMap?.[csKey];
      if (!active || !csName) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await manageCodespace(active.token, csName, action);
      await tg.answerCallbackQuery(
        cq.id,
        isStart ? 'Codespace starting...' : 'Codespace stopping...'
      );
      await renderCodespacesList(env, tg, chatId, userId, undefined, msgId);
      return;
    }

    // New Repo + ZIP flow
    if (data === 'nr:start') {
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      if (!active) {
        await tg.answerCallbackQuery(cq.id, 'Connect a GitHub account first', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, {
        mode: 'awaiting_new_repo_name',
        pendingNewRepo: {},
      });
      await tg.editMessageText(
        chatId,
        msgId!,
        `Creating repository under <b>@${escapeHtml(active.login)}</b>.\n\nStep 1/4: Send the new repository name (letters, numbers, <code>.</code>, <code>_</code>, <code>-</code>):`,
        { reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'cancel' }]] } }
      );
      return;
    }

    if (data === 'nr:vis:priv' || data === 'nr:vis:pub') {
      const isPrivate = data === 'nr:vis:priv';
      const state = await getChatState(env.BOT_KV, userId);
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, {
        mode: 'awaiting_new_repo_desc',
        pendingNewRepo: { ...(state.pendingNewRepo || {}), isPrivate },
      });
      await tg.editMessageText(
        chatId,
        msgId!,
        `Repository: <b>${escapeHtml(state.pendingNewRepo?.name || 'new-repo')}</b> (${isPrivate ? 'Private' : 'Public'})\n\nStep 3/4: Send a short description, or skip:`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Skip Description', callback_data: 'nr:skipdesc' }],
              [{ text: 'Cancel', callback_data: 'cancel' }],
            ],
          },
        }
      );
      return;
    }

    if (data === 'nr:skipdesc') {
      const state = await getChatState(env.BOT_KV, userId);
      await tg.answerCallbackQuery(cq.id);
      await patchChatState(env.BOT_KV, userId, {
        mode: 'awaiting_zip_file',
        pendingNewRepo: { ...(state.pendingNewRepo || {}), description: '' },
      });
      await tg.editMessageText(
        chatId,
        msgId!,
        `Step 4/4: Send your <code>.zip</code> file now to extract and upload its files into <b>${escapeHtml(
          state.pendingNewRepo?.name || 'repo'
        )}</b>, or create an empty repository:`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Create Empty Repo (No ZIP)', callback_data: 'nr:empty' }],
              [{ text: 'Cancel', callback_data: 'cancel' }],
            ],
          },
        }
      );
      return;
    }

    if (data === 'nr:empty') {
      const active = await getActiveDecryptedAccount(env.BOT_KV, env.ENCRYPTION_KEY, userId);
      const state = await getChatState(env.BOT_KV, userId);
      if (!active || !state.pendingNewRepo?.name) {
        await tg.answerCallbackQuery(cq.id, 'Session expired', true);
        return;
      }
      await tg.answerCallbackQuery(cq.id, 'Creating repository...');
      const repo = await createRepository(active.token, {
        name: state.pendingNewRepo.name,
        description: state.pendingNewRepo.description,
        isPrivate: state.pendingNewRepo.isPrivate ?? true,
        autoInit: true,
      });
      await patchChatState(env.BOT_KV, userId, { mode: 'idle', pendingNewRepo: undefined });
      await tg.editMessageText(
        chatId,
        msgId!,
        `<b>Repository Created</b>\n\n<b>${escapeHtml(repo.full_name)}</b> (${repo.private ? 'Private' : 'Public'})`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Open Repository', url: repo.html_url }],
              [{ text: 'Main Menu', callback_data: 'm:home' }],
            ],
          },
        }
      );
      return;
    }

    await tg.answerCallbackQuery(cq.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    await tg.answerCallbackQuery(cq.id, message.slice(0, 180), true);
  }
}

export async function handleTelegramUpdate(
  env: WorkerEnv,
  tg: TelegramClient,
  update: TelegramUpdate
): Promise<void> {
  if (update.callback_query) {
    await handleCallbackQuery(env, tg, update.callback_query);
  } else if (update.message) {
    await handleTextMessage(env, tg, update.message);
  }
}
