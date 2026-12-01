import type { FastifyInstance } from 'fastify';
import { createDriver } from '../drivers/index.js';
import type { HostDriver } from '../types.js';
import {
  generateLimitsConf,
  parseLimitsConf,
  validateLimitRule,
  type DirectoryLimitRule,
} from '../services/proftpd-limits.js';
import {
  parseFtpdGroup,
  parseFtpdPasswd,
  sanitizeField,
  serializeFtpdPasswd,
  toPublicUser,
  validateHomedir,
  validateUsername,
  type VirtualUser,
} from '../services/proftpd-users.js';
import { store } from '../services/store.js';
import { shellEscape } from '../utils/shell.js';

async function generateCryptSha512(driver: HostDriver, password: string): Promise<string> {
  if (!password || password.length < 4) {
    throw new Error('FTP 用户密码至少需要 4 位');
  }
  const b64 = Buffer.from(`${password}\n`, 'utf8').toString('base64');
  const res = await driver.exec(
    `printf %s ${shellEscape(b64)} | base64 -d | openssl passwd -6 -stdin`
  );
  if (res.code !== 0 || !res.stdout.trim().startsWith('$6$')) {
    throw new Error(res.stderr.trim() || '生成密码哈希失败（请确认目标服务器已安装 openssl）');
  }
  return res.stdout.trim();
}

export async function usersRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/users', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      reply.code(400);
      return { error: '尚未配置目标 FTP 服务器，请先前往“系统设置”完成配置' };
    }

    const driver = createDriver(settings);
    try {
      const passwdRaw = await driver.readTextFile(settings.paths.passwdFile, { sudo: true });
      let groupRaw = '';
      try {
        groupRaw = await driver.readTextFile(settings.paths.groupFile, { sudo: true });
      } catch {
        groupRaw = '';
      }

      const users = parseFtpdPasswd(passwdRaw).map(toPublicUser);
      const groups = parseFtpdGroup(groupRaw);

      return {
        users,
        groups,
        defaultUid: settings.defaultUid,
        defaultGid: settings.defaultGid,
        allowedRoots: settings.allowedRoots,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reply.code(500);
      return {
        error: msg.includes('sudo')
          ? `读取虚拟用户文件需要 sudo 权限（${settings.paths.passwdFile} 权限为 600 root:root），请在“系统设置 -> 高级设置”中配置 sudo 密码或免密 sudo`
          : `读取虚拟用户失败: ${msg}`,
      };
    }
  });

  app.post<{
    Body: {
      username?: string;
      password?: string;
      homedir?: string;
      note?: string;
      uid?: number;
      gid?: number;
      createHomeDir?: boolean;
    };
  }>('/api/users', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    const driver = createDriver(settings);
    const body = request.body || {};

    try {
      const username = validateUsername(body.username || '');
      const homedir = validateHomedir(body.homedir || '');
      const uid = Number(body.uid) || settings.defaultUid || 1000;
      const gid = Number(body.gid) || settings.defaultGid || 1000;
      const note = sanitizeField(body.note || '');

      let currentRaw = '';
      try {
        currentRaw = await driver.readTextFile(settings.paths.passwdFile, { sudo: true });
      } catch {
        currentRaw = '';
      }

      const users = parseFtpdPasswd(currentRaw);
      if (users.some((u) => u.username === username)) {
        reply.code(400);
        return { error: `用户 ${username} 已存在` };
      }

      const passwordHash = await generateCryptSha512(driver, body.password || '');

      const newUser: VirtualUser = {
        username,
        passwordHash,
        disabled: false,
        uid,
        gid,
        gecos: note,
        homedir,
        shell: '/bin/false',
      };

      users.push(newUser);
      const nextRaw = serializeFtpdPasswd(users);

      if (currentRaw) {
        await driver.writeTextFile(`${settings.paths.passwdFile}.bak.${Date.now()}`, currentRaw, {
          sudo: true,
          mode: '600',
        });
      }
      await driver.writeTextFile(settings.paths.passwdFile, nextRaw, {
        sudo: true,
        mode: '600',
      });

      if (body.createHomeDir) {
        await driver.exec(
          `mkdir -p ${shellEscape(homedir)} && chown ${uid}:${gid} ${shellEscape(homedir)} && chmod 775 ${shellEscape(homedir)}`,
          { sudo: true }
        );
      }

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'users.create',
        detail: `新增虚拟用户 ${username}（主目录: ${homedir}）`,
        ip: request.ip,
        ok: true,
      });

      return { ok: true, user: toPublicUser(newUser) };
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : '创建用户失败' };
    }
  });

  app.put<{
    Params: { username: string };
    Body: {
      password?: string;
      homedir?: string;
      note?: string;
      uid?: number;
      gid?: number;
      disabled?: boolean;
    };
  }>('/api/users/:username', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    const driver = createDriver(settings);
    const targetUsername = request.params.username;
    const body = request.body || {};

    try {
      const currentRaw = await driver.readTextFile(settings.paths.passwdFile, { sudo: true });
      const users = parseFtpdPasswd(currentRaw);
      const idx = users.findIndex((u) => u.username === targetUsername);
      if (idx < 0) {
        reply.code(404);
        return { error: `找不到用户 ${targetUsername}` };
      }

      const existing = users[idx];
      const nextHash = body.password
        ? await generateCryptSha512(driver, body.password)
        : existing.passwordHash;

      const updated: VirtualUser = {
        ...existing,
        passwordHash: nextHash,
        homedir: body.homedir !== undefined ? validateHomedir(body.homedir) : existing.homedir,
        gecos: body.note !== undefined ? sanitizeField(body.note) : existing.gecos,
        uid: body.uid !== undefined ? Number(body.uid) || existing.uid : existing.uid,
        gid: body.gid !== undefined ? Number(body.gid) || existing.gid : existing.gid,
        disabled: body.disabled !== undefined ? Boolean(body.disabled) : existing.disabled,
      };

      users[idx] = updated;
      await driver.writeTextFile(`${settings.paths.passwdFile}.bak.${Date.now()}`, currentRaw, {
        sudo: true,
        mode: '600',
      });
      await driver.writeTextFile(settings.paths.passwdFile, serializeFtpdPasswd(users), {
        sudo: true,
        mode: '600',
      });

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'users.update',
        detail: `更新虚拟用户 ${targetUsername}（状态: ${updated.disabled ? '已停用' : '启用'}）`,
        ip: request.ip,
        ok: true,
      });

      return { ok: true, user: toPublicUser(updated) };
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : '更新用户失败' };
    }
  });

  app.delete<{ Params: { username: string } }>(
    '/api/users/:username',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const settings = store.getSettings();
      const driver = createDriver(settings);
      const targetUsername = request.params.username;

      try {
        const currentRaw = await driver.readTextFile(settings.paths.passwdFile, { sudo: true });
        const users = parseFtpdPasswd(currentRaw);
        const filtered = users.filter((u) => u.username !== targetUsername);
        if (filtered.length === users.length) {
          reply.code(404);
          return { error: `找不到用户 ${targetUsername}` };
        }

        await driver.writeTextFile(`${settings.paths.passwdFile}.bak.${Date.now()}`, currentRaw, {
          sudo: true,
          mode: '600',
        });
        await driver.writeTextFile(settings.paths.passwdFile, serializeFtpdPasswd(filtered), {
          sudo: true,
          mode: '600',
        });

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'users.delete',
          detail: `删除虚拟用户 ${targetUsername}（保留磁盘数据目录）`,
          ip: request.ip,
          ok: true,
        });

        return { ok: true };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '删除用户失败' };
      }
    }
  );

  // Directory access limit rules (ui-limits.conf)
  app.get('/api/limits', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      reply.code(400);
      return { error: '尚未配置目标 FTP 服务器' };
    }

    const driver = createDriver(settings);
    const limitsPath = settings.paths.limitsConf;
    try {
      let raw = '';
      try {
        raw = await driver.readTextFile(limitsPath);
      } catch {
        try {
          raw = await driver.readTextFile(limitsPath, { sudo: true });
        } catch {
          raw = '';
        }
      }
      return {
        limitsPath,
        rules: parseLimitsConf(raw),
      };
    } catch (err) {
      reply.code(500);
      return { error: err instanceof Error ? err.message : '读取目录权限规则失败' };
    }
  });

  app.put<{ Body: { rules?: Partial<DirectoryLimitRule>[] } }>(
    '/api/limits',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const settings = store.getSettings();
      const driver = createDriver(settings);
      const limitsPath = settings.paths.limitsConf;
      const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';

      let validatedRules: DirectoryLimitRule[];
      try {
        validatedRules = (request.body?.rules || []).map(validateLimitRule);
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '规则参数校验失败' };
      }

      let prevRaw: string | null = null;
      try {
        prevRaw = await driver.readTextFile(limitsPath, { sudo: true });
      } catch {
        prevRaw = null;
      }

      const nextRaw = generateLimitsConf(validatedRules);

      try {
        if (prevRaw !== null) {
          await driver.writeTextFile(`${limitsPath}.bak.${Date.now()}`, prevRaw, {
            sudo: true,
            mode: '644',
          });
        }

        await driver.writeTextFile(limitsPath, nextRaw, { sudo: true, mode: '644' });

        const testRes = await driver.exec(`${shellEscape(proftpdBin)} -t`, { sudo: true });
        if (testRes.code !== 0) {
          if (prevRaw !== null) {
            await driver.writeTextFile(limitsPath, prevRaw, { sudo: true, mode: '644' });
          } else {
            await driver.exec(`rm -f ${shellEscape(limitsPath)}`, { sudo: true });
          }
          const errText = (testRes.stderr || testRes.stdout).trim();
          reply.code(400);
          return { error: `目录权限规则校验未通过，已自动回滚：\n${errText}` };
        }

        const reloadRes = await driver.exec('systemctl reload proftpd', { sudo: true });
        if (reloadRes.code !== 0) {
          reply.code(500);
          return { error: `规则已保存，但重载 ProFTPD 失败：${(reloadRes.stderr || reloadRes.stdout).trim()}` };
        }

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'limits.save',
          detail: `保存目录访问权限规则（共 ${validatedRules.length} 条）并重载 ProFTPD`,
          ip: request.ip,
          ok: true,
        });

        return { ok: true, limitsPath, rules: validatedRules };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reply.code(500);
        return { error: msg };
      }
    }
  );
}
