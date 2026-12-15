import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Folder,
  FolderGit2,
  GitBranch,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Square,
  Terminal,
  Trash2,
  Upload,
  UserCog,
  Users,
} from 'lucide-react';
import type {
  BranchItem,
  CodespaceItem,
  CodespaceMachineItem,
  CollaboratorItem,
  ContentItem,
  RepoItem,
  SafeGitHubAccount,
  UserProfileItem,
  WorkflowInputSpec,
  WorkflowItem,
  WorkflowRunItem,
} from '../types/app';

interface GitHubWorkspaceProps {
  sessionToken: string;
  accounts: SafeGitHubAccount[];
  onAccountsChanged: () => void;
}

type InspectorTab = 'overview' | 'files' | 'branches' | 'settings';

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export function GitHubWorkspace({
  sessionToken,
  accounts,
  onAccountsChanged,
}: GitHubWorkspaceProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [accountFilter, setAccountFilter] = useState('');
  const [accountPage, setAccountPage] = useState(1);
  const [expandedScopesLogin, setExpandedScopesLogin] = useState<string | null>(null);
  const [confirmRemoveLogin, setConfirmRemoveLogin] = useState<string | null>(null);

  // Active GitHub Profile Editor
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileData, setProfileData] = useState<UserProfileItem | null>(null);
  const [profileForm, setProfileForm] = useState({
    name: '',
    bio: '',
    company: '',
    location: '',
    blog: '',
  });
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  // Repositories List
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<'all' | 'private' | 'public'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);

  // Create New Repository Panel
  const [showCreateRepo, setShowCreateRepo] = useState(false);
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [createRepoError, setCreateRepoError] = useState<string | null>(null);
  const [newRepoForm, setNewRepoForm] = useState({
    name: '',
    description: '',
    isPrivate: true,
    autoInit: true,
    gitignoreTemplate: '',
    licenseTemplate: '',
  });

  // Repository Inspector
  const [selectedRepoFullName, setSelectedRepoFullName] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('overview');
  const [detailLoading, setDetailLoading] = useState(false);
  const [repoDetail, setRepoDetail] = useState<{
    repo: RepoItem;
    workflows: WorkflowItem[];
    runs: WorkflowRunItem[];
    codespaces: CodespaceItem[];
    machines: CodespaceMachineItem[];
  } | null>(null);

  const [selectedWf, setSelectedWf] = useState<WorkflowItem | null>(null);
  const [wfInputs, setWfInputs] = useState<WorkflowInputSpec[]>([]);
  const [wfInputValues, setWfInputValues] = useState<Record<string, string>>({});
  const [dispatching, setDispatching] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedMachine, setSelectedMachine] = useState('');
  const [creatingCs, setCreatingCs] = useState(false);
  const [copiedClone, setCopiedClone] = useState(false);

  // Files Tab State
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [fileBranch, setFileBranch] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [filesLoading, setFilesLoading] = useState(false);
  const [dirItems, setDirItems] = useState<ContentItem[]>([]);
  const [openFile, setOpenFile] = useState<ContentItem | null>(null);
  const [fileEditorText, setFileEditorText] = useState('');
  const [fileCommitMsg, setFileCommitMsg] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState(false);
  const [showNewFileForm, setShowNewFileForm] = useState(false);
  const [newFileForm, setNewFileForm] = useState({
    path: '',
    content: '',
    message: '',
  });

  // Branches & Collaborators Tab State
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchFrom, setNewBranchFrom] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [confirmDeleteBranch, setConfirmDeleteBranch] = useState<string | null>(null);

  const [collaborators, setCollaborators] = useState<CollaboratorItem[]>([]);
  const [collabsLoading, setCollabsLoading] = useState(false);
  const [inviteUsername, setInviteUsername] = useState('');
  const [invitePermission, setInvitePermission] = useState<'pull' | 'push' | 'triage' | 'maintain' | 'admin'>('push');
  const [invitingCollab, setInvitingCollab] = useState(false);

  // Settings & Danger Zone State
  const [settingsForm, setSettingsForm] = useState({
    name: '',
    description: '',
    homepage: '',
    isPrivate: true,
    defaultBranch: '',
    hasIssues: true,
    hasWiki: true,
    hasProjects: true,
    archived: false,
    topics: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deletingRepo, setDeletingRepo] = useState(false);

  const activeAccount = accounts.find((a) => a.isActive) ?? accounts[0];

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionToken}`,
  };

  async function fetchRepos(targetPage = page, targetVis = visibility, targetQuery = searchQuery) {
    if (!activeAccount) {
      setRepos([]);
      return;
    }
    setReposLoading(true);
    setReposError(null);
    try {
      const qs = new URLSearchParams({
        page: String(targetPage),
        visibility: targetVis,
        ...(targetQuery.trim() ? { q: targetQuery.trim() } : {}),
      });
      const res = await fetch(`/api/repos?${qs.toString()}`, { headers });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load repositories');
      }
      setRepos(data.repos || []);
      setHasNext(Boolean(data.hasNext));
    } catch (err) {
      setReposError(err instanceof Error ? err.message : 'Failed to load repositories');
    } finally {
      setReposLoading(false);
    }
  }

  useEffect(() => {
    if (!sessionToken) return;
    fetch('/api/accounts/backup/status', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.autoBackupEnabled === 'boolean') {
          setAutoBackupEnabled(data.autoBackupEnabled);
        }
      })
      .catch(() => {});
  }, [sessionToken]);

  useEffect(() => {
    if (sessionToken && activeAccount) {
      setPage(1);
      setSelectedRepoFullName(null);
      setRepoDetail(null);
      setShowProfileEditor(false);
      fetchRepos(1, visibility, searchQuery);
    } else {
      setRepos([]);
      setRepoDetail(null);
      setShowProfileEditor(false);
    }
  }, [sessionToken, activeAccount?.login, visibility]);

  async function loadBranches(fullName: string) {
    setBranchesLoading(true);
    try {
      const [owner, repo] = fullName.split('/');
      const res = await fetch(`/api/repos/${owner}/${repo}/branches`, { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.branches)) {
        setBranches(data.branches);
        return data.branches as BranchItem[];
      }
    } catch {
      // ignore
    } finally {
      setBranchesLoading(false);
    }
    return [];
  }

  async function loadContents(fullName: string, filePath: string, refBranch: string) {
    setFilesLoading(true);
    setActionError(null);
    setOpenFile(null);
    setConfirmDeleteFile(false);
    try {
      const [owner, repo] = fullName.split('/');
      const qs = new URLSearchParams({
        path: filePath,
        ...(refBranch ? { ref: refBranch } : {}),
      });
      const res = await fetch(`/api/repos/${owner}/${repo}/contents?${qs.toString()}`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load repository files');
      if (data.kind === 'dir') {
        setCurrentPath(filePath);
        setDirItems(data.items || []);
      } else if (data.kind === 'file') {
        setOpenFile(data.file);
        setFileEditorText(data.file.decodedText ?? '');
        setFileCommitMsg(`Update ${data.file.path}`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load contents');
    } finally {
      setFilesLoading(false);
    }
  }

  async function loadCollaborators(fullName: string) {
    setCollabsLoading(true);
    try {
      const [owner, repo] = fullName.split('/');
      const res = await fetch(`/api/repos/${owner}/${repo}/collaborators`, { headers });
      const data = await res.json();
      if (res.ok && Array.isArray(data.collaborators)) {
        setCollaborators(data.collaborators);
      } else {
        setCollaborators([]);
      }
    } catch {
      setCollaborators([]);
    } finally {
      setCollabsLoading(false);
    }
  }

  async function loadRepoDetails(fullName: string, preserveTab = false) {
    setSelectedRepoFullName(fullName);
    if (!preserveTab) {
      setInspectorTab('overview');
    }
    setDetailLoading(true);
    setSelectedWf(null);
    setWfInputs([]);
    setActionNotice(null);
    setActionError(null);
    setDeleteConfirmName('');
    setConfirmDeleteBranch(null);
    setConfirmDeleteFile(false);
    setShowNewFileForm(false);

    try {
      const [owner, repo] = fullName.split('/');
      const res = await fetch(`/api/repos/${owner}/${repo}/details`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch repo details');
      setRepoDetail(data);
      const loadedRepo: RepoItem = data.repo;

      if (data.machines?.length > 0) {
        setSelectedMachine(data.machines[0].name);
      } else {
        setSelectedMachine('');
      }

      setFileBranch(loadedRepo.default_branch);
      setNewBranchFrom(loadedRepo.default_branch);
      setCurrentPath('');
      setOpenFile(null);
      setSettingsForm({
        name: loadedRepo.name,
        description: loadedRepo.description || '',
        homepage: loadedRepo.homepage || '',
        isPrivate: loadedRepo.private,
        defaultBranch: loadedRepo.default_branch,
        hasIssues: loadedRepo.has_issues ?? true,
        hasWiki: loadedRepo.has_wiki ?? true,
        hasProjects: loadedRepo.has_projects ?? true,
        archived: loadedRepo.archived ?? false,
        topics: (loadedRepo.topics || []).join(', '),
      });

      void loadBranches(fullName);
      void loadContents(fullName, '', loadedRepo.default_branch);
      void loadCollaborators(fullName);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load details');
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setAddingAccount(true);
    setAccountError(null);
    setAccountNotice(null);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: tokenInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid GitHub token');
      setTokenInput('');
      if (data.backupUploaded) {
        setAccountNotice(`Connected @${data.account.login} and uploaded encrypted backup to Telegram.`);
      } else if (data.backupError) {
        setAccountNotice(`Connected @${data.account.login}. Auto-backup failed: ${data.backupError}`);
      } else {
        setAccountNotice(`Connected @${data.account.login}.`);
      }
      onAccountsChanged();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Failed to add account');
    } finally {
      setAddingAccount(false);
    }
  }

  async function handleToggleAutoBackup() {
    setAccountError(null);
    setAccountNotice(null);
    const next = !autoBackupEnabled;
    try {
      const res = await fetch('/api/accounts/backup/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ autoBackupEnabled: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update backup setting');
      setAutoBackupEnabled(Boolean(data.autoBackupEnabled));
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Failed to update backup setting');
    }
  }

  async function handleBackupNow() {
    setBackingUp(true);
    setAccountError(null);
    setAccountNotice(null);
    try {
      const res = await fetch('/api/accounts/backup', {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup failed');
      setAccountNotice(
        `Uploaded encrypted backup (${data.count} ${data.count === 1 ? 'account' : 'accounts'}) to your Telegram chat.`
      );
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Failed to upload backup');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleRestoreFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setAccountError('Backup file exceeds 2 MB limit.');
      return;
    }

    setRestoring(true);
    setAccountError(null);
    setAccountNotice(null);
    try {
      const text = await file.text();
      const res = await fetch('/api/accounts/restore', {
        method: 'POST',
        headers,
        body: JSON.stringify({ backupContent: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed');
      const restoredCount = Array.isArray(data.restored) ? data.restored.length : 0;
      const failedCount = Array.isArray(data.failed) ? data.failed.length : 0;
      setAccountNotice(
        `Restored ${restoredCount} GitHub ${restoredCount === 1 ? 'account' : 'accounts'}${
          failedCount > 0 ? ` (${failedCount} failed)` : ''
        }.`
      );
      onAccountsChanged();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Failed to restore backup');
    } finally {
      setRestoring(false);
    }
  }

  async function handleSwitchAccount(login: string) {
    await fetch('/api/accounts/switch', {
      method: 'POST',
      headers,
      body: JSON.stringify({ login }),
    });
    onAccountsChanged();
  }

  async function handleRemoveAccount(login: string) {
    await fetch(`/api/accounts/${encodeURIComponent(login)}`, {
      method: 'DELETE',
      headers,
    });
    setConfirmRemoveLogin(null);
    onAccountsChanged();
  }

  async function handleToggleProfileEditor() {
    if (showProfileEditor) {
      setShowProfileEditor(false);
      return;
    }
    setShowProfileEditor(true);
    setProfileLoading(true);
    setProfileNotice(null);
    try {
      const res = await fetch('/api/account/profile', { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load GitHub profile');
      const p: UserProfileItem = data.profile;
      setProfileData(p);
      setProfileForm({
        name: p.name || '',
        bio: p.bio || '',
        company: p.company || '',
        location: p.location || '',
        blog: p.blog || '',
      });
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Failed to load profile');
    } finally {
      setProfileLoading(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileNotice(null);
    try {
      const res = await fetch('/api/account/profile', {
        method: 'PATCH',
        headers,
        body: JSON.stringify(profileForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update profile');
      setProfileData(data.profile);
      setProfileNotice('GitHub profile updated.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Failed to update profile');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleCreateRepository(e: React.FormEvent) {
    e.preventDefault();
    if (!newRepoForm.name.trim()) return;
    setCreatingRepo(true);
    setCreateRepoError(null);
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: newRepoForm.name.trim(),
          description: newRepoForm.description.trim() || undefined,
          isPrivate: newRepoForm.isPrivate,
          autoInit: newRepoForm.autoInit,
          gitignoreTemplate: newRepoForm.gitignoreTemplate || undefined,
          licenseTemplate: newRepoForm.licenseTemplate || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create repository');
      const created: RepoItem = data.repo;
      setShowCreateRepo(false);
      setNewRepoForm({
        name: '',
        description: '',
        isPrivate: true,
        autoInit: true,
        gitignoreTemplate: '',
        licenseTemplate: '',
      });
      await fetchRepos(1, visibility, searchQuery);
      setPage(1);
      await loadRepoDetails(created.full_name);
      setActionNotice(`Created repository ${created.full_name}.`);
    } catch (err) {
      setCreateRepoError(err instanceof Error ? err.message : 'Failed to create repository');
    } finally {
      setCreatingRepo(false);
    }
  }

  async function handleSelectWorkflow(wf: WorkflowItem) {
    if (!repoDetail) return;
    setSelectedWf(wf);
    setWfInputs([]);
    setWfInputValues({});
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(
        `/api/repos/${owner}/${repo}/workflow-inputs?path=${encodeURIComponent(wf.path)}&ref=${encodeURIComponent(
          repoDetail.repo.default_branch
        )}`,
        { headers }
      );
      const data = await res.json();
      const inputs: WorkflowInputSpec[] = data.inputs || [];
      setWfInputs(inputs);
      const defaults: Record<string, string> = {};
      for (const inp of inputs) {
        if (inp.default !== undefined) defaults[inp.name] = inp.default;
      }
      setWfInputValues(defaults);
    } catch {
      setWfInputs([]);
    }
  }

  async function handleDispatchWorkflow() {
    if (!repoDetail || !selectedWf) return;
    setDispatching(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(
        `/api/repos/${owner}/${repo}/workflows/${selectedWf.id}/dispatch`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ref: repoDetail.repo.default_branch,
            inputs: wfInputValues,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Workflow dispatch failed');
      setActionNotice(
        `Triggered "${selectedWf.name}" on branch ${repoDetail.repo.default_branch}.`
      );
      setTimeout(() => loadRepoDetails(repoDetail.repo.full_name, true), 1200);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Workflow dispatch failed');
    } finally {
      setDispatching(false);
    }
  }

  async function handleCreateCodespace() {
    if (!repoDetail) return;
    setCreatingCs(true);
    setActionNotice(null);
    setActionError(null);
    try {
      const res = await fetch('/api/codespaces', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fullName: repoDetail.repo.full_name,
          ref: repoDetail.repo.default_branch,
          machine: selectedMachine || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create Codespace');
      setActionNotice(`Codespace "${data.codespace.display_name || data.codespace.name}" created.`);
      await loadRepoDetails(repoDetail.repo.full_name, true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create Codespace');
    } finally {
      setCreatingCs(false);
    }
  }

  async function handleManageCodespace(name: string, action: 'start' | 'stop') {
    if (!repoDetail) return;
    setActionNotice(null);
    setActionError(null);
    try {
      const res = await fetch(`/api/codespaces/${encodeURIComponent(name)}/${action}`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed to ${action} Codespace`);
      setActionNotice(`Codespace ${action === 'start' ? 'starting' : 'stopping'}.`);
      await loadRepoDetails(repoDetail.repo.full_name, true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Codespace action failed');
    }
  }

  async function handleSaveOpenFile(e: React.FormEvent) {
    e.preventDefault();
    if (!repoDetail || !openFile) return;
    setSavingFile(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}/contents`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          path: openFile.path,
          content: fileEditorText,
          message: fileCommitMsg.trim() || `Update ${openFile.path}`,
          branch: fileBranch || repoDetail.repo.default_branch,
          sha: openFile.sha,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to commit file');
      setActionNotice(`Committed changes to ${openFile.path}.`);
      await loadContents(
        repoDetail.repo.full_name,
        openFile.path,
        fileBranch || repoDetail.repo.default_branch
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to commit file');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleDeleteOpenFile() {
    if (!repoDetail || !openFile) return;
    setSavingFile(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    const parentDir = openFile.path.includes('/')
      ? openFile.path.slice(0, openFile.path.lastIndexOf('/'))
      : '';
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}/contents`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({
          path: openFile.path,
          message: `Delete ${openFile.path}`,
          branch: fileBranch || repoDetail.repo.default_branch,
          sha: openFile.sha,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete file');
      setActionNotice(`Deleted ${openFile.path}.`);
      setConfirmDeleteFile(false);
      await loadContents(
        repoDetail.repo.full_name,
        parentDir,
        fileBranch || repoDetail.repo.default_branch
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete file');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleCreateNewFile(e: React.FormEvent) {
    e.preventDefault();
    if (!repoDetail || !newFileForm.path.trim()) return;
    setSavingFile(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    const cleanPath = newFileForm.path.trim().replace(/^\/+/, '');
    const fullTargetPath = currentPath ? `${currentPath}/${cleanPath}` : cleanPath;
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}/contents`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          path: fullTargetPath,
          content: newFileForm.content,
          message: newFileForm.message.trim() || `Create ${fullTargetPath}`,
          branch: fileBranch || repoDetail.repo.default_branch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create file');
      setActionNotice(`Created ${fullTargetPath}.`);
      setShowNewFileForm(false);
      setNewFileForm({ path: '', content: '', message: '' });
      await loadContents(
        repoDetail.repo.full_name,
        currentPath,
        fileBranch || repoDetail.repo.default_branch
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create file');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!repoDetail || !newBranchName.trim()) return;
    setCreatingBranch(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}/branches`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: newBranchName.trim(),
          fromBranch: newBranchFrom || repoDetail.repo.default_branch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create branch');
      setBranches(data.branches || []);
      setActionNotice(`Created branch "${newBranchName.trim()}" from ${newBranchFrom}.`);
      setNewBranchName('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create branch');
    } finally {
      setCreatingBranch(false);
    }
  }

  async function handleDeleteBranch(branchName: string) {
    if (!repoDetail) return;
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(
        `/api/repos/${owner}/${repo}/branches/${encodeURIComponent(branchName)}`,
        { method: 'DELETE', headers }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete branch');
      setBranches(data.branches || []);
      setConfirmDeleteBranch(null);
      if (fileBranch === branchName) {
        setFileBranch(repoDetail.repo.default_branch);
      }
      setActionNotice(`Deleted branch "${branchName}".`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete branch');
    }
  }

  async function handleInviteCollaborator(e: React.FormEvent) {
    e.preventDefault();
    if (!repoDetail || !inviteUsername.trim()) return;
    setInvitingCollab(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}/collaborators`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          username: inviteUsername.trim(),
          permission: invitePermission,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add collaborator');
      setCollaborators(data.collaborators || []);
      setActionNotice(`Invited @${inviteUsername.trim()} (${invitePermission}).`);
      setInviteUsername('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add collaborator');
    } finally {
      setInvitingCollab(false);
    }
  }

  async function handleRemoveCollaborator(username: string) {
    if (!repoDetail) return;
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(
        `/api/repos/${owner}/${repo}/collaborators/${encodeURIComponent(username)}`,
        { method: 'DELETE', headers }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove collaborator');
      setCollaborators(data.collaborators || []);
      setActionNotice(`Removed @${username} from collaborators.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove collaborator');
    }
  }

  async function handleSaveRepoSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!repoDetail) return;
    setSavingSettings(true);
    setActionNotice(null);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: settingsForm.name.trim() || repoDetail.repo.name,
          description: settingsForm.description,
          homepage: settingsForm.homepage.trim(),
          private: settingsForm.isPrivate,
          default_branch: settingsForm.defaultBranch || repoDetail.repo.default_branch,
          has_issues: settingsForm.hasIssues,
          has_wiki: settingsForm.hasWiki,
          has_projects: settingsForm.hasProjects,
          archived: settingsForm.archived,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update repository');
      const updatedRepo: RepoItem = data.repo;

      const parsedTopics = settingsForm.topics
        .split(/[,\s]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const [newOwner, newRepo] = updatedRepo.full_name.split('/');
      const topicsRes = await fetch(`/api/repos/${newOwner}/${newRepo}/topics`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ names: parsedTopics }),
      });
      if (!topicsRes.ok) {
        const topicsErr = await topicsRes.json().catch(() => ({}));
        throw new Error(topicsErr.error || 'Settings saved, but failed to update topics');
      }

      await fetchRepos(page, visibility, searchQuery);
      await loadRepoDetails(updatedRepo.full_name, true);
      setActionNotice(`Updated settings for ${updatedRepo.full_name}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleDeleteRepository() {
    if (!repoDetail) return;
    if (deleteConfirmName.trim() !== repoDetail.repo.name) return;
    setDeletingRepo(true);
    setActionError(null);
    const [owner, repo] = repoDetail.repo.full_name.split('/');
    try {
      const res = await fetch(`/api/repos/${owner}/${repo}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete repository');
      const deletedName = repoDetail.repo.full_name;
      setSelectedRepoFullName(null);
      setRepoDetail(null);
      setDeleteConfirmName('');
      await fetchRepos(1, visibility, searchQuery);
      setPage(1);
      setReposError(null);
      setActionNotice(`Permanently deleted ${deletedName}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete repository');
    } finally {
      setDeletingRepo(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Multi-Account Manager Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">GitHub Accounts</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Connect multiple Personal Access Tokens (PATs), switch active account context, and manage profile details.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {activeAccount && (
              <button
                type="button"
                onClick={handleToggleProfileEditor}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showProfileEditor
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <UserCog className="w-3.5 h-3.5" />
                Edit Profile
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleAutoBackup}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoBackupEnabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="Automatically upload an encrypted backup to your Telegram chat whenever you add an account"
            >
              Auto-Backup: {autoBackupEnabled ? 'On' : 'Off'}
            </button>

            {accounts.length > 0 && (
              <button
                type="button"
                disabled={backingUp}
                onClick={handleBackupNow}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {backingUp ? 'Uploading...' : 'Backup Now'}
              </button>
            )}

            <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              <RotateCcw className="w-3.5 h-3.5" />
              {restoring ? 'Restoring...' : 'Restore Backup'}
              <input
                type="file"
                accept=".json,.octobak"
                disabled={restoring}
                onChange={handleRestoreFileChange}
                className="hidden"
              />
            </label>

            <form onSubmit={handleAddAccount} className="flex items-center gap-2 flex-1 md:flex-initial">
              <div className="relative flex-1 md:w-64">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="ghp_... or github_pat_..."
                  className="w-full pr-9 pl-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={addingAccount || !tokenInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                {addingAccount ? 'Verifying...' : 'Add Account'}
              </button>
            </form>
          </div>
        </div>

        {accountError && (
          <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {accountError}
          </div>
        )}

        {accountNotice && (
          <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
            {accountNotice}
          </div>
        )}

        {/* Active Account GitHub Profile Editor */}
        {showProfileEditor && activeAccount && (
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  GitHub Profile Settings · @{activeAccount.login}
                </h3>
                {profileData && (
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                    {profileData.followers} followers · {profileData.following} following ·{' '}
                    {profileData.public_repos} public / {profileData.total_private_repos ?? 0} private repos
                  </p>
                )}
              </div>
              {profileNotice && (
                <span className="text-xs font-medium text-emerald-700">{profileNotice}</span>
              )}
            </div>

            {profileLoading ? (
              <p className="text-xs font-mono text-slate-500">Loading profile from GitHub...</p>
            ) : (
              <form onSubmit={handleSaveProfile} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Display Name</label>
                  <input
                    type="text"
                    value={profileForm.name}
                    onChange={(e) => setProfileForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Full name"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Company</label>
                  <input
                    type="text"
                    value={profileForm.company}
                    onChange={(e) => setProfileForm((p) => ({ ...p, company: e.target.value }))}
                    placeholder="@org or company"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Location</label>
                  <input
                    type="text"
                    value={profileForm.location}
                    onChange={(e) => setProfileForm((p) => ({ ...p, location: e.target.value }))}
                    placeholder="City, Country"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Website / Blog URL</label>
                  <input
                    type="text"
                    value={profileForm.blog}
                    onChange={(e) => setProfileForm((p) => ({ ...p, blog: e.target.value }))}
                    placeholder="https://example.com"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-2 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Bio</label>
                  <input
                    type="text"
                    value={profileForm.bio}
                    onChange={(e) => setProfileForm((p) => ({ ...p, bio: e.target.value }))}
                    placeholder="Short developer bio"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProfileEditor(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={profileSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {profileSaving ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {accounts.length > 0 && (() => {
          const orderedAccounts = [...accounts].sort(
            (a, b) => Number(b.isActive) - Number(a.isActive)
          );
          const q = accountFilter.trim().toLowerCase();
          const filteredAccounts = q
            ? orderedAccounts.filter(
                (a) =>
                  a.login.toLowerCase().includes(q) ||
                  (a.name && a.name.toLowerCase().includes(q))
              )
            : orderedAccounts;

          const ACC_PER_PAGE = 5;
          const totalAccPages = Math.max(1, Math.ceil(filteredAccounts.length / ACC_PER_PAGE));
          const safeAccPage = Math.min(accountPage, totalAccPages);
          const pagedAccounts = filteredAccounts.slice(
            (safeAccPage - 1) * ACC_PER_PAGE,
            safeAccPage * ACC_PER_PAGE
          );

          const summarizeScopes = (scopes: string[]) => {
            if (!scopes.length) return 'No scopes';
            if (scopes.length === 1 && scopes[0] === 'fine-grained') return 'Fine-grained PAT';
            const priority = ['repo', 'workflow', 'codespace', 'delete_repo', 'admin:org'];
            const featured = priority.filter((p) => scopes.includes(p)).slice(0, 3);
            const shown = featured.length > 0 ? featured : scopes.slice(0, 3);
            const rest = scopes.length - shown.length;
            return rest > 0 ? `${shown.join(' · ')} (+${rest})` : shown.join(' · ');
          };

          return (
            <div className="border-t border-slate-100 pt-3 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs text-slate-500 tabular-nums">
                  {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'} connected
                </span>
                {accounts.length > 3 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={accountFilter}
                      onChange={(e) => {
                        setAccountFilter(e.target.value);
                        setAccountPage(1);
                      }}
                      placeholder="Filter accounts..."
                      className="pl-8 pr-3 py-1 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 w-52"
                    />
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-100">
                      <th className="py-2 pr-4 font-medium">Account</th>
                      <th className="py-2 pr-4 font-medium">Token</th>
                      <th className="py-2 pr-4 font-medium">Access</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedAccounts.map((acc) => {
                      const isExpanded = expandedScopesLogin === acc.login;
                      const isConfirmingRemove = confirmRemoveLogin === acc.login;
                      return (
                        <React.Fragment key={acc.login}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-4">
                              <div className="flex items-center gap-2.5">
                                <img
                                  src={acc.avatarUrl}
                                  alt={acc.login}
                                  referrerPolicy="no-referrer"
                                  className="w-6 h-6 rounded-md bg-slate-100 object-cover shrink-0"
                                />
                                <div className="min-w-0">
                                  <span className="font-semibold text-slate-900">@{acc.login}</span>
                                  {acc.name && (
                                    <span className="text-slate-500 ml-1.5">{acc.name}</span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-slate-600 whitespace-nowrap">
                              {acc.tokenHint}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-600">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedScopesLogin(isExpanded ? null : acc.login)
                                }
                                className="font-mono text-left hover:text-slate-900 cursor-pointer"
                                title="Click to view all token scopes"
                              >
                                {summarizeScopes(acc.scopes)}
                              </button>
                            </td>
                            <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                              {acc.isActive ? (
                                <span className="text-emerald-700 font-semibold mr-2">Active</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSwitchAccount(acc.login)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                                >
                                  Switch
                                </button>
                              )}

                              {isConfirmingRemove ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveAccount(acc.login)}
                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveLogin(null)}
                                    className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveLogin(acc.login)}
                                  aria-label={`Remove ${acc.login}`}
                                  className="p-1.5 text-slate-400 hover:text-red-600 transition-colors cursor-pointer align-middle"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={4} className="px-3 py-2.5 text-[11px] font-mono text-slate-600">
                                <span className="font-sans font-semibold text-slate-800 mr-2">
                                  All Scopes ({acc.scopes.length}):
                                </span>
                                {acc.scopes.join(', ')}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {totalAccPages > 1 && (
                <div className="flex items-center justify-between pt-1 text-xs text-slate-500">
                  <span className="font-mono tabular-nums">
                    Page {safeAccPage} of {totalAccPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeAccPage <= 1}
                      onClick={() => setAccountPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md disabled:opacity-40 cursor-pointer"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={safeAccPage >= totalAccPages}
                      onClick={() => setAccountPage((p) => Math.min(totalAccPages, p + 1))}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {/* Repositories Explorer & Full Inspector */}
      {!activeAccount ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <FolderGit2 className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900">No GitHub Account Selected</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add a GitHub Personal Access Token above (with <code className="font-mono">repo</code>,{' '}
            <code className="font-mono">workflow</code>, <code className="font-mono">delete_repo</code>, and{' '}
            <code className="font-mono">codespace</code> scopes) to create, edit, delete repositories, manage files & branches, and trigger workflows.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Create Repository Drawer */}
          {showCreateRepo && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Create New Repository (@{activeAccount.login})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Provision an empty or template-initialized GitHub repository immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateRepo(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              {createRepoError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {createRepoError}
                </div>
              )}

              <form onSubmit={handleCreateRepository} className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-4 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Repository Name *</label>
                  <input
                    type="text"
                    required
                    value={newRepoForm.name}
                    onChange={(e) => setNewRepoForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="my-awesome-service"
                    className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-5 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Description</label>
                  <input
                    type="text"
                    value={newRepoForm.description}
                    onChange={(e) => setNewRepoForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Optional short description"
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div className="md:col-span-3 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">Visibility</label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setNewRepoForm((f) => ({ ...f, isPrivate: true }))}
                      className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        newRepoForm.isPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Private
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewRepoForm((f) => ({ ...f, isPrivate: false }))}
                      className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        !newRepoForm.isPrivate ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Public
                    </button>
                  </div>
                </div>

                <div className="md:col-span-4 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">.gitignore Template</label>
                  <select
                    value={newRepoForm.gitignoreTemplate}
                    onChange={(e) => setNewRepoForm((f) => ({ ...f, gitignoreTemplate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="">None</option>
                    <option value="Node">Node</option>
                    <option value="Python">Python</option>
                    <option value="Go">Go</option>
                    <option value="Rust">Rust</option>
                    <option value="Java">Java</option>
                  </select>
                </div>

                <div className="md:col-span-4 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">License</label>
                  <select
                    value={newRepoForm.licenseTemplate}
                    onChange={(e) => setNewRepoForm((f) => ({ ...f, licenseTemplate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="">None</option>
                    <option value="mit">MIT License</option>
                    <option value="apache-2.0">Apache 2.0</option>
                    <option value="gpl-3.0">GNU GPLv3</option>
                  </select>
                </div>

                <div className="md:col-span-4 flex items-end justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newRepoForm.autoInit}
                      onChange={(e) => setNewRepoForm((f) => ({ ...f, autoInit: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    Initialize README
                  </label>
                  <button
                    type="submit"
                    disabled={creatingRepo || !newRepoForm.name.trim()}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                  >
                    {creatingRepo ? 'Creating...' : 'Create Repo'}
                  </button>
                </div>
              </form>
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Repo Table */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                    {(['all', 'private', 'public'] as const).map((vis) => (
                      <button
                        key={vis}
                        type="button"
                        onClick={() => setVisibility(vis)}
                        className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                          visibility === vis
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {vis}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setCreateRepoError(null);
                      setShowCreateRepo((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Repository
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPage(1);
                    fetchRepos(1, visibility, searchQuery);
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter repositories..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
                  >
                    Search
                  </button>
                </form>
              </div>

              {reposError && (
                <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-700">
                  {reposError}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-100 bg-slate-50/60">
                      <th className="py-2.5 px-4 font-medium">Repository</th>
                      <th className="py-2.5 px-3 font-medium">Language</th>
                      <th className="py-2.5 px-3 font-medium text-right">Stars</th>
                      <th className="py-2.5 px-4 font-medium text-right">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reposLoading ? (
                      Array.from({ length: 6 }).map((_, i) => (
                        <tr key={i} className="h-11">
                          <td className="px-4" colSpan={4}>
                            <div className="h-3.5 bg-slate-100 rounded w-2/3" />
                          </td>
                        </tr>
                      ))
                    ) : repos.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-10 text-center text-slate-500">
                          No repositories matched this filter.
                        </td>
                      </tr>
                    ) : (
                      repos.map((r) => {
                        const activeRow = selectedRepoFullName === r.full_name;
                        return (
                          <tr
                            key={r.id}
                            onClick={() => loadRepoDetails(r.full_name)}
                            className={`h-11 cursor-pointer transition-colors ${
                              activeRow ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="px-4 py-2">
                              <div className="font-semibold text-slate-900 truncate max-w-[210px]">
                                {r.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {r.private ? 'Private' : 'Public'} · {r.default_branch}
                                {r.archived ? ' · Archived' : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-slate-600">{r.language || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                              {r.stargazers_count}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                              {r.pushed_at.slice(0, 10)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span className="font-mono tabular-nums">Page {page}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || reposLoading}
                    onClick={() => {
                      const next = page - 1;
                      setPage(next);
                      fetchRepos(next, visibility, searchQuery);
                    }}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={!hasNext || reposLoading}
                    onClick={() => {
                      const next = page + 1;
                      setPage(next);
                      fetchRepos(next, visibility, searchQuery);
                    }}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Tabbed Full Repository Inspector */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              {!selectedRepoFullName ? (
                <div className="py-12 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-slate-900">Select a Repository</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Click any repository row to browse and edit files, manage branches and collaborators, trigger workflows, launch Codespaces, or edit & delete repo settings.
                  </p>
                </div>
              ) : detailLoading || !repoDetail ? (
                <div className="py-12 text-center text-xs font-mono text-slate-500">
                  Loading repository details, files, branches & workflows...
                </div>
              ) : (
                <>
                  {/* Repo Header */}
                  <div className="pb-3 border-b border-slate-100 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-slate-900 truncate">
                          {repoDetail.repo.full_name}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {repoDetail.repo.private ? 'Private' : 'Public'} ·{' '}
                          <span className="font-mono">{repoDetail.repo.default_branch}</span> ·{' '}
                          {(repoDetail.repo.size / 1024).toFixed(1)} MB
                          {repoDetail.repo.archived ? ' · Archived' : ''}
                        </p>
                      </div>
                      <a
                        href={repoDetail.repo.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
                      >
                        GitHub
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    {repoDetail.repo.description && (
                      <p className="text-xs text-slate-600">{repoDetail.repo.description}</p>
                    )}

                    {repoDetail.repo.topics && repoDetail.repo.topics.length > 0 && (
                      <p className="text-[11px] font-mono text-slate-500">
                        Topics: {repoDetail.repo.topics.join(' · ')}
                      </p>
                    )}

                    {safeExternalUrl(repoDetail.repo.homepage) && (
                      <p className="text-[11px] text-slate-500 truncate">
                        Homepage:{' '}
                        <a
                          href={safeExternalUrl(repoDetail.repo.homepage)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sky-700 hover:underline font-mono"
                        >
                          {repoDetail.repo.homepage}
                        </a>
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono text-slate-500 truncate">
                        {repoDetail.repo.clone_url}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(repoDetail.repo.clone_url);
                          setCopiedClone(true);
                          setTimeout(() => setCopiedClone(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 shrink-0 cursor-pointer"
                      >
                        {copiedClone ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedClone ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>

                  {/* Inspector Tabs */}
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                    {(
                      [
                        { id: 'overview', label: 'Actions & CS' },
                        { id: 'files', label: 'Files' },
                        { id: 'branches', label: 'Branches & Team' },
                        { id: 'settings', label: 'Settings' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setInspectorTab(t.id);
                          setActionError(null);
                        }}
                        className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          inspectorTab === t.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {actionNotice && (
                    <div className="px-3 py-2 bg-slate-900 text-white text-xs rounded-lg">
                      {actionNotice}
                    </div>
                  )}

                  {actionError && (
                    <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                      {actionError}
                    </div>
                  )}

                  {/* TAB 1: Workflows & Codespaces */}
                  {inspectorTab === 'overview' && (
                    <div className="space-y-5">
                      {/* GitHub Actions Workflows */}
                      <div className="space-y-2.5 pb-4 border-b border-slate-100">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold text-slate-900">
                            GitHub Actions Workflows
                          </h4>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {repoDetail.workflows.length} active
                          </span>
                        </div>

                        {repoDetail.workflows.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No active workflows in this repository.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {repoDetail.workflows.map((wf) => (
                              <div
                                key={wf.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-slate-900 truncate">
                                    {wf.name}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500 truncate">
                                    {wf.path}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleSelectWorkflow(wf)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md shrink-0 cursor-pointer"
                                >
                                  <Play className="w-3 h-3" />
                                  Configure
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {selectedWf && (
                          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-slate-900">
                                Dispatch: {selectedWf.name}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500 flex items-center gap-1">
                                <GitBranch className="w-3 h-3" />
                                {repoDetail.repo.default_branch}
                              </span>
                            </div>

                            {wfInputs.map((inp) => (
                              <div key={inp.name} className="space-y-1">
                                <label className="block text-[11px] font-mono text-slate-700">
                                  {inp.name}
                                  {inp.required ? ' *' : ''}
                                </label>
                                {inp.options && inp.options.length > 0 ? (
                                  <select
                                    value={wfInputValues[inp.name] ?? ''}
                                    onChange={(e) =>
                                      setWfInputValues((prev) => ({
                                        ...prev,
                                        [inp.name]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                                  >
                                    {inp.options.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type="text"
                                    value={wfInputValues[inp.name] ?? ''}
                                    placeholder={inp.description || inp.default || ''}
                                    onChange={(e) =>
                                      setWfInputValues((prev) => ({
                                        ...prev,
                                        [inp.name]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                                  />
                                )}
                              </div>
                            ))}

                            <button
                              type="button"
                              disabled={dispatching}
                              onClick={handleDispatchWorkflow}
                              className="w-full py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {dispatching ? 'Dispatching...' : 'Run Workflow Now'}
                            </button>
                          </div>
                        )}

                        {repoDetail.runs.length > 0 && (
                          <div className="pt-1 space-y-1">
                            <p className="text-[11px] font-medium text-slate-500">Recent Runs</p>
                            {repoDetail.runs.slice(0, 3).map((run) => {
                              const outcome = run.conclusion || run.status;
                              const statusColor =
                                outcome === 'success'
                                  ? 'text-emerald-700'
                                  : outcome === 'failure'
                                    ? 'text-red-700'
                                    : 'text-amber-700';
                              return (
                                <div
                                  key={run.id}
                                  className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0"
                                >
                                  <span className="truncate text-slate-700">
                                    #{run.run_number} {run.name}
                                  </span>
                                  <a
                                    href={run.html_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`font-mono text-[11px] shrink-0 ml-2 hover:underline ${statusColor}`}
                                  >
                                    {outcome}
                                  </a>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* GitHub Codespaces */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            <Terminal className="w-3.5 h-3.5 text-slate-600" />
                            Codespaces
                          </h4>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {repoDetail.codespaces.length} active
                          </span>
                        </div>

                        {repoDetail.codespaces.map((cs) => (
                          <div
                            key={cs.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {cs.display_name || cs.name}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {cs.state} · {cs.git_status.ref}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <a
                                href={cs.web_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1 text-xs font-medium text-sky-700 bg-white border border-slate-200 hover:bg-sky-50 rounded-md"
                              >
                                Open
                              </a>
                              {cs.state === 'Available' ? (
                                <button
                                  type="button"
                                  onClick={() => handleManageCodespace(cs.name, 'stop')}
                                  className="p-1.5 text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                                  title="Stop Codespace"
                                >
                                  <Square className="w-3 h-3" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleManageCodespace(cs.name, 'start')}
                                  className="p-1.5 text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                                  title="Start Codespace"
                                >
                                  <Play className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}

                        <div className="flex items-center gap-2">
                          {repoDetail.machines.length > 0 && (
                            <select
                              value={selectedMachine}
                              onChange={(e) => setSelectedMachine(e.target.value)}
                              className="flex-1 min-w-0 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                            >
                              {repoDetail.machines.map((m) => (
                                <option key={m.name} value={m.name}>
                                  {m.display_name} ({m.cpus} cores ·{' '}
                                  {Math.round(m.memory_in_bytes / 1024 ** 3)}GB RAM)
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            disabled={creatingCs}
                            onClick={handleCreateCodespace}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {creatingCs ? 'Creating...' : 'Create Codespace'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: Files Browser, Editor, Creator, Deleter */}
                  {inspectorTab === 'files' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <select
                            value={fileBranch}
                            onChange={(e) => {
                              const nextBranch = e.target.value;
                              setFileBranch(nextBranch);
                              loadContents(repoDetail.repo.full_name, '', nextBranch);
                            }}
                            className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                          >
                            {(branches.length > 0
                              ? branches.map((b) => b.name)
                              : [repoDetail.repo.default_branch]
                            ).map((bName) => (
                              <option key={bName} value={bName}>
                                {bName}
                              </option>
                            ))}
                          </select>
                          <span className="text-[11px] font-mono text-slate-500 truncate max-w-[170px]">
                            /{openFile ? openFile.path : currentPath}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {(currentPath || openFile) && (
                            <button
                              type="button"
                              onClick={() => {
                                const target = openFile
                                  ? openFile.path.includes('/')
                                    ? openFile.path.slice(0, openFile.path.lastIndexOf('/'))
                                    : ''
                                  : currentPath.includes('/')
                                    ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                                    : '';
                                loadContents(repoDetail.repo.full_name, target, fileBranch);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                              Up
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setShowNewFileForm((v) => !v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            New File
                          </button>
                        </div>
                      </div>

                      {showNewFileForm && (
                        <form
                          onSubmit={handleCreateNewFile}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5"
                        >
                          <p className="text-xs font-semibold text-slate-900">
                            Create File in /{currentPath || 'root'} ({fileBranch})
                          </p>
                          <input
                            type="text"
                            required
                            value={newFileForm.path}
                            onChange={(e) =>
                              setNewFileForm((f) => ({ ...f, path: e.target.value }))
                            }
                            placeholder="filename.ts or subdir/file.md"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                          />
                          <textarea
                            rows={6}
                            value={newFileForm.content}
                            onChange={(e) =>
                              setNewFileForm((f) => ({ ...f, content: e.target.value }))
                            }
                            placeholder="File contents..."
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                          />
                          <input
                            type="text"
                            value={newFileForm.message}
                            onChange={(e) =>
                              setNewFileForm((f) => ({ ...f, message: e.target.value }))
                            }
                            placeholder="Commit message (optional)"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowNewFileForm(false)}
                              className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingFile || !newFileForm.path.trim()}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-50"
                            >
                              {savingFile ? 'Committing...' : 'Commit New File'}
                            </button>
                          </div>
                        </form>
                      )}

                      {filesLoading ? (
                        <div className="py-8 text-center text-xs font-mono text-slate-500">
                          Loading repository tree...
                        </div>
                      ) : openFile ? (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                            <span className="text-xs font-mono font-semibold text-slate-900 truncate">
                              {openFile.path} ({openFile.size} bytes)
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              {confirmDeleteFile ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={savingFile}
                                    onClick={handleDeleteOpenFile}
                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                                  >
                                    Confirm Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteFile(false)}
                                    className="px-2 py-1 text-[11px] text-slate-600 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFile(true)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>

                          {openFile.decodedText === null || openFile.decodedText === undefined ? (
                            <p className="text-xs text-slate-500 py-4">
                              Binary or oversized file cannot be edited inline. View it on GitHub instead.
                            </p>
                          ) : (
                            <form onSubmit={handleSaveOpenFile} className="space-y-2.5">
                              <textarea
                                rows={12}
                                value={fileEditorText}
                                onChange={(e) => setFileEditorText(e.target.value)}
                                className="w-full p-3 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
                              />
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={fileCommitMsg}
                                  onChange={(e) => setFileCommitMsg(e.target.value)}
                                  placeholder="Commit message"
                                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                                />
                                <button
                                  type="submit"
                                  disabled={savingFile}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  {savingFile ? 'Committing...' : 'Commit Changes'}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      ) : dirItems.length === 0 ? (
                        <p className="py-8 text-center text-xs text-slate-500">
                          Directory is empty. Use New File to commit your first file.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
                          {dirItems.map((item) => (
                            <button
                              key={item.path}
                              type="button"
                              onClick={() =>
                                loadContents(repoDetail.repo.full_name, item.path, fileBranch)
                              }
                              className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-slate-50 cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                {item.type === 'dir' ? (
                                  <Folder className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                                ) : (
                                  <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                )}
                                <span className="font-mono text-slate-800 truncate">{item.name}</span>
                              </span>
                              <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                                {item.type === 'dir' ? 'dir' : `${item.size} B`}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 3: Branches & Collaborators */}
                  {inspectorTab === 'branches' && (
                    <div className="space-y-5">
                      {/* Branches Section */}
                      <div className="space-y-3 pb-4 border-b border-slate-100">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            <GitBranch className="w-3.5 h-3.5 text-slate-600" />
                            Branches
                          </h4>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {branches.length}
                          </span>
                        </div>

                        <form onSubmit={handleCreateBranch} className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={newBranchName}
                            onChange={(e) => setNewBranchName(e.target.value)}
                            placeholder="feat/new-branch"
                            className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                          />
                          <select
                            value={newBranchFrom}
                            onChange={(e) => setNewBranchFrom(e.target.value)}
                            className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                          >
                            {(branches.length > 0
                              ? branches.map((b) => b.name)
                              : [repoDetail.repo.default_branch]
                            ).map((bName) => (
                              <option key={bName} value={bName}>
                                from {bName}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={creatingBranch || !newBranchName.trim()}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            {creatingBranch ? 'Creating...' : 'Create Branch'}
                          </button>
                        </form>

                        {branchesLoading ? (
                          <p className="text-xs font-mono text-slate-500">Loading branches...</p>
                        ) : (
                          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-48 overflow-y-auto">
                            {branches.map((b) => {
                              const isDefault = b.name === repoDetail.repo.default_branch;
                              const isConfirming = confirmDeleteBranch === b.name;
                              return (
                                <div
                                  key={b.name}
                                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono font-medium text-slate-900 truncate">
                                      {b.name}
                                    </span>
                                    <span className="ml-2 text-[11px] text-slate-500">
                                      {[
                                        isDefault ? 'Default' : null,
                                        b.protected ? 'Protected' : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  </div>
                                  <div className="shrink-0 flex items-center gap-1.5">
                                    {!isDefault && !b.protected && (
                                      isConfirming ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteBranch(b.name)}
                                            className="px-2 py-0.5 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                                          >
                                            Delete
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteBranch(null)}
                                            className="px-1.5 py-0.5 text-[11px] text-slate-600 cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteBranch(b.name)}
                                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                          title={`Delete branch ${b.name}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Collaborators Section */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-slate-600" />
                            Collaborators
                          </h4>
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {collaborators.length}
                          </span>
                        </div>

                        <form onSubmit={handleInviteCollaborator} className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={inviteUsername}
                            onChange={(e) => setInviteUsername(e.target.value)}
                            placeholder="GitHub username"
                            className="flex-1 min-w-[130px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                          />
                          <select
                            value={invitePermission}
                            onChange={(e) =>
                              setInvitePermission(
                                e.target.value as 'pull' | 'push' | 'triage' | 'maintain' | 'admin'
                              )
                            }
                            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                          >
                            <option value="pull">Read (pull)</option>
                            <option value="triage">Triage</option>
                            <option value="push">Write (push)</option>
                            <option value="maintain">Maintain</option>
                            <option value="admin">Admin</option>
                          </select>
                          <button
                            type="submit"
                            disabled={invitingCollab || !inviteUsername.trim()}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            {invitingCollab ? 'Inviting...' : 'Invite'}
                          </button>
                        </form>

                        {collabsLoading ? (
                          <p className="text-xs font-mono text-slate-500">Loading collaborators...</p>
                        ) : collaborators.length === 0 ? (
                          <p className="text-xs text-slate-500">No collaborators listed.</p>
                        ) : (
                          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-44 overflow-y-auto">
                            {collaborators.map((c) => (
                              <div
                                key={c.id}
                                className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <img
                                    src={c.avatar_url}
                                    alt={c.login}
                                    referrerPolicy="no-referrer"
                                    className="w-5 h-5 rounded object-cover bg-slate-100 shrink-0"
                                  />
                                  <span className="font-semibold text-slate-900 truncate">
                                    @{c.login}
                                  </span>
                                  <span className="text-[11px] font-mono text-slate-500">
                                    {c.role_name ||
                                      (c.permissions?.admin
                                        ? 'admin'
                                        : c.permissions?.push
                                          ? 'write'
                                          : 'read')}
                                  </span>
                                </div>
                                {c.login !== repoDetail.repo.owner.login && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCollaborator(c.login)}
                                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                                    title={`Remove @${c.login}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* TAB 4: Repository Settings & Danger Zone */}
                  {inspectorTab === 'settings' && (
                    <div className="space-y-5">
                      <form onSubmit={handleSaveRepoSettings} className="space-y-3 pb-5 border-b border-slate-200">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <Settings className="w-3.5 h-3.5 text-slate-600" />
                          General Repository Settings
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">
                              Repository Name
                            </label>
                            <input
                              type="text"
                              required
                              value={settingsForm.name}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, name: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">
                              Default Branch
                            </label>
                            <select
                              value={settingsForm.defaultBranch}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, defaultBranch: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                            >
                              {(branches.length > 0
                                ? branches.map((b) => b.name)
                                : [repoDetail.repo.default_branch]
                              ).map((bName) => (
                                <option key={bName} value={bName}>
                                  {bName}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-600">
                            Description
                          </label>
                          <input
                            type="text"
                            value={settingsForm.description}
                            onChange={(e) =>
                              setSettingsForm((s) => ({ ...s, description: e.target.value }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">
                              Homepage URL
                            </label>
                            <input
                              type="text"
                              value={settingsForm.homepage}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, homepage: e.target.value }))
                              }
                              placeholder="https://..."
                              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">
                              Visibility
                            </label>
                            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                              <button
                                type="button"
                                onClick={() => setSettingsForm((s) => ({ ...s, isPrivate: true }))}
                                className={`py-1 text-xs font-medium rounded-md cursor-pointer ${
                                  settingsForm.isPrivate
                                    ? 'bg-white text-slate-900 shadow-sm'
                                    : 'text-slate-600'
                                }`}
                              >
                                Private
                              </button>
                              <button
                                type="button"
                                onClick={() => setSettingsForm((s) => ({ ...s, isPrivate: false }))}
                                className={`py-1 text-xs font-medium rounded-md cursor-pointer ${
                                  !settingsForm.isPrivate
                                    ? 'bg-white text-slate-900 shadow-sm'
                                    : 'text-slate-600'
                                }`}
                              >
                                Public
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-slate-600">
                            Topics (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={settingsForm.topics}
                            onChange={(e) =>
                              setSettingsForm((s) => ({ ...s, topics: e.target.value }))
                            }
                            placeholder="telegram-bot, cloudflare-workers, typescript"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                          />
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs text-slate-700">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsForm.hasIssues}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, hasIssues: e.target.checked }))
                              }
                            />
                            Issues
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsForm.hasWiki}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, hasWiki: e.target.checked }))
                              }
                            />
                            Wiki
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsForm.hasProjects}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, hasProjects: e.target.checked }))
                              }
                            />
                            Projects
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-amber-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsForm.archived}
                              onChange={(e) =>
                                setSettingsForm((s) => ({ ...s, archived: e.target.checked }))
                              }
                            />
                            <Archive className="w-3 h-3" />
                            Archived
                          </label>
                        </div>

                        <button
                          type="submit"
                          disabled={savingSettings}
                          className="w-full py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {savingSettings ? 'Saving Settings...' : 'Save Repository Settings'}
                        </button>
                      </form>

                      {/* Danger Zone: Delete Repository */}
                      <div className="p-4 bg-red-50/70 border border-red-200 rounded-xl space-y-3">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                          <div>
                            <h4 className="text-xs font-semibold text-red-900">
                              Danger Zone · Delete Repository
                            </h4>
                            <p className="text-[11px] text-red-800 mt-0.5">
                              Permanently deletes <code className="font-mono">{repoDetail.repo.full_name}</code>, all branches, issues, and commit history. Requires <code className="font-mono">delete_repo</code> token permission.
                            </p>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-[11px] text-red-900">
                            Type <code className="font-mono font-semibold">{repoDetail.repo.name}</code> to confirm:
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={deleteConfirmName}
                              onChange={(e) => setDeleteConfirmName(e.target.value)}
                              placeholder={repoDetail.repo.name}
                              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white border border-red-300 rounded-lg focus:outline-none focus:border-red-600"
                            />
                            <button
                              type="button"
                              disabled={
                                deletingRepo || deleteConfirmName.trim() !== repoDetail.repo.name
                              }
                              onClick={handleDeleteRepository}
                              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                            >
                              {deletingRepo ? 'Deleting...' : 'Delete Repository'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
