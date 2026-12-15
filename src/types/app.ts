export interface SafeGitHubAccount {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  scopes: string[];
  tokenHint: string;
  addedAt: string;
  isActive: boolean;
}

export interface AuthUser {
  id: number;
  username: string | null;
  firstName: string;
  isAdmin: boolean;
  expiresAt: number;
}

export interface AllowedTelegramUserItem {
  userId: number;
  username?: string;
  label?: string;
  addedBy?: number;
  addedAt: string;
}

export interface PendingAccessRequestItem {
  userId: number;
  username?: string;
  firstName?: string;
  requestedAt: string;
}

export interface BotAccessState {
  allowMode: 'allowlist' | 'open';
  adminIds: number[];
  envAdminIds: number[];
  envAllowedIds: number[];
  allowedUsers: AllowedTelegramUserItem[];
  pendingRequests: PendingAccessRequestItem[];
}

export interface AuthStatus {
  authenticated: boolean;
  user: AuthUser | null;
  botRunning: boolean;
  botUsername: string | null;
  configuredViaEnv: boolean;
}

export interface RepoItem {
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

export interface BranchItem {
  name: string;
  protected: boolean;
  commit: {
    sha: string;
    url: string;
  };
}

export interface ContentItem {
  name: string;
  path: string;
  sha: string;
  size: number;
  type: 'file' | 'dir' | 'symlink' | 'submodule';
  html_url: string;
  download_url?: string | null;
  decodedText?: string | null;
}

export interface CollaboratorItem {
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

export interface UserProfileItem {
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

export interface WorkflowItem {
  id: number;
  name: string;
  path: string;
  state: string;
  html_url: string;
}

export interface WorkflowRunItem {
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

export interface CodespaceItem {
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
  };
  machine?: {
    name: string;
    display_name: string;
    cpus: number;
    memory_in_bytes: number;
    storage_in_bytes: number;
  };
}

export interface CodespaceMachineItem {
  name: string;
  display_name: string;
  operating_system: string;
  storage_in_bytes: number;
  memory_in_bytes: number;
  cpus: number;
}

export interface WorkerFileEntry {
  path: string;
  content: string;
}
