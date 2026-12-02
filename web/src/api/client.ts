export interface AuthStatus {
  initialized: boolean;
  authenticated: boolean;
  username?: string;
}

export interface PublicAppSettings {
  mode: 'ssh' | 'local';
  ssh: {
    host: string;
    port: number;
    username: string;
    authType: 'key' | 'password';
    privateKeyPath: string;
    hasPassword: boolean;
    hasPrivateKey: boolean;
    hasPassphrase: boolean;
    hasSudoPassword: boolean;
  };
  paths: {
    customConf: string;
    limitsConf: string;
    passwdFile: string;
    groupFile: string;
    proftpdBin: string;
  };
  allowedRoots: string[];
  defaultUid: number;
  defaultGid: number;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  hostname?: string;
  proftpdVersion?: string;
  proftpdStatus?: string;
  sudoOk?: boolean;
}

export interface AuditLogEntry {
  timestamp: string;
  actor: string;
  action: string;
  detail: string;
  ip?: string;
  ok: boolean;
}

export interface AuditLogsPage {
  logs: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProftpdStatus {
  configured: boolean;
  ok: boolean;
  message: string;
  hostname?: string;
  proftpdVersion?: string;
  proftpdStatus?: string;
  sudoOk?: boolean;
  configPath?: string;
}

export interface StructuredProftpdConfig {
  disableIPv6: boolean;
  defaultRootHome: boolean;
  allowOverwrite: boolean;
  windowsEncoding: boolean;
  useEncoding: string;
  passivePortStart: number | null;
  passivePortEnd: number | null;
  maxClients: number | null;
  disableReverseDNS: boolean;
  disableDelayEngine: boolean;
  allowStoreRestart: boolean;
  disableWtmpLog: boolean;
  maxInstances: number | null;
  timeoutIdle: number | null;
  umask: string;
  requireValidShell: boolean;
}

export interface ProftpdConfigResponse {
  configPath: string;
  raw: string;
  structured: StructuredProftpdConfig;
}

export type IpAclMode = 'disabled' | 'whitelist' | 'blacklist';

export interface IpAclEntry {
  target: string;
  note: string;
  enabled: boolean;
}

export interface IpAclResponse {
  ipAclPath: string;
  mode: IpAclMode;
  entries: IpAclEntry[];
}

export interface ProftpdEnvCheck {
  configured: boolean;
  ok?: boolean;
  error?: string;
  osPrettyName?: string;
  proftpdInstalled?: boolean;
  proftpdBin?: string;
  proftpdVersion?: string;
  proftpdStatus?: string;
  hasApt?: boolean;
  hasAcl?: boolean;
  hasOpenssl?: boolean;
  hasCustomConf?: boolean;
  hasPasswdFile?: boolean;
  sudoOk?: boolean;
  sshUid?: number;
  sshGid?: number;
}

export interface VirtualUser {
  username: string;
  disabled: boolean;
  uid: number;
  gid: number;
  note: string;
  homedir: string;
  shell: string;
}

export type LimitPreset = 'full' | 'upload_no_delete' | 'read_only';

export interface DirectoryLimitRule {
  id: string;
  directory: string;
  preset: LimitPreset;
  targetType: 'all' | 'users';
  users: string[];
  note: string;
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
  mtime: number;
  mode: string;
  uid: number;
  gid: number;
}

export interface FileListResponse {
  path: string;
  parentPath: string | null;
  allowedRoots: string[];
  entries: FileEntry[];
}

export type AccessLevel = 'rw' | 'ro' | 'none';

export interface AclUserEntry {
  name: string;
  access: AccessLevel;
  explicit: boolean;
  isOwner: boolean;
  hasDefault: boolean;
  rawPerms: string;
  virtualUsers: string[];
}

export interface FileAclResponse {
  path: string;
  isDirectory: boolean;
  owner: string;
  group: string;
  otherAccess: AccessLevel;
  otherRawPerms: string;
  entries: AclUserEntry[];
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...headers,
      ...(options.headers as Record<string, string> | undefined),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  setup: (username: string, password: string) =>
    request<{ ok: boolean; username: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    request<{ ok: boolean; username: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  changePassword: (oldPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ oldPassword, newPassword }),
    }),

  getSettings: () => request<PublicAppSettings>('/api/settings'),
  saveSettings: (payload: Record<string, unknown>) =>
    request<PublicAppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testConnection: (payload?: Record<string, unknown>) =>
    request<ConnectionTestResult>('/api/settings/test-connection', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  getAuditLogs: (page = 1, pageSize = 15) =>
    request<AuditLogsPage>(`/api/audit-logs?page=${page}&pageSize=${pageSize}`),
  clearAuditLogs: () => request<{ ok: boolean }>('/api/audit-logs', { method: 'DELETE' }),

  getProftpdStatus: () => request<ProftpdStatus>('/api/proftpd/status'),
  getProftpdConfig: () => request<ProftpdConfigResponse>('/api/proftpd/config'),
  saveProftpdConfig: (payload: {
    mode: 'structured' | 'raw';
    structured?: StructuredProftpdConfig;
    raw?: string;
  }) =>
    request<ProftpdConfigResponse & { ok: boolean; backupPath?: string; testOutput?: string }>(
      '/api/proftpd/config',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  proftpdAction: (action: 'test' | 'reload' | 'restart') =>
    request<{ ok: boolean; output?: string }>('/api/proftpd/action', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  getIpAcl: () => request<IpAclResponse>('/api/proftpd/ip-acl'),
  saveIpAcl: (payload: { mode: IpAclMode; entries: IpAclEntry[] }) =>
    request<IpAclResponse & { ok: boolean }>('/api/proftpd/ip-acl', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  checkProftpdEnv: () => request<ProftpdEnvCheck>('/api/proftpd/env-check'),
  installProftpd: () =>
    request<{ ok: boolean; output?: string }>('/api/proftpd/install', { method: 'POST' }),
  runProftpdSetupWizard: (payload: {
    isOfflineLan: boolean;
    lanOptions?: {
      disableReverseDNS?: boolean;
      disableDelayEngine?: boolean;
      allowStoreRestart?: boolean;
      disableWtmpLog?: boolean;
      disableIPv6?: boolean;
      maxInstances?: number;
      timeoutIdle?: number;
    };
    ftpRoot: string;
    passivePortStart: number;
    passivePortEnd: number;
    windowsEncoding: boolean;
    createInitUser: boolean;
    initUsername?: string;
    initPassword?: string;
  }) =>
    request<{ ok: boolean; ftpRoot: string; customConfPath: string }>('/api/proftpd/setup-wizard', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getUsers: () =>
    request<{
      users: VirtualUser[];
      defaultUid: number;
      defaultGid: number;
      allowedRoots: string[];
    }>('/api/users'),
  createUser: (payload: {
    username: string;
    password: string;
    homedir: string;
    note?: string;
    uid?: number;
    gid?: number;
    createHomeDir?: boolean;
  }) =>
    request<{ ok: boolean; user: VirtualUser }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    username: string,
    payload: {
      password?: string;
      homedir?: string;
      note?: string;
      uid?: number;
      gid?: number;
      disabled?: boolean;
    }
  ) =>
    request<{ ok: boolean; user: VirtualUser }>(`/api/users/${encodeURIComponent(username)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteUser: (username: string) =>
    request<{ ok: boolean }>(`/api/users/${encodeURIComponent(username)}`, {
      method: 'DELETE',
    }),

  getLimits: () => request<{ limitsPath: string; rules: DirectoryLimitRule[] }>('/api/limits'),
  saveLimits: (rules: DirectoryLimitRule[]) =>
    request<{ ok: boolean; limitsPath: string; rules: DirectoryLimitRule[] }>('/api/limits', {
      method: 'PUT',
      body: JSON.stringify({ rules }),
    }),

  listFiles: (dirPath?: string) =>
    request<FileListResponse>(
      `/api/files/list${dirPath ? `?path=${encodeURIComponent(dirPath)}` : ''}`
    ),
  listDirs: (dirPath: string) =>
    request<{ path: string; dirs: Array<{ name: string; path: string }> }>(
      `/api/files/dirs?path=${encodeURIComponent(dirPath)}`
    ),
  getFileContent: (filePath: string) =>
    request<{ path: string; size: number; content: string }>(
      `/api/files/content?path=${encodeURIComponent(filePath)}`
    ),
  saveFileContent: (filePath: string, content: string) =>
    request<{ ok: boolean }>('/api/files/content', {
      method: 'PUT',
      body: JSON.stringify({ path: filePath, content }),
    }),
  mkdir: (parentPath: string, name: string) =>
    request<{ ok: boolean; path: string }>('/api/files/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parentPath, name }),
    }),
  touchFile: (parentPath: string, name: string) =>
    request<{ ok: boolean; path: string }>('/api/files/touch', {
      method: 'POST',
      body: JSON.stringify({ parentPath, name }),
    }),
  renameFile: (srcPath: string, newName: string) =>
    request<{ ok: boolean; dest: string }>('/api/files/move', {
      method: 'POST',
      body: JSON.stringify({ mode: 'rename', srcPath, newName }),
    }),
  moveFiles: (sources: string[], targetDir: string) =>
    request<{ ok: boolean; moved: Array<{ from: string; to: string }> }>('/api/files/move', {
      method: 'POST',
      body: JSON.stringify({ mode: 'move', sources, targetDir }),
    }),
  deleteFiles: (paths: string[]) =>
    request<{ ok: boolean; deleted: string[] }>('/api/files', {
      method: 'DELETE',
      body: JSON.stringify({ paths }),
    }),
  chmodFile: (filePath: string, mode: string, recursive = false) =>
    request<{ ok: boolean }>('/api/files/chmod', {
      method: 'POST',
      body: JSON.stringify({ path: filePath, mode, recursive }),
    }),
  getFileAcl: (filePath: string) =>
    request<FileAclResponse>(`/api/files/acl?path=${encodeURIComponent(filePath)}`),
  saveFileAcl: (payload: {
    path: string;
    recursive?: boolean;
    otherAccess?: AccessLevel;
    users: Array<{ name: string; access: AccessLevel | 'inherit' }>;
  }) =>
    request<{ ok: boolean }>('/api/files/acl', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  uploadFiles: (
    dir: string,
    files: FileList | File[],
    onProgress?: (percent: number) => void
  ): Promise<{ ok: boolean; uploaded: string[] }> =>
    new Promise((resolve, reject) => {
      const formData = new FormData();
      for (const file of Array.from(files)) {
        formData.append('files', file, file.name);
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/files/upload?dir=${encodeURIComponent(dir)}`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data);
          } else {
            reject(new Error(data.error || `上传失败 (${xhr.status})`));
          }
        } catch {
          reject(new Error(`上传失败 (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('网络错误，上传中断'));
      xhr.send(formData);
    }),
};
