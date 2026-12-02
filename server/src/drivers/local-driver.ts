import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type {
  ConnectionTestResult,
  ExecResult,
  FileEntry,
  HostDriver,
  ProftpdPaths,
} from '../types.js';
import { shellEscape } from '../utils/shell.js';

function isRunningAsRoot(): boolean {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

function mapStatsToEntry(targetPath: string, name: string, stats: fs.Stats): FileEntry {
  let type: FileEntry['type'] = 'other';
  if (stats.isDirectory()) type = 'directory';
  else if (stats.isFile()) type = 'file';
  else if (stats.isSymbolicLink()) type = 'symlink';

  return {
    name,
    path: targetPath,
    type,
    size: stats.size,
    mtime: stats.mtimeMs,
    mode: (stats.mode & 0o777).toString(8).padStart(3, '0'),
    uid: stats.uid,
    gid: stats.gid,
  };
}

export class LocalDriver implements HostDriver {
  constructor(
    private readonly paths: ProftpdPaths,
    private readonly sudoPassword?: string
  ) {}

  private runShell(command: string, options?: { sudo?: boolean }): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      const needSudo = Boolean(options?.sudo) && !isRunningAsRoot() && process.platform !== 'win32';
      let bin = 'sh';
      let args = ['-c', command];
      let stdinData: string | undefined;

      if (needSudo) {
        bin = 'sudo';
        if (this.sudoPassword) {
          args = ['-S', '-p', '', 'sh', '-c', command];
          stdinData = `${this.sudoPassword}\n`;
        } else {
          args = ['-n', 'sh', '-c', command];
        }
      }

      const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (code) => {
        resolve({ code: code ?? 0, stdout, stderr });
      });

      if (stdinData !== undefined) {
        child.stdin.write(stdinData);
      }
      child.stdin.end();
    });
  }

  async exec(command: string, options?: { sudo?: boolean }): Promise<ExecResult> {
    return this.runShell(command, options);
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const bin = shellEscape(this.paths.proftpdBin || '/usr/sbin/proftpd');
      const verRes = await this.exec(`${bin} -v 2>&1 | head -n 1`);
      const statusRes = await this.exec('systemctl is-active proftpd 2>&1 || true');

      let sudoOk = isRunningAsRoot();
      if (!sudoOk) {
        const sudoRes = await this.exec('true', { sudo: true });
        sudoOk = sudoRes.code === 0;
      }

      return {
        ok: true,
        message: '本机直连模式就绪',
        hostname: os.hostname(),
        proftpdVersion: verRes.stdout.trim() || '未知',
        proftpdStatus: statusRes.stdout.trim() || 'unknown',
        sudoOk,
      };
    } catch (err) {
      return {
        ok: false,
        message: `本机检测失败: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async readTextFile(filePath: string, options?: { sudo?: boolean }): Promise<string> {
    if (options?.sudo && !isRunningAsRoot()) {
      const res = await this.exec(`cat ${shellEscape(filePath)}`, { sudo: true });
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || `读取文件失败: ${filePath}`);
      }
      return res.stdout;
    }
    return fsp.readFile(filePath, 'utf8');
  }

  async writeTextFile(
    filePath: string,
    content: string,
    options?: { sudo?: boolean; mode?: string }
  ): Promise<void> {
    if (options?.sudo && !isRunningAsRoot()) {
      const b64 = Buffer.from(content, 'utf8').toString('base64');
      const modeCmd = options.mode
        ? ` && chmod ${shellEscape(options.mode)} ${shellEscape(filePath)}`
        : '';
      const res = await this.exec(
        `printf %s ${shellEscape(b64)} | base64 -d > ${shellEscape(filePath)}${modeCmd}`,
        { sudo: true }
      );
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || `写入文件失败: ${filePath}`);
      }
      return;
    }

    await fsp.writeFile(filePath, content, 'utf8');
    if (options?.mode && process.platform !== 'win32') {
      await fsp.chmod(filePath, parseInt(options.mode, 8));
    }
  }

  async listDir(dirPath: string): Promise<FileEntry[]> {
    const names = await fsp.readdir(dirPath);
    const cleanDir = dirPath === '/' ? '' : dirPath.replace(/\/+$/, '');
    const entries: FileEntry[] = [];

    for (const name of names) {
      const fullPath = `${cleanDir}/${name}`;
      try {
        const stats = await fsp.lstat(fullPath);
        entries.push(mapStatsToEntry(fullPath, name, stats));
      } catch {
        // Skip unreadable entries
      }
    }
    return entries;
  }

  async stat(targetPath: string): Promise<FileEntry> {
    const stats = await fsp.stat(targetPath);
    return mapStatsToEntry(targetPath, path.posix.basename(targetPath) || '/', stats);
  }

  async mkdir(dirPath: string): Promise<void> {
    await fsp.mkdir(dirPath, { recursive: true });
  }

  async remove(targetPath: string, recursive = false): Promise<void> {
    try {
      await fsp.rm(targetPath, { recursive, force: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EACCES' || code === 'EPERM') && !isRunningAsRoot() && process.platform !== 'win32') {
        const flag = recursive ? '-rf' : '-f';
        const res = await this.exec(`rm ${flag} ${shellEscape(targetPath)}`, { sudo: true });
        if (res.code === 0) return;
      }
      throw err;
    }
  }

  async move(srcPath: string, destPath: string): Promise<void> {
    try {
      await fsp.rename(srcPath, destPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EXDEV') {
        await fsp.cp(srcPath, destPath, { recursive: true });
        await fsp.rm(srcPath, { recursive: true, force: true });
        return;
      }
      if ((code === 'EACCES' || code === 'EPERM') && !isRunningAsRoot() && process.platform !== 'win32') {
        const res = await this.exec(`mv ${shellEscape(srcPath)} ${shellEscape(destPath)}`, { sudo: true });
        if (res.code === 0) return;
      }
      throw err;
    }
  }

  async chmod(targetPath: string, mode: string, recursive = false): Promise<void> {
    if (!/^[0-7]{3,4}$/.test(mode)) {
      throw new Error(`无效的权限值: ${mode}`);
    }
    if (recursive) {
      const res = await this.exec(`chmod -R ${shellEscape(mode)} ${shellEscape(targetPath)}`);
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || `修改权限失败: ${targetPath}`);
      }
      return;
    }
    await fsp.chmod(targetPath, parseInt(mode, 8));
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
    return fs.createReadStream(filePath);
  }

  async createWriteStream(filePath: string): Promise<Writable> {
    return fs.createWriteStream(filePath);
  }
}
