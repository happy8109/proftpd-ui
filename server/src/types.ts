import type { Readable, Writable } from 'node:stream';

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

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  hostname?: string;
  proftpdVersion?: string;
  proftpdStatus?: string;
  sudoOk?: boolean;
}

export interface HostDriver {
  testConnection(): Promise<ConnectionTestResult>;
  exec(command: string, options?: { sudo?: boolean }): Promise<ExecResult>;
  readTextFile(filePath: string, options?: { sudo?: boolean }): Promise<string>;
  writeTextFile(
    filePath: string,
    content: string,
    options?: { sudo?: boolean; mode?: string }
  ): Promise<void>;
  listDir(dirPath: string): Promise<FileEntry[]>;
  stat(targetPath: string): Promise<FileEntry>;
  mkdir(dirPath: string): Promise<void>;
  remove(targetPath: string, recursive?: boolean): Promise<void>;
  move(srcPath: string, destPath: string): Promise<void>;
  chmod(targetPath: string, mode: string, recursive?: boolean): Promise<void>;
  chown(targetPath: string, uid: number, gid: number, recursive?: boolean): Promise<void>;
  createReadStream(filePath: string): Promise<Readable>;
  createWriteStream(filePath: string): Promise<Writable>;
}

export type RunMode = 'ssh' | 'local';
export type SshAuthType = 'key' | 'password';

export interface SshConfig {
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  privateKeyPath: string;
  privateKey?: string;
  passphrase?: string;
  password?: string;
  sudoPassword?: string;
}

export interface ProftpdPaths {
  customConf: string;
  limitsConf: string;
  ipAclConf: string;
  passwdFile: string;
  groupFile: string;
  proftpdBin: string;
}

export interface AppSettings {
  mode: RunMode;
  ssh: SshConfig;
  paths: ProftpdPaths;
  allowedRoots: string[];
  defaultUid: number;
  defaultGid: number;
}

export interface PublicAppSettings {
  mode: RunMode;
  ssh: {
    host: string;
    port: number;
    username: string;
    authType: SshAuthType;
    privateKeyPath: string;
    hasPassword: boolean;
    hasPrivateKey: boolean;
    hasPassphrase: boolean;
    hasSudoPassword: boolean;
  };
  paths: ProftpdPaths;
  allowedRoots: string[];
  defaultUid: number;
  defaultGid: number;
}

export interface AuditLogEntry {
  timestamp: string;
  actor: string;
  action: string;
  detail: string;
  ip?: string;
  ok: boolean;
}
