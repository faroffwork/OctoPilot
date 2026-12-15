export interface KVStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface WorkerEnv {
  BOT_KV: KVStore;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  ENCRYPTION_KEY: string;
  ALLOWED_TELEGRAM_USER_IDS?: string;
  ADMIN_TELEGRAM_USER_IDS?: string;
}

export interface StoredGitHubAccount {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  scopes: string[];
  encryptedToken: string;
  tokenHint: string;
  addedAt: string;
  isActive: boolean;
}

export interface DecryptedGitHubAccount extends StoredGitHubAccount {
  token: string;
}

export interface WebAccessTokenRecord {
  userId: number;
  username?: string;
  firstName: string;
  createdAt: string;
  expiresAt: number;
}

export interface AllowedTelegramUser {
  userId: number;
  username?: string;
  label?: string;
  addedBy: number;
  addedAt: string;
}

export interface PendingAccessRequest {
  userId: number;
  username?: string;
  firstName: string;
  requestedAt: string;
}

export interface BotAccessConfig {
  adminIds: number[];
  allowedUsers: AllowedTelegramUser[];
  pendingRequests: PendingAccessRequest[];
  allowMode: 'allowlist' | 'open';
  updatedAt: string;
}

export interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  owner: {
    login: string;
    avatar_url: string;
  };
  private: boolean;
  html_url: string;
  clone_url: string;
  description: string | null;
  fork: boolean;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  size: number;
  default_branch: string;
  pushed_at: string;
  updated_at: string;
  license?: {
    spdx_id: string;
    name: string;
  } | null;
  topics?: string[];
  archived?: boolean;
  homepage?: string | null;
  has_issues?: boolean;
  has_wiki?: boolean;
  has_projects?: boolean;
  visibility?: string;
  permissions?: {
    admin: boolean;
    push: boolean;
    pull: boolean;
  };
}

export interface GitHubBranch {
  name: string;
  protected: boolean;
  commit: {
    sha: string;
    url: string;
  };
}

export interface GitHubContentItem {
  name: string;
  path: string;
  sha: string;
  size: number;
  type: 'file' | 'dir' | 'symlink' | 'submodule';
  html_url: string;
  download_url?: string | null;
  content?: string;
  encoding?: string;
  decodedText?: string | null;
}

export interface GitHubCollaborator {
  id: number;
  login: string;
  avatar_url: string;
  html_url: string;
  role_name?: string;
  permissions?: {
    admin: boolean;
    push: boolean;
    pull: boolean;
  };
}

export interface GitHubUserProfile {
  id: number;
  login: string;
  name: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  avatar_url: string;
  html_url: string;
  followers: number;
  following: number;
  public_repos: number;
  total_private_repos?: number;
}

export interface GitHubWorkflow {
  id: number;
  name: string;
  path: string;
  state: string;
  html_url: string;
}

export interface GitHubWorkflowRun {
  id: number;
  name: string | null;
  status: string;
  conclusion: string | null;
  html_url: string;
  head_branch: string | null;
  created_at: string;
  run_number: number;
}

export interface WorkflowInputSpec {
  name: string;
  description?: string;
  required?: boolean;
  default?: string;
  type?: string;
  options?: string[];
}

export interface GitHubCodespace {
  id: number;
  name: string;
  display_name?: string;
  state: string;
  web_url: string;
  created_at: string;
  last_used_at: string;
  repository: {
    id: number;
    full_name: string;
  };
  git_status: {
    ref: string;
    ahead?: number;
    behind?: number;
    has_uncommitted_changes?: boolean;
  };
  machine?: {
    name: string;
    display_name: string;
    cpus: number;
    memory_in_bytes: number;
    storage_in_bytes: number;
  };
}

export interface GitHubCodespaceMachine {
  name: string;
  display_name: string;
  operating_system: string;
  storage_in_bytes: number;
  memory_in_bytes: number;
  cpus: number;
}

export interface ZipUploadResult {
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

export type ChatMode =
  | 'idle'
  | 'awaiting_token'
  | 'awaiting_account_search'
  | 'awaiting_profile_edit'
  | 'awaiting_repo_search'
  | 'awaiting_new_repo_name'
  | 'awaiting_new_repo_desc'
  | 'awaiting_zip_file'
  | 'awaiting_workflow_inputs'
  | 'awaiting_repo_edit_name'
  | 'awaiting_repo_edit_desc'
  | 'awaiting_repo_edit_topics'
  | 'awaiting_repo_delete_confirm'
  | 'awaiting_branch_name'
  | 'awaiting_file_path'
  | 'awaiting_file_content'
  | 'awaiting_collab_username'
  | 'awaiting_allow_user_id'
  | 'awaiting_restore';

export interface ChatState {
  mode: ChatMode;
  // Short-key lookup maps to stay strictly under Telegram's 64-byte callback_data limit
  accMap?: Record<string, string>; // shortKey -> login
  repoMap?: Record<string, string>; // shortKey -> owner/repo
  wfMap?: Record<string, { id: number; name: string; path: string }>; // shortKey -> workflow meta
  csMap?: Record<string, string>; // shortKey -> codespace name
  machineMap?: Record<string, string>; // shortKey -> machine name
  branchMap?: Record<string, string>; // shortKey -> branch name
  fileMap?: Record<string, { path: string; type: 'file' | 'dir'; sha: string }>; // shortKey -> content entry
  collabMap?: Record<string, string>; // shortKey -> collaborator login
  userMap?: Record<string, number>; // shortKey -> allowed telegram userId
  reqMap?: Record<string, number>; // shortKey -> pending request userId
  currentBranch?: string;
  currentPath?: string;
  pendingFileEdit?: {
    path: string;
    sha?: string;
    branch: string;
  };
  pendingDeleteRepo?: string;
  pendingNewRepo?: {
    name?: string;
    description?: string;
    isPrivate?: boolean;
  };
  pendingWorkflow?: {
    fullName: string;
    workflowId: number;
    workflowName: string;
    ref: string;
    inputs: WorkflowInputSpec[];
  };
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramMessageOptions {
  parse_mode?: 'HTML';
  disable_web_page_preview?: boolean;
  reply_markup?: {
    inline_keyboard: InlineKeyboardButton[][];
  };
}

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

export interface TelegramDocument {
  file_id: string;
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: {
    id: number;
    type: string;
  };
  date: number;
  text?: string;
  caption?: string;
  document?: TelegramDocument;
  reply_to_message?: TelegramMessage;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramClient {
  sendMessage(chatId: number, text: string, options?: TelegramMessageOptions): Promise<{ message_id?: number }>;
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    options?: TelegramMessageOptions
  ): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string, showAlert?: boolean): Promise<void>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  downloadFile(fileId: string): Promise<{ bytes: Uint8Array; filePath: string }>;
  sendDocument(
    chatId: number,
    params: {
      fileName: string;
      content: string | Uint8Array;
      mimeType?: string;
      caption?: string;
    },
    options?: Pick<TelegramMessageOptions, 'parse_mode' | 'reply_markup'>
  ): Promise<{ message_id?: number }>;
}
