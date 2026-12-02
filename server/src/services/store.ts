import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AppSettings,
  AuditLogEntry,
  PublicAppSettings,
  SshConfig,
} from '../types.js';
import {
  decryptSecret,
  encryptSecret,
  generateSecretHex,
  hashPassword,
  verifyPassword,
} from '../utils/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../../../data');

interface AuthFileData {
  initialized: boolean;
  username: string;
  passwordHash: string;
  jwtSecret: string;
  encryptionKey: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  mode: 'ssh',
  ssh: {
    host: '',
    port: 22,
    username: '',
    authType: 'key',
    privateKeyPath: '',
    privateKey: '',
    passphrase: '',
    password: '',
    sudoPassword: '',
  },
  paths: {
    customConf: '/etc/proftpd/conf.d/custom.conf',
    limitsConf: '/etc/proftpd/conf.d/ui-limits.conf',
    ipAclConf: '/etc/proftpd/conf.d/ui-ip-acl.conf',
    passwdFile: '/etc/proftpd/ftpd.passwd',
    groupFile: '/etc/proftpd/ftpd.group',
    proftpdBin: '/usr/sbin/proftpd',
  },
  allowedRoots: ['/srv/ftp'],
  defaultUid: 1000,
  defaultGid: 1000,
};

export interface SettingsUpdateInput {
  mode?: 'ssh' | 'local';
  ssh?: Partial<SshConfig> & {
    clearPassword?: boolean;
    clearPrivateKey?: boolean;
    clearPassphrase?: boolean;
    clearSudoPassword?: boolean;
  };
  paths?: Partial<AppSettings['paths']>;
  allowedRoots?: string[];
  defaultUid?: number;
  defaultGid?: number;
}

export class DataStore {
  private readonly dataDir: string;
  private readonly authFile: string;
  private readonly settingsFile: string;
  private readonly auditFile: string;
  private authData: AuthFileData;

  constructor(dataDir?: string) {
    this.dataDir = dataDir || process.env.PROFTPD_UI_DATA_DIR || DEFAULT_DATA_DIR;
    this.authFile = path.join(this.dataDir, 'auth.json');
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.auditFile = path.join(this.dataDir, 'audit.log.jsonl');

    fs.mkdirSync(this.dataDir, { recursive: true });
    this.authData = this.loadOrInitAuth();
  }

  private writeJsonSecure(filePath: string, data: unknown): void {
    const content = JSON.stringify(data, null, 2);
    fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  }

  private loadOrInitAuth(): AuthFileData {
    if (fs.existsSync(this.authFile)) {
      const raw = fs.readFileSync(this.authFile, 'utf8');
      return JSON.parse(raw) as AuthFileData;
    }

    const now = new Date().toISOString();
    const initPassword = process.env.ADMIN_INIT_PASSWORD?.trim();
    const initUsername = process.env.ADMIN_INIT_USERNAME?.trim() || 'admin';

    const auth: AuthFileData = {
      initialized: Boolean(initPassword),
      username: initUsername,
      passwordHash: initPassword ? hashPassword(initPassword) : '',
      jwtSecret: generateSecretHex(32),
      encryptionKey: generateSecretHex(32),
      createdAt: now,
      updatedAt: now,
    };
    this.writeJsonSecure(this.authFile, auth);
    return auth;
  }

  getJwtSecret(): string {
    return this.authData.jwtSecret;
  }

  isInitialized(): boolean {
    return this.authData.initialized;
  }

  getAdminUsername(): string {
    return this.authData.username;
  }

  setupAdmin(username: string, password: string): void {
    if (this.authData.initialized) {
      throw new Error('管理员账号已初始化，请直接登录');
    }
    const cleanUser = username.trim();
    if (!cleanUser || cleanUser.length < 2) {
      throw new Error('用户名至少需要 2 个字符');
    }
    if (!password || password.length < 6) {
      throw new Error('密码至少需要 6 位');
    }
    this.authData = {
      ...this.authData,
      initialized: true,
      username: cleanUser,
      passwordHash: hashPassword(password),
      updatedAt: new Date().toISOString(),
    };
    this.writeJsonSecure(this.authFile, this.authData);
  }

  verifyAdmin(username: string, password: string): boolean {
    if (!this.authData.initialized) return false;
    if (username.trim() !== this.authData.username) return false;
    return verifyPassword(password, this.authData.passwordHash);
  }

  changeAdminPassword(oldPassword: string, newPassword: string): void {
    if (!verifyPassword(oldPassword, this.authData.passwordHash)) {
      throw new Error('当前密码不正确');
    }
    if (!newPassword || newPassword.length < 6) {
      throw new Error('新密码至少需要 6 位');
    }
    this.authData = {
      ...this.authData,
      passwordHash: hashPassword(newPassword),
      updatedAt: new Date().toISOString(),
    };
    this.writeJsonSecure(this.authFile, this.authData);
  }

  getSettings(): AppSettings {
    if (!fs.existsSync(this.settingsFile)) {
      return structuredClone(DEFAULT_SETTINGS);
    }
    const raw = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) as Partial<AppSettings>;
    const key = this.authData.encryptionKey;

    const ssh: SshConfig = {
      ...DEFAULT_SETTINGS.ssh,
      ...(raw.ssh || {}),
      password: decryptSecret(raw.ssh?.password || '', key),
      privateKey: decryptSecret(raw.ssh?.privateKey || '', key),
      passphrase: decryptSecret(raw.ssh?.passphrase || '', key),
      sudoPassword: decryptSecret(raw.ssh?.sudoPassword || '', key),
    };

    return {
      mode: raw.mode || DEFAULT_SETTINGS.mode,
      ssh,
      paths: {
        ...DEFAULT_SETTINGS.paths,
        ...(raw.paths || {}),
      },
      allowedRoots:
        Array.isArray(raw.allowedRoots) && raw.allowedRoots.length > 0
          ? raw.allowedRoots
          : [...DEFAULT_SETTINGS.allowedRoots],
      defaultUid: typeof raw.defaultUid === 'number' ? raw.defaultUid : DEFAULT_SETTINGS.defaultUid,
      defaultGid: typeof raw.defaultGid === 'number' ? raw.defaultGid : DEFAULT_SETTINGS.defaultGid,
    };
  }

  getPublicSettings(): PublicAppSettings {
    const s = this.getSettings();
    return {
      mode: s.mode,
      ssh: {
        host: s.ssh.host,
        port: s.ssh.port,
        username: s.ssh.username,
        authType: s.ssh.authType,
        privateKeyPath: s.ssh.privateKeyPath,
        hasPassword: Boolean(s.ssh.password),
        hasPrivateKey: Boolean(s.ssh.privateKey),
        hasPassphrase: Boolean(s.ssh.passphrase),
        hasSudoPassword: Boolean(s.ssh.sudoPassword),
      },
      paths: s.paths,
      allowedRoots: s.allowedRoots,
      defaultUid: s.defaultUid,
      defaultGid: s.defaultGid,
    };
  }

  saveSettings(update: SettingsUpdateInput): PublicAppSettings {
    const current = this.getSettings();
    const sshUpdate = update.ssh || {};

    const nextSsh: SshConfig = {
      host: sshUpdate.host !== undefined ? sshUpdate.host.trim() : current.ssh.host,
      port: sshUpdate.port !== undefined ? Number(sshUpdate.port) || 22 : current.ssh.port,
      username: sshUpdate.username !== undefined ? sshUpdate.username.trim() : current.ssh.username,
      authType: sshUpdate.authType ?? current.ssh.authType,
      privateKeyPath:
        sshUpdate.privateKeyPath !== undefined
          ? sshUpdate.privateKeyPath.trim()
          : current.ssh.privateKeyPath,
      password: sshUpdate.clearPassword
        ? ''
        : sshUpdate.password
          ? sshUpdate.password
          : current.ssh.password,
      privateKey: sshUpdate.clearPrivateKey
        ? ''
        : sshUpdate.privateKey
          ? sshUpdate.privateKey
          : current.ssh.privateKey,
      passphrase: sshUpdate.clearPassphrase
        ? ''
        : sshUpdate.passphrase
          ? sshUpdate.passphrase
          : current.ssh.passphrase,
      sudoPassword: sshUpdate.clearSudoPassword
        ? ''
        : sshUpdate.sudoPassword
          ? sshUpdate.sudoPassword
          : current.ssh.sudoPassword,
    };

    const nextRoots =
      update.allowedRoots !== undefined
        ? update.allowedRoots.map((r) => r.trim()).filter(Boolean)
        : current.allowedRoots;

    const next: AppSettings = {
      mode: update.mode ?? current.mode,
      ssh: nextSsh,
      paths: {
        ...current.paths,
        ...(update.paths || {}),
      },
      allowedRoots: nextRoots.length > 0 ? nextRoots : ['/srv/ftp'],
      defaultUid: update.defaultUid !== undefined ? Number(update.defaultUid) : current.defaultUid,
      defaultGid: update.defaultGid !== undefined ? Number(update.defaultGid) : current.defaultGid,
    };

    const key = this.authData.encryptionKey;
    const persisted: AppSettings = {
      ...next,
      ssh: {
        ...next.ssh,
        password: encryptSecret(next.ssh.password || '', key),
        privateKey: encryptSecret(next.ssh.privateKey || '', key),
        passphrase: encryptSecret(next.ssh.passphrase || '', key),
        sudoPassword: encryptSecret(next.ssh.sudoPassword || '', key),
      },
    };

    this.writeJsonSecure(this.settingsFile, persisted);
    return this.getPublicSettings();
  }

  appendAuditLog(entry: Omit<AuditLogEntry, 'timestamp'>): void {
    const record: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      ...entry,
    };
    fs.appendFileSync(this.auditFile, `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  getAuditLogs(
    page = 1,
    pageSize = 15
  ): { logs: AuditLogEntry[]; total: number; page: number; pageSize: number; totalPages: number } {
    const safePageSize = Math.min(Math.max(Number(pageSize) || 15, 1), 100);
    if (!fs.existsSync(this.auditFile)) {
      return { logs: [], total: 0, page: 1, pageSize: safePageSize, totalPages: 1 };
    }
    const lines = fs
      .readFileSync(this.auditFile, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const all: AuditLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        all.push(JSON.parse(lines[i]) as AuditLogEntry);
      } catch {
        // ignore malformed lines
      }
    }

    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
    const start = (safePage - 1) * safePageSize;

    return {
      logs: all.slice(start, start + safePageSize),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  clearAuditLogs(): void {
    fs.writeFileSync(this.auditFile, '', { encoding: 'utf8', mode: 0o600 });
  }
}

export const store = new DataStore();
