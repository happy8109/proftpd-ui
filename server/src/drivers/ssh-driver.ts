import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2';
import type {
  ConnectionTestResult,
  ExecResult,
  FileEntry,
  HostDriver,
  ProftpdPaths,
  SshConfig,
} from '../types.js';
import { shellEscape } from '../utils/shell.js';

function expandHome(filePath: string): string {
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

function resolveDefaultPrivateKey(): Buffer | undefined {
  const candidates = [
    path.join(os.homedir(), '.ssh', 'id_ed25519'),
    path.join(os.homedir(), '.ssh', 'id_rsa'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate);
    }
  }
  return undefined;
}

function formatMode(modeNum: number): string {
  return (modeNum & 0o777).toString(8).padStart(3, '0');
}

function mapFileType(modeNum: number): FileEntry['type'] {
  const typeBits = modeNum & 0o170000;
  if (typeBits === 0o040000) return 'directory';
  if (typeBits === 0o100000) return 'file';
  if (typeBits === 0o120000) return 'symlink';
  return 'other';
}

export class SshDriver implements HostDriver {
  constructor(
    private readonly sshConfig: SshConfig,
    private readonly paths: ProftpdPaths
  ) {}

  private buildConnectConfig(): ConnectConfig {
    if (!this.sshConfig.host || !this.sshConfig.username) {
      throw new Error('请先在设置页填写 SSH 服务器地址和用户名');
    }

    const cfg: ConnectConfig = {
      host: this.sshConfig.host,
      port: this.sshConfig.port || 22,
      username: this.sshConfig.username,
      readyTimeout: 10000,
    };

    if (this.sshConfig.authType === 'password') {
      if (!this.sshConfig.password) {
        throw new Error('密码认证模式下请填写 SSH 登录密码');
      }
      cfg.password = this.sshConfig.password;
    } else {
      if (this.sshConfig.privateKey) {
        cfg.privateKey = this.sshConfig.privateKey;
      } else if (this.sshConfig.privateKeyPath) {
        const resolved = expandHome(this.sshConfig.privateKeyPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`找不到 SSH 私钥文件: ${resolved}`);
        }
        cfg.privateKey = fs.readFileSync(resolved);
      } else {
        const autoKey = resolveDefaultPrivateKey();
        if (!autoKey) {
          throw new Error('未找到默认 SSH 私钥（~/.ssh/id_ed25519 或 id_rsa），请在设置页指定私钥路径或粘贴私钥');
        }
        cfg.privateKey = autoKey;
      }
      if (this.sshConfig.passphrase) {
        cfg.passphrase = this.sshConfig.passphrase;
      }
    }

    return cfg;
  }

  private async withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const cfg = this.buildConnectConfig();
    const client = new Client();

    await new Promise<void>((resolve, reject) => {
      client
        .once('ready', () => resolve())
        .once('error', (err) => reject(err))
        .connect(cfg);
    });

    try {
      return await fn(client);
    } finally {
      client.end();
    }
  }

  private async withSftp<T>(fn: (sftp: SFTPWrapper, client: Client) => Promise<T>): Promise<T> {
    return this.withClient(async (client) => {
      const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
        client.sftp((err, sftpClient) => {
          if (err) reject(err);
          else resolve(sftpClient);
        });
      });
      return fn(sftp, client);
    });
  }

  private execOnClient(
    client: Client,
    command: string,
    stdinData?: string
  ): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) {
          reject(err);
          return;
        }
        let stdout = '';
        let stderr = '';

        stream.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        stream.on('close', (code: number | null) => {
          resolve({ code: code ?? 0, stdout, stderr });
        });
        stream.on('error', reject);

        if (stdinData !== undefined) {
          stream.write(stdinData);
          stream.end();
        }
      });
    });
  }

  async exec(command: string, options?: { sudo?: boolean }): Promise<ExecResult> {
    return this.withClient(async (client) => {
      if (!options?.sudo) {
        return this.execOnClient(client, command);
      }

      if (this.sshConfig.sudoPassword) {
        const wrapped = `sudo -S -p '' sh -c ${shellEscape(command)}`;
        return this.execOnClient(client, wrapped, `${this.sshConfig.sudoPassword}\n`);
      }

      const wrapped = `sudo -n sh -c ${shellEscape(command)}`;
      return this.execOnClient(client, wrapped);
    });
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      return await this.withClient(async (client) => {
        const bin = shellEscape(this.paths.proftpdBin || '/usr/sbin/proftpd');
        const probeCmd = [
          'echo "HOST=$(hostname)"',
          `echo "VER=$(${bin} -v 2>&1 | head -n 1)"`,
          'echo "STATUS=$(systemctl is-active proftpd 2>&1 || true)"',
        ].join('; ');

        const res = await this.execOnClient(client, probeCmd);
        const lines = res.stdout.split('\n');
        const map = new Map<string, string>();
        for (const line of lines) {
          const idx = line.indexOf('=');
          if (idx > 0) {
            map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
          }
        }

        let sudoOk = false;
        if (this.sshConfig.sudoPassword) {
          const sudoRes = await this.execOnClient(
            client,
            `sudo -S -p '' true`,
            `${this.sshConfig.sudoPassword}\n`
          );
          sudoOk = sudoRes.code === 0;
        } else {
          const sudoRes = await this.execOnClient(client, 'sudo -n true');
          sudoOk = sudoRes.code === 0;
        }

        return {
          ok: true,
          message: 'SSH 连接成功',
          hostname: map.get('HOST') || this.sshConfig.host,
          proftpdVersion: map.get('VER') || '未知',
          proftpdStatus: map.get('STATUS') || 'unknown',
          sudoOk,
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        message: `SSH 连接失败: ${msg}`,
      };
    }
  }

  async readTextFile(filePath: string, options?: { sudo?: boolean }): Promise<string> {
    if (options?.sudo) {
      const res = await this.exec(`cat ${shellEscape(filePath)}`, { sudo: true });
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || `读取文件失败: ${filePath}`);
      }
      return res.stdout;
    }

    return this.withSftp(
      (sftp) =>
        new Promise<string>((resolve, reject) => {
          sftp.readFile(filePath, 'utf8', (err, data) => {
            if (err) reject(err);
            else resolve(typeof data === 'string' ? data : data.toString('utf8'));
          });
        })
    );
  }

  async writeTextFile(
    filePath: string,
    content: string,
    options?: { sudo?: boolean; mode?: string }
  ): Promise<void> {
    if (options?.sudo) {
      const b64 = Buffer.from(content, 'utf8').toString('base64');
      const modeCmd = options.mode
        ? ` && chmod ${shellEscape(options.mode)} ${shellEscape(filePath)}`
        : '';
      const cmd = `printf %s ${shellEscape(b64)} | base64 -d > ${shellEscape(filePath)}${modeCmd}`;
      const res = await this.exec(cmd, { sudo: true });
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || `写入文件失败: ${filePath}`);
      }
      return;
    }

    await this.withSftp(
      (sftp) =>
        new Promise<void>((resolve, reject) => {
          sftp.writeFile(filePath, content, { encoding: 'utf8' }, (err) => {
            if (err) reject(err);
            else resolve();
          });
        })
    );
  }

  async listDir(dirPath: string): Promise<FileEntry[]> {
    return this.withSftp(
      (sftp) =>
        new Promise<FileEntry[]>((resolve, reject) => {
          sftp.readdir(dirPath, (err, list) => {
            if (err) {
              reject(err);
              return;
            }
            const cleanDir = dirPath === '/' ? '' : dirPath.replace(/\/+$/, '');
            const entries: FileEntry[] = list.map((item) => ({
              name: item.filename,
              path: `${cleanDir}/${item.filename}`,
              type: mapFileType(item.attrs.mode),
              size: item.attrs.size,
              mtime: item.attrs.mtime * 1000,
              mode: formatMode(item.attrs.mode),
              uid: item.attrs.uid,
              gid: item.attrs.gid,
            }));
            resolve(entries);
          });
        })
    );
  }

  async stat(targetPath: string): Promise<FileEntry> {
    return this.withSftp(
      (sftp) =>
        new Promise<FileEntry>((resolve, reject) => {
          sftp.stat(targetPath, (err, stats) => {
            if (err) {
              reject(err);
              return;
            }
            resolve({
              name: path.posix.basename(targetPath) || '/',
              path: targetPath,
              type: mapFileType(stats.mode),
              size: stats.size,
              mtime: stats.mtime * 1000,
              mode: formatMode(stats.mode),
              uid: stats.uid,
              gid: stats.gid,
            });
          });
        })
    );
  }

  async mkdir(dirPath: string): Promise<void> {
    const res = await this.exec(`mkdir -p ${shellEscape(dirPath)}`);
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `创建目录失败: ${dirPath}`);
    }
  }

  private execOnClientRaw(
    client: Client,
    command: string
  ): Promise<{ code: number; stdout: Buffer; stderr: string }> {
    return new Promise((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) {
          reject(err);
          return;
        }
        const chunks: Buffer[] = [];
        let stderr = '';

        stream.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        stream.on('close', (code: number | null) => {
          resolve({ code: code ?? 0, stdout: Buffer.concat(chunks), stderr });
        });
        stream.on('error', reject);
      });
    });
  }

  private bufferToBashAnsiC(buf: Buffer): string {
    let hex = '';
    for (const byte of buf) {
      hex += `\\x${byte.toString(16).padStart(2, '0')}`;
    }
    return `$'${hex}'`;
  }

  /**
   * Pure Node.js + POSIX find: resolve a display path containing U+FFFD back to its exact raw bytes on disk.
   */
  private async resolveMalformedPathBytes(targetPath: string): Promise<Buffer> {
    const dir = path.posix.dirname(targetPath);
    const expectedName = path.posix.basename(targetPath);

    const rawRes = await this.withClient((client) =>
      this.execOnClientRaw(client, `find ${shellEscape(dir)} -maxdepth 1 -mindepth 1 -print0`)
    );
    if (rawRes.code !== 0) {
      throw new Error(rawRes.stderr.trim() || `无法列举目录: ${dir}`);
    }

    const parts: Buffer[] = [];
    let start = 0;
    for (let i = 0; i < rawRes.stdout.length; i++) {
      if (rawRes.stdout[i] === 0) {
        if (i > start) parts.push(rawRes.stdout.subarray(start, i));
        start = i + 1;
      }
    }

    for (const fullBuf of parts) {
      const lastSlash = fullBuf.lastIndexOf(0x2f);
      const nameBuf = lastSlash >= 0 ? fullBuf.subarray(lastSlash + 1) : fullBuf;
      if (nameBuf.toString('utf8') === expectedName) {
        return fullBuf;
      }
    }

    throw new Error(`找不到匹配的文件: ${targetPath}`);
  }

  private async removeMalformedPath(targetPath: string): Promise<void> {
    const rawPathBuf = await this.resolveMalformedPathBytes(targetPath);
    const bashArg = this.bufferToBashAnsiC(rawPathBuf);
    const cmd = `bash -c ${shellEscape(`rm -rf -- ${bashArg}`)}`;

    const res = await this.exec(cmd);
    if (res.code === 0) return;

    const sudoRes = await this.exec(cmd, { sudo: true });
    if (sudoRes.code === 0) return;
    throw new Error(sudoRes.stderr.trim() || res.stderr.trim() || `删除乱码文件失败: ${targetPath}`);
  }

  async remove(targetPath: string, recursive = false): Promise<void> {
    if (targetPath.includes('\ufffd')) {
      await this.removeMalformedPath(targetPath);
      return;
    }

    const flag = recursive ? '-rf' : '-f';
    const cmd = `rm ${flag} ${shellEscape(targetPath)}`;
    const res = await this.exec(cmd);
    if (res.code === 0) return;

    const firstErr = res.stderr.trim();
    const isPermErr = /permission denied|operation not permitted|权限不够|不允许的操作/i.test(firstErr);
    if (isPermErr) {
      const sudoRes = await this.exec(cmd, { sudo: true });
      if (sudoRes.code === 0) return;
      throw new Error(
        `权限不够，无法删除 ${targetPath}（子目录可能由其他 FTP 账号创建）。请在「系统设置 -> 高级设置」中填写 sudo 密码或配置免密 sudo 后重试。\n原始错误：${firstErr}`
      );
    }

    throw new Error(firstErr || `删除失败: ${targetPath}`);
  }

  async move(srcPath: string, destPath: string): Promise<void> {
    if (srcPath.includes('\ufffd')) {
      const rawSrcBuf = await this.resolveMalformedPathBytes(srcPath);
      const srcArg = this.bufferToBashAnsiC(rawSrcBuf);
      const destArg = this.bufferToBashAnsiC(Buffer.from(destPath, 'utf8'));
      const cmd = `bash -c ${shellEscape(`mv -- ${srcArg} ${destArg}`)}`;

      const res = await this.exec(cmd);
      if (res.code === 0) return;
      const sudoRes = await this.exec(cmd, { sudo: true });
      if (sudoRes.code === 0) return;
      throw new Error(sudoRes.stderr.trim() || res.stderr.trim() || `移动乱码文件失败: ${srcPath}`);
    }

    try {
      await this.withSftp(
        (sftp) =>
          new Promise<void>((resolve, reject) => {
            sftp.rename(srcPath, destPath, (err) => {
              if (err) reject(err);
              else resolve();
            });
          })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission denied|failure|权限不够/i.test(msg)) {
        const res = await this.exec(`mv ${shellEscape(srcPath)} ${shellEscape(destPath)}`, {
          sudo: true,
        });
        if (res.code === 0) return;
      }
      throw err;
    }
  }

  async chmod(targetPath: string, mode: string, recursive = false): Promise<void> {
    if (!/^[0-7]{3,4}$/.test(mode)) {
      throw new Error(`无效的权限值: ${mode}`);
    }
    const flag = recursive ? '-R ' : '';
    const res = await this.exec(`chmod ${flag}${shellEscape(mode)} ${shellEscape(targetPath)}`);
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `修改权限失败: ${targetPath}`);
    }
  }

  async chown(targetPath: string, uid: number, gid: number, recursive = false): Promise<void> {
    const flag = recursive ? '-R ' : '';
    const res = await this.exec(
      `chown ${flag}${Number(uid)}:${Number(gid)} ${shellEscape(targetPath)}`,
      { sudo: true }
    );
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `修改属主失败: ${targetPath}`);
    }
  }

  async createReadStream(filePath: string): Promise<Readable> {
    const cfg = this.buildConnectConfig();
    const client = new Client();

    await new Promise<void>((resolve, reject) => {
      client
        .once('ready', () => resolve())
        .once('error', (err) => reject(err))
        .connect(cfg);
    });

    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((err, sftpClient) => {
        if (err) {
          client.end();
          reject(err);
        } else {
          resolve(sftpClient);
        }
      });
    });

    const stream = sftp.createReadStream(filePath);
    stream.once('close', () => client.end());
    stream.once('error', () => client.end());
    return stream;
  }

  async createWriteStream(filePath: string): Promise<Writable> {
    const cfg = this.buildConnectConfig();
    const client = new Client();

    await new Promise<void>((resolve, reject) => {
      client
        .once('ready', () => resolve())
        .once('error', (err) => reject(err))
        .connect(cfg);
    });

    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((err, sftpClient) => {
        if (err) {
          client.end();
          reject(err);
        } else {
          resolve(sftpClient);
        }
      });
    });

    const stream = sftp.createWriteStream(filePath);
    stream.once('close', () => client.end());
    stream.once('error', () => client.end());
    return stream;
  }
}
