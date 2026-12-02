import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { createDriver } from '../drivers/index.js';
import {
  levelToDirDefaultPerms,
  levelToPerms,
  parseGetfaclOutput,
  validateAclUserName,
  type AccessLevel,
} from '../services/acl.js';
import { parseFtpdPasswd } from '../services/proftpd-users.js';
import { store } from '../services/store.js';
import type { AppSettings, HostDriver } from '../types.js';
import { normalizeAndValidatePath, shellEscape } from '../utils/shell.js';

const MAX_EDIT_SIZE = 2 * 1024 * 1024; // 2MB

/**
 * Ensure newly created folders/files inherit write access for the parent directory's owner
 * (e.g. 1panel-ftp / UID 10000) and configured defaultUid — works via setfacl even without sudo,
 * and also aligns ownership via chown when running as root or with sudo available.
 */
async function alignNewEntryPermissions(
  driver: HostDriver,
  targetPath: string,
  parentPath: string,
  isDirectory: boolean,
  settings: AppSettings
): Promise<void> {
  try {
    const parentStat = await driver.stat(parentPath);
    const targetStat = await driver.stat(targetPath);

    const uidsToGrant = new Set<number>();
    if (parentStat.uid && parentStat.uid !== targetStat.uid) {
      uidsToGrant.add(parentStat.uid);
    }
    if (settings.defaultUid && settings.defaultUid !== targetStat.uid) {
      uidsToGrant.add(settings.defaultUid);
    }

    if (uidsToGrant.size === 0) return;

    const perms = isDirectory ? 'rwx' : 'rw-';
    const cmds: string[] = [];
    for (const uid of uidsToGrant) {
      cmds.push(`setfacl -m ${shellEscape(`u:${uid}:${perms}`)} ${shellEscape(targetPath)}`);
      if (isDirectory) {
        cmds.push(`setfacl -d -m ${shellEscape(`u:${uid}:rwx`)} ${shellEscape(targetPath)}`);
      }
    }
    if (isDirectory) {
      cmds.push(`setfacl -d -m ${shellEscape(`u:${targetStat.uid}:rwx`)} ${shellEscape(targetPath)}`);
    }

    await driver.exec(cmds.join(' && '));

    // Best-effort ownership alignment when sudo/root is available
    const targetUid = parentStat.uid || settings.defaultUid;
    const targetGid = parentStat.gid || settings.defaultGid;
    if (targetUid && targetGid && (targetUid !== targetStat.uid || targetGid !== targetStat.gid)) {
      try {
        await driver.chown(targetPath, targetUid, targetGid, false);
      } catch {
        // Non-fatal: ACL already grants full rwx without requiring sudo
      }
    }
  } catch {
    // Non-fatal fallback
  }
}

function validateItemName(name: string): string {
  const clean = name.trim();
  if (!clean || clean === '.' || clean === '..' || /[/\\\0\r\n]/.test(clean)) {
    throw new Error('名称不能为空，且不能包含斜杠或非法字符');
  }
  return clean;
}

function isProtectedRoot(targetPath: string, allowedRoots: string[]): boolean {
  const cleanTarget = targetPath.replace(/\/+$/, '') || '/';
  return allowedRoots.some((r) => {
    const cleanRoot = path.posix.normalize(r.trim()).replace(/\/+$/, '') || '/';
    return cleanTarget === cleanRoot;
  });
}

export async function filesRoutes(app: FastifyInstance): Promise<void> {
  function requireConfigured() {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      throw new Error('NOT_CONFIGURED');
    }
    return { settings, driver: createDriver(settings) };
  }

  app.get('/api/files/roots', { preHandler: [app.authenticate] }, async () => {
    const settings = store.getSettings();
    const configured =
      settings.mode === 'local' || Boolean(settings.ssh.host && settings.ssh.username);
    return {
      configured,
      allowedRoots: settings.allowedRoots,
    };
  });

  app.get<{ Querystring: { path?: string } }>(
    '/api/files/list',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const requested = request.query.path || settings.allowedRoots[0] || '/srv/ftp';
        const safePath = normalizeAndValidatePath(requested, settings.allowedRoots);

        const entries = await driver.listDir(safePath);
        entries.sort((a, b) => {
          if (a.type === 'directory' && b.type !== 'directory') return -1;
          if (a.type !== 'directory' && b.type === 'directory') return 1;
          return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
        });

        const parentCandidate = path.posix.dirname(safePath);
        let parentPath: string | null = null;
        if (parentCandidate !== safePath) {
          try {
            parentPath = normalizeAndValidatePath(parentCandidate, settings.allowedRoots);
          } catch {
            parentPath = null;
          }
        }

        return {
          path: safePath,
          parentPath,
          allowedRoots: settings.allowedRoots,
          entries,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'NOT_CONFIGURED') {
          reply.code(400);
          return { error: '尚未配置目标 FTP 服务器，请先前往“系统设置”完成配置', notConfigured: true };
        }
        reply.code(400);
        return { error: msg };
      }
    }
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/files/dirs',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const requested = request.query.path || settings.allowedRoots[0] || '/srv/ftp';
        const safePath = normalizeAndValidatePath(requested, settings.allowedRoots);

        const entries = await driver.listDir(safePath);
        const dirs = entries
          .filter((e) => e.type === 'directory')
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
          .map((d) => ({ name: d.name, path: d.path }));

        return { path: safePath, dirs };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '读取子目录失败' };
      }
    }
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/files/content',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const safePath = normalizeAndValidatePath(request.query.path || '', settings.allowedRoots);
        const info = await driver.stat(safePath);
        if (info.type !== 'file') {
          reply.code(400);
          return { error: '只能在线查看普通文件' };
        }
        if (info.size > MAX_EDIT_SIZE) {
          reply.code(400);
          return { error: '文件大于 2MB，请直接下载到本地查看' };
        }
        const content = await driver.readTextFile(safePath);
        return { path: safePath, size: info.size, content };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '读取文件失败' };
      }
    }
  );

  app.put<{ Body: { path?: string; content?: string } }>(
    '/api/files/content',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const safePath = normalizeAndValidatePath(request.body?.path || '', settings.allowedRoots);
        const content = request.body?.content ?? '';
        await driver.writeTextFile(safePath, content);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.edit',
          detail: `保存文件 ${safePath}`,
          ip: request.ip,
          ok: true,
        });
        return { ok: true, path: safePath };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '保存文件失败' };
      }
    }
  );

  app.post<{ Body: { parentPath?: string; name?: string } }>(
    '/api/files/mkdir',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const parent = normalizeAndValidatePath(request.body?.parentPath || '', settings.allowedRoots);
        const name = validateItemName(request.body?.name || '');
        const target = normalizeAndValidatePath(path.posix.join(parent, name), settings.allowedRoots);

        await driver.mkdir(target);
        await alignNewEntryPermissions(driver, target, parent, true, settings);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.mkdir',
          detail: `新建文件夹 ${target}`,
          ip: request.ip,
          ok: true,
        });
        return { ok: true, path: target };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '新建文件夹失败' };
      }
    }
  );

  app.post<{ Body: { parentPath?: string; name?: string } }>(
    '/api/files/touch',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const parent = normalizeAndValidatePath(request.body?.parentPath || '', settings.allowedRoots);
        const name = validateItemName(request.body?.name || '');
        const target = normalizeAndValidatePath(path.posix.join(parent, name), settings.allowedRoots);

        await driver.writeTextFile(target, '');
        await alignNewEntryPermissions(driver, target, parent, false, settings);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.touch',
          detail: `新建文件 ${target}`,
          ip: request.ip,
          ok: true,
        });
        return { ok: true, path: target };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '新建文件失败' };
      }
    }
  );

  app.post<{ Querystring: { dir?: string } }>(
    '/api/files/upload',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const targetDir = normalizeAndValidatePath(request.query.dir || '', settings.allowedRoots);
        const uploaded: string[] = [];

        for await (const part of request.parts()) {
          if (part.type !== 'file') continue;
          const filename = validateItemName(path.posix.basename(part.filename || 'unnamed'));
          const destPath = normalizeAndValidatePath(
            path.posix.join(targetDir, filename),
            settings.allowedRoots
          );
          const writeStream = await driver.createWriteStream(destPath);
          await pipeline(part.file, writeStream);
          await alignNewEntryPermissions(driver, destPath, targetDir, false, settings);
          uploaded.push(filename);
        }

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.upload',
          detail: `上传 ${uploaded.length} 个文件至 ${targetDir}`,
          ip: request.ip,
          ok: true,
        });

        return { ok: true, uploaded };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '上传文件失败' };
      }
    }
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/files/download',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const safePath = normalizeAndValidatePath(request.query.path || '', settings.allowedRoots);
        const info = await driver.stat(safePath);
        if (info.type !== 'file') {
          reply.code(400);
          return { error: '只能下载普通文件' };
        }
        const filename = path.posix.basename(safePath);
        const encodedName = encodeURIComponent(filename);
        const stream = await driver.createReadStream(safePath);

        reply.header('Content-Type', 'application/octet-stream');
        reply.header('Content-Length', String(info.size));
        reply.header(
          'Content-Disposition',
          `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`
        );
        return reply.send(stream);
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '下载文件失败' };
      }
    }
  );

  app.post<{
    Body: {
      mode?: 'rename' | 'move';
      srcPath?: string;
      newName?: string;
      sources?: string[];
      targetDir?: string;
    };
  }>('/api/files/move', { preHandler: [app.authenticate] }, async (request, reply) => {
    try {
      const { settings, driver } = requireConfigured();
      const body = request.body || {};

      if (body.mode === 'rename') {
        const src = normalizeAndValidatePath(body.srcPath || '', settings.allowedRoots);
        if (isProtectedRoot(src, settings.allowedRoots)) {
          reply.code(400);
          return { error: '不允许重命名根目录' };
        }
        const newName = validateItemName(body.newName || '');
        const dest = normalizeAndValidatePath(
          path.posix.join(path.posix.dirname(src), newName),
          settings.allowedRoots
        );
        if (src === dest) return { ok: true, dest };

        await driver.move(src, dest);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.rename',
          detail: `重命名 ${src} -> ${dest}`,
          ip: request.ip,
          ok: true,
        });
        return { ok: true, dest };
      }

      // Batch move files/directories into targetDir
      const targetDir = normalizeAndValidatePath(body.targetDir || '', settings.allowedRoots);
      const targetStat = await driver.stat(targetDir);
      if (targetStat.type !== 'directory') {
        reply.code(400);
        return { error: '目标路径不是目录' };
      }

      const rawSources = Array.isArray(body.sources) ? body.sources : [];
      if (rawSources.length === 0) {
        reply.code(400);
        return { error: '请选择要移动的文件或目录' };
      }

      const moved: Array<{ from: string; to: string }> = [];
      for (const rawSrc of rawSources) {
        const src = normalizeAndValidatePath(rawSrc, settings.allowedRoots);
        if (isProtectedRoot(src, settings.allowedRoots)) {
          throw new Error(`不允许移动根目录: ${src}`);
        }
        if (targetDir === src || targetDir.startsWith(`${src}/`)) {
          throw new Error(`不能将目录“${path.posix.basename(src)}”移动到其自身或子目录中`);
        }
        const dest = normalizeAndValidatePath(
          path.posix.join(targetDir, path.posix.basename(src)),
          settings.allowedRoots
        );
        if (src === dest) continue;
        await driver.move(src, dest);
        moved.push({ from: src, to: dest });
      }

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'files.move',
        detail: `移动 ${moved.length} 个项目至 ${targetDir}`,
        ip: request.ip,
        ok: true,
      });

      return { ok: true, moved };
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : '移动失败' };
    }
  });

  app.delete<{ Body: { paths?: string[] } }>(
    '/api/files',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const rawPaths = Array.isArray(request.body?.paths) ? request.body.paths : [];
        if (rawPaths.length === 0) {
          reply.code(400);
          return { error: '请选择要删除的项目' };
        }

        const deleted: string[] = [];
        for (const rawPath of rawPaths) {
          const safePath = normalizeAndValidatePath(rawPath, settings.allowedRoots);
          if (isProtectedRoot(safePath, settings.allowedRoots)) {
            throw new Error(`不允许删除根目录: ${safePath}`);
          }
          await driver.remove(safePath, true);
          deleted.push(safePath);
        }

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.delete',
          detail: `删除 ${deleted.length} 个项目: ${deleted.slice(0, 3).join(', ')}`,
          ip: request.ip,
          ok: true,
        });

        return { ok: true, deleted };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '删除失败' };
      }
    }
  );

  app.post<{ Body: { path?: string; mode?: string; recursive?: boolean } }>(
    '/api/files/chmod',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const safePath = normalizeAndValidatePath(request.body?.path || '', settings.allowedRoots);
        const mode = (request.body?.mode || '').trim();
        const recursive = Boolean(request.body?.recursive);

        await driver.chmod(safePath, mode, recursive);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'files.chmod',
          detail: `修改权限 ${safePath} -> ${mode}${recursive ? ' (递归)' : ''}`,
          ip: request.ip,
          ok: true,
        });
        return { ok: true };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '修改权限失败' };
      }
    }
  );

  // Read Linux ACL permissions for a file/directory (reflects 138's real setfacl permissions)
  app.get<{ Querystring: { path?: string } }>(
    '/api/files/acl',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { settings, driver } = requireConfigured();
        const safePath = normalizeAndValidatePath(request.query.path || '', settings.allowedRoots);
        const info = await driver.stat(safePath);
        const isDirectory = info.type === 'directory';

        let faclRes = await driver.exec(`getfacl -p ${shellEscape(safePath)}`);
        if (faclRes.code !== 0) {
          faclRes = await driver.exec(`getfacl -p ${shellEscape(safePath)}`, { sudo: true });
        }
        if (faclRes.code !== 0) {
          throw new Error(faclRes.stderr.trim() || '读取 ACL 权限失败（请确认服务器已安装 acl 工具）');
        }

        // Best-effort: map system usernames to FTP virtual users if ftpd.passwd is readable
        const sysUserToVirtual = new Map<string, string[]>();
        try {
          const passwdRaw = await driver.readTextFile(settings.paths.passwdFile, { sudo: true });
          const vUsers = parseFtpdPasswd(passwdRaw);
          const uniqueUids = [...new Set(vUsers.map((u) => u.uid))];
          const uidToSysName = new Map<number, string>();
          if (uniqueUids.length > 0) {
            const getentRes = await driver.exec(
              `getent passwd ${uniqueUids.map((u) => Number(u)).join(' ')}`
            );
            for (const line of getentRes.stdout.split(/\r?\n/)) {
              const parts = line.split(':');
              if (parts.length >= 3) {
                uidToSysName.set(Number(parts[2]), parts[0]);
              }
            }
          }
          for (const vu of vUsers) {
            const sysName = uidToSysName.get(vu.uid) || String(vu.uid);
            const list = sysUserToVirtual.get(sysName) || [];
            list.push(vu.username);
            sysUserToVirtual.set(sysName, list);
          }
        } catch {
          // Non-fatal: still show raw Linux ACL users even without sudo to read ftpd.passwd
        }

        // Also discover local ftp-* / *ftp* system accounts (uid >= 1000) so ungranted users can be listed
        const knownFtpUsersRes = await driver.exec(
          `awk -F: '$3 >= 1000 && $3 < 65534 && tolower($1) ~ /ftp/ {print $1}' /etc/passwd`
        );
        if (knownFtpUsersRes.code === 0) {
          for (const sysName of knownFtpUsersRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
            if (!sysUserToVirtual.has(sysName)) {
              sysUserToVirtual.set(sysName, []);
            }
          }
        }

        return parseGetfaclOutput(safePath, isDirectory, faclRes.stdout, sysUserToVirtual);
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '读取 ACL 权限失败' };
      }
    }
  );

  // Update Linux ACL permissions (setfacl + default inheritance for directories)
  app.put<{
    Body: {
      path?: string;
      recursive?: boolean;
      otherAccess?: AccessLevel;
      users?: Array<{ name: string; access: AccessLevel | 'inherit' }>;
    };
  }>('/api/files/acl', { preHandler: [app.authenticate] }, async (request, reply) => {
    try {
      const { settings, driver } = requireConfigured();
      const body = request.body || {};
      const safePath = normalizeAndValidatePath(body.path || '', settings.allowedRoots);
      const info = await driver.stat(safePath);
      const isDirectory = info.type === 'directory';
      const recursive = isDirectory && Boolean(body.recursive);
      const rFlag = recursive ? '-R ' : '';

      const commands: string[] = [];

      if (body.otherAccess && ['rw', 'ro', 'none'].includes(body.otherAccess)) {
        const p = levelToPerms(body.otherAccess, isDirectory);
        commands.push(`setfacl ${rFlag}-m ${shellEscape(`o::${p}`)} ${shellEscape(safePath)}`);
        if (isDirectory) {
          const dp = levelToDirDefaultPerms(body.otherAccess);
          commands.push(`setfacl ${rFlag}-d -m ${shellEscape(`o::${dp}`)} ${shellEscape(safePath)}`);
        }
      }

      for (const item of body.users || []) {
        const uname = validateAclUserName(item.name);
        if (item.access === 'inherit') {
          commands.push(`setfacl ${rFlag}-x ${shellEscape(`u:${uname}`)} ${shellEscape(safePath)} || true`);
          if (isDirectory) {
            commands.push(`setfacl ${rFlag}-d -x ${shellEscape(`u:${uname}`)} ${shellEscape(safePath)} || true`);
          }
        } else if (['rw', 'ro', 'none'].includes(item.access)) {
          const p = levelToPerms(item.access, isDirectory);
          commands.push(`setfacl ${rFlag}-m ${shellEscape(`u:${uname}:${p}`)} ${shellEscape(safePath)}`);
          if (isDirectory) {
            const dp = levelToDirDefaultPerms(item.access);
            commands.push(`setfacl ${rFlag}-d -m ${shellEscape(`u:${uname}:${dp}`)} ${shellEscape(safePath)}`);
          }
        }
      }

      if (commands.length === 0) {
        return { ok: true };
      }

      const combined = commands.join(' && ');
      let res = await driver.exec(combined);
      if (res.code !== 0) {
        res = await driver.exec(combined, { sudo: true });
      }
      if (res.code !== 0) {
        throw new Error(res.stderr.trim() || '更新 ACL 权限失败（可能需要 sudo 权限）');
      }

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'files.acl.update',
        detail: `更新 ${safePath} 的 ACL 权限${recursive ? '（含子目录继承）' : ''}`,
        ip: request.ip,
        ok: true,
      });

      return { ok: true };
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : '更新 ACL 权限失败' };
    }
  });
}
