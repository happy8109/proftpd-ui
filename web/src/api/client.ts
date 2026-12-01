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
  umask: string;
  requireValidShell: boolean;
}

export interface ProftpdConfigResponse {
  configPath: string;
  raw: string;
  structured: StructuredProftpdConfig;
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

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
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
  getAuditLogs: (limit = 30) => request<{ logs: AuditLogEntry[] }>(`/api/audit-logs?limit=${limit}`),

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
};
