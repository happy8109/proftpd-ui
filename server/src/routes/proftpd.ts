import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createDriver } from '../drivers/index.js';
import {
  applyStructuredToRaw,
  parseCustomConf,
  type StructuredProftpdConfig,
} from '../services/proftpd-config.js';
import {
  generateIpAclConf,
  parseIpAclConf,
  validateIpAclConfig,
  type IpAclConfig,
} from '../services/proftpd-ip-acl.js';
import {
  parseFtpdPasswd,
  sanitizeField,
  serializeFtpdPasswd,
  validateHomedir,
  validateUsername,
  type VirtualUser,
} from '../services/proftpd-users.js';
import { store } from '../services/store.js';
import { shellEscape } from '../utils/shell.js';

export async function proftpdRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/proftpd/status', { preHandler: [app.authenticate] }, async () => {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      return {
        configured: false,
        ok: false,
        message: '尚未配置目标 FTP 服务器，请先前往“系统设置”完成配置',
      };
    }

    const driver = createDriver(settings);
    const result = await driver.testConnection();
    return {
      configured: true,
      ...result,
      configPath: settings.paths.customConf,
    };
  });

  app.get('/api/proftpd/config', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      reply.code(400);
      return { error: '尚未配置目标 FTP 服务器，请先前往“系统设置”完成配置' };
    }

    const driver = createDriver(settings);
    const confPath = settings.paths.customConf;

    try {
      let raw = '';
      try {
        raw = await driver.readTextFile(confPath);
      } catch {
        raw = await driver.readTextFile(confPath, { sudo: true });
      }
      return {
        configPath: confPath,
        raw,
        structured: parseCustomConf(raw),
      };
    } catch (err) {
      reply.code(500);
      return {
        error: err instanceof Error ? err.message : `读取配置文件失败: ${confPath}`,
      };
    }
  });

  app.put<{
    Body: {
      mode?: 'structured' | 'raw';
      structured?: StructuredProftpdConfig;
      raw?: string;
    };
  }>('/api/proftpd/config', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    const driver = createDriver(settings);
    const confPath = settings.paths.customConf;
    const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';
    const { mode = 'structured', structured, raw } = request.body || {};

    let currentRaw = '';
    try {
      try {
        currentRaw = await driver.readTextFile(confPath);
      } catch {
        currentRaw = await driver.readTextFile(confPath, { sudo: true });
      }
    } catch {
      currentRaw = '';
    }

    let nextRaw = '';
    try {
      if (mode === 'raw') {
        if (typeof raw !== 'string') {
          reply.code(400);
          return { error: '原始配置内容不能为空' };
        }
        nextRaw = `${raw.replace(/\r\n/g, '\n').trimEnd()}\n`;
      } else {
        if (!structured) {
          reply.code(400);
          return { error: '缺少结构化配置参数' };
        }
        nextRaw = applyStructuredToRaw(currentRaw, structured);
      }
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : '配置参数校验失败' };
    }

    const backupPath = `${confPath}.bak.${Date.now()}`;

    try {
      // 1. Backup existing config
      if (currentRaw) {
        await driver.writeTextFile(backupPath, currentRaw, { sudo: true, mode: '644' });
      }

      // 2. Write new config
      await driver.writeTextFile(confPath, nextRaw, { sudo: true, mode: '644' });

      // 3. Validate syntax with proftpd -t
      const testRes = await driver.exec(`${shellEscape(proftpdBin)} -t`, { sudo: true });
      if (testRes.code !== 0) {
        // Automatic rollback
        await driver.writeTextFile(confPath, currentRaw, { sudo: true, mode: '644' });
        const errText = (testRes.stderr || testRes.stdout).trim();
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'proftpd.config.save',
          detail: `配置语法校验失败，已自动回滚: ${errText.slice(0, 160)}`,
          ip: request.ip,
          ok: false,
        });
        reply.code(400);
        return {
          error: `配置语法校验未通过，已自动回滚：\n${errText}`,
        };
      }

      // 4. Reload proftpd service
      const reloadRes = await driver.exec('systemctl reload proftpd', { sudo: true });
      if (reloadRes.code !== 0) {
        reply.code(500);
        return {
          error: `配置已保存且语法校验通过，但重载服务失败：${(reloadRes.stderr || reloadRes.stdout).trim()}`,
        };
      }

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'proftpd.config.save',
        detail: `保存配置（${mode === 'raw' ? '原始模式' : '表单模式'}）并成功重载 ProFTPD`,
        ip: request.ip,
        ok: true,
      });

      return {
        ok: true,
        configPath: confPath,
        backupPath,
        raw: nextRaw,
        structured: parseCustomConf(nextRaw),
        testOutput: (testRes.stdout || testRes.stderr).trim(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'proftpd.config.save',
        detail: `保存配置失败: ${msg}`,
        ip: request.ip,
        ok: false,
      });
      reply.code(500);
      return {
        error: msg.includes('sudo')
          ? `权限不足（需要 sudo 权限写入 ${confPath} 并重载服务）：${msg}`
          : msg,
      };
    }
  });

  app.post<{ Body: { action?: 'test' | 'reload' | 'restart' } }>(
    '/api/proftpd/action',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const action = request.body?.action;
      if (!action || !['test', 'reload', 'restart'].includes(action)) {
        reply.code(400);
        return { error: '不支持的操作类型' };
      }

      const settings = store.getSettings();
      const driver = createDriver(settings);
      const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';

      const cmdMap = {
        test: `${shellEscape(proftpdBin)} -t`,
        reload: 'systemctl reload proftpd',
        restart: 'systemctl restart proftpd',
      } as const;

      try {
        const res = await driver.exec(cmdMap[action], { sudo: true });
        const output = (res.stdout || res.stderr).trim();
        const ok = res.code === 0;

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: `proftpd.${action}`,
          detail: ok ? `执行 ${action} 成功` : `执行 ${action} 失败: ${output.slice(0, 160)}`,
          ip: request.ip,
          ok,
        });

        if (!ok) {
          reply.code(400);
          return { ok: false, error: output || `执行 ${action} 失败` };
        }
        return { ok: true, output: output || '执行成功' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reply.code(500);
        return { ok: false, error: msg };
      }
    }
  );

  // IP Whitelist / Blacklist (<Limit LOGIN>)
  app.get('/api/proftpd/ip-acl', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (settings.mode === 'ssh' && (!settings.ssh.host || !settings.ssh.username)) {
      reply.code(400);
      return { error: '尚未配置目标 FTP 服务器' };
    }

    const driver = createDriver(settings);
    const ipAclPath = settings.paths.ipAclConf || '/etc/proftpd/conf.d/ui-ip-acl.conf';
    try {
      let raw = '';
      try {
        raw = await driver.readTextFile(ipAclPath);
      } catch {
        try {
          raw = await driver.readTextFile(ipAclPath, { sudo: true });
        } catch {
          raw = '';
        }
      }
      const parsed = parseIpAclConf(raw);
      return { ipAclPath, ...parsed };
    } catch (err) {
      reply.code(500);
      return { error: err instanceof Error ? err.message : '读取 IP 黑白名单失败' };
    }
  });

  app.put<{ Body: Partial<IpAclConfig> }>(
    '/api/proftpd/ip-acl',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const settings = store.getSettings();
      const driver = createDriver(settings);
      const ipAclPath = settings.paths.ipAclConf || '/etc/proftpd/conf.d/ui-ip-acl.conf';
      const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';

      let validated: IpAclConfig;
      try {
        validated = validateIpAclConfig(request.body || {});
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : 'IP 规则校验失败' };
      }

      let prevRaw: string | null = null;
      try {
        prevRaw = await driver.readTextFile(ipAclPath, { sudo: true });
      } catch {
        prevRaw = null;
      }

      const nextRaw = generateIpAclConf(validated);

      try {
        if (prevRaw !== null) {
          await driver.writeTextFile(`${ipAclPath}.bak.${Date.now()}`, prevRaw, {
            sudo: true,
            mode: '644',
          });
        }

        await driver.writeTextFile(ipAclPath, nextRaw, { sudo: true, mode: '644' });

        const testRes = await driver.exec(`${shellEscape(proftpdBin)} -t`, { sudo: true });
        if (testRes.code !== 0) {
          if (prevRaw !== null) {
            await driver.writeTextFile(ipAclPath, prevRaw, { sudo: true, mode: '644' });
          } else {
            await driver.exec(`rm -f ${shellEscape(ipAclPath)}`, { sudo: true });
          }
          const errText = (testRes.stderr || testRes.stdout).trim();
          reply.code(400);
          return { error: `IP 规则语法校验未通过，已自动回滚：\n${errText}` };
        }

        const reloadRes = await driver.exec('systemctl reload proftpd', { sudo: true });
        if (reloadRes.code !== 0) {
          reply.code(500);
          return {
            error: `IP 规则已保存，但重载 ProFTPD 失败：${(reloadRes.stderr || reloadRes.stdout).trim()}`,
          };
        }

        const modeLabel =
          validated.mode === 'whitelist'
            ? '白名单'
            : validated.mode === 'blacklist'
              ? '黑名单'
              : '不限制';

        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'proftpd.ip-acl.save',
          detail: `更新 IP 访问控制（模式: ${modeLabel}，规则数: ${validated.entries.length}）并重载 ProFTPD`,
          ip: request.ip,
          ok: true,
        });

        return { ok: true, ipAclPath, ...validated };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reply.code(500);
        return { error: msg };
      }
    }
  );

  // Environment inspection for one-click ProFTPD install & setup wizard (Debian/Ubuntu apt)
  app.get('/api/proftpd/env-check', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (!settings.ssh.host || !settings.ssh.username) {
      return { configured: false };
    }

    const driver = createDriver(settings);
    const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';
    const customConf = settings.paths.customConf || '/etc/proftpd/conf.d/custom.conf';
    const passwdFile = settings.paths.passwdFile || '/etc/proftpd/ftpd.passwd';

    try {
      const script = [
        'OS=$(grep -E "^PRETTY_NAME=" /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d \'"\')',
        `BIN_PATH=$(command -v proftpd 2>/dev/null || ([ -x ${shellEscape(proftpdBin)} ] && echo ${shellEscape(proftpdBin)}) || true)`,
        'VER=$([ -n "$BIN_PATH" ] && "$BIN_PATH" -v 2>&1 | head -n 1 || true)',
        'STATUS=$(systemctl is-active proftpd 2>&1 || true)',
        'HAS_APT=$(command -v apt-get >/dev/null 2>&1 && echo 1 || echo 0)',
        'HAS_ACL=$(command -v setfacl >/dev/null 2>&1 && command -v getfacl >/dev/null 2>&1 && echo 1 || echo 0)',
        'HAS_SSL=$(command -v openssl >/dev/null 2>&1 && echo 1 || echo 0)',
        `HAS_CUSTOM=$([ -f ${shellEscape(customConf)} ] && echo 1 || echo 0)`,
        `HAS_PASSWD=$([ -f ${shellEscape(passwdFile)} ] && echo 1 || echo 0)`,
        'echo "OS=$OS"',
        'echo "BIN=$BIN_PATH"',
        'echo "VER=$VER"',
        'echo "STATUS=$STATUS"',
        'echo "APT=$HAS_APT"',
        'echo "ACL=$HAS_ACL"',
        'echo "SSL=$HAS_SSL"',
        'echo "CUSTOM=$HAS_CUSTOM"',
        'echo "PASSWD=$HAS_PASSWD"',
        'echo "UID=$(id -u)"',
        'echo "GID=$(id -g)"',
      ].join('; ');

      const res = await driver.exec(script);
      const map = new Map<string, string>();
      for (const line of res.stdout.split(/\r?\n/)) {
        const idx = line.indexOf('=');
        if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
      }

      const sudoTest = await driver.exec('true', { sudo: true });

      return {
        configured: true,
        ok: true,
        osPrettyName: map.get('OS') || 'Linux',
        proftpdInstalled: Boolean(map.get('BIN')),
        proftpdBin: map.get('BIN') || proftpdBin,
        proftpdVersion: map.get('VER') || '',
        proftpdStatus: map.get('STATUS') || 'inactive',
        hasApt: map.get('APT') === '1',
        hasAcl: map.get('ACL') === '1',
        hasOpenssl: map.get('SSL') === '1',
        hasCustomConf: map.get('CUSTOM') === '1',
        hasPasswdFile: map.get('PASSWD') === '1',
        sudoOk: sudoTest.code === 0,
        sshUid: Number(map.get('UID')) || 1000,
        sshGid: Number(map.get('GID')) || 1000,
      };
    } catch (err) {
      reply.code(500);
      return {
        configured: true,
        ok: false,
        error: err instanceof Error ? err.message : '环境检测失败',
      };
    }
  });

  // One-click install ProFTPD + acl + openssl via apt-get
  app.post('/api/proftpd/install', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (!settings.ssh.host || !settings.ssh.username) {
      reply.code(400);
      return { error: '尚未配置目标服务器 SSH 连接信息' };
    }

    const driver = createDriver(settings);
    try {
      const cmd =
        'DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y proftpd-core acl openssl';
      const res = await driver.exec(cmd, { sudo: true });
      const output = `${res.stdout}\n${res.stderr}`.trim();
      const ok = res.code === 0;

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'proftpd.install',
        detail: ok ? '通过 apt-get 一键安装 ProFTPD / acl / openssl 成功' : `安装失败: ${output.slice(0, 160)}`,
        ip: request.ip,
        ok,
      });

      if (!ok) {
        reply.code(400);
        return {
          ok: false,
          error: `安装失败（若服务器无外网且未配置局域网 apt 源，请先手动安装离线包后跳过此步）：\n${output.slice(-1000)}`,
        };
      }

      return { ok: true, output: output.slice(-1500) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reply.code(500);
      return { ok: false, error: msg };
    }
  });

  // One-click standardize configuration, initial virtual user & directory ACL permissions
  app.post<{
    Body: {
      isOfflineLan?: boolean;
      lanOptions?: {
        disableReverseDNS?: boolean;
        disableDelayEngine?: boolean;
        allowStoreRestart?: boolean;
        disableWtmpLog?: boolean;
        disableIPv6?: boolean;
        maxInstances?: number;
        timeoutIdle?: number;
      };
      ftpRoot?: string;
      passivePortStart?: number;
      passivePortEnd?: number;
      windowsEncoding?: boolean;
      createInitUser?: boolean;
      initUsername?: string;
      initPassword?: string;
    };
  }>('/api/proftpd/setup-wizard', { preHandler: [app.authenticate] }, async (request, reply) => {
    const settings = store.getSettings();
    if (!settings.ssh.host || !settings.ssh.username) {
      reply.code(400);
      return { error: '尚未配置目标服务器 SSH 连接信息' };
    }

    const driver = createDriver(settings);
    const body = request.body || {};
    const customConfPath = settings.paths.customConf || '/etc/proftpd/conf.d/custom.conf';
    const passwdFile = settings.paths.passwdFile || '/etc/proftpd/ftpd.passwd';
    const groupFile = settings.paths.groupFile || '/etc/proftpd/ftpd.group';
    const proftpdBin = settings.paths.proftpdBin || '/usr/sbin/proftpd';

    try {
      const ftpRoot = validateHomedir(body.ftpRoot || settings.allowedRoots[0] || '/srv/ftp');
      const isOfflineLan = Boolean(body.isOfflineLan);
      const lan = body.lanOptions || {};

      // Detect SSH user UID/GID so directory ACL grants access to both SSH operator and FTP user
      const idRes = await driver.exec('echo "$(id -u):$(id -g)"');
      const [sshUidStr, sshGidStr] = idRes.stdout.trim().split(':');
      const targetUid = settings.defaultUid || Number(sshUidStr) || 1000;
      const targetGid = settings.defaultGid || Number(sshGidStr) || 1000;

      // 1. Read existing custom.conf if any (to backup)
      let prevConf = '';
      try {
        prevConf = await driver.readTextFile(customConfPath, { sudo: true });
      } catch {
        prevConf = '';
      }
      if (prevConf) {
        await driver.writeTextFile(`${customConfPath}.bak.${Date.now()}`, prevConf, {
          sudo: true,
          mode: '644',
        });
      }

      // 2. Build standardized custom.conf
      const structured: StructuredProftpdConfig = {
        disableIPv6: isOfflineLan ? lan.disableIPv6 !== false : true,
        defaultRootHome: true,
        allowOverwrite: true,
        windowsEncoding: body.windowsEncoding !== false,
        useEncoding: 'utf-8 gbk',
        passivePortStart: Number(body.passivePortStart) || 39000,
        passivePortEnd: Number(body.passivePortEnd) || 40000,
        maxClients: null,
        disableReverseDNS: isOfflineLan ? lan.disableReverseDNS !== false : false,
        disableDelayEngine: isOfflineLan ? lan.disableDelayEngine !== false : false,
        allowStoreRestart: isOfflineLan ? lan.allowStoreRestart !== false : true,
        disableWtmpLog: isOfflineLan ? lan.disableWtmpLog !== false : true,
        maxInstances: isOfflineLan ? Number(lan.maxInstances) || 100 : null,
        timeoutIdle: isOfflineLan ? Number(lan.timeoutIdle) || 300 : null,
        umask: '002 002',
        requireValidShell: false,
      };

      const baseRaw = [
        'AuthOrder mod_auth_file.c',
        `AuthUserFile ${passwdFile}`,
        `AuthGroupFile ${groupFile}`,
        '',
      ].join('\n');
      const nextConf = applyStructuredToRaw(baseRaw, structured);

      await driver.exec(`mkdir -p ${shellEscape(path.posix.dirname(customConfPath))}`, {
        sudo: true,
      });
      await driver.writeTextFile(customConfPath, nextConf, { sudo: true, mode: '644' });

      // 3. Ensure ftpd.group & ftpd.passwd exist, optionally create initial user
      await driver.exec(
        `touch ${shellEscape(groupFile)} ${shellEscape(passwdFile)} && chmod 600 ${shellEscape(groupFile)} ${shellEscape(passwdFile)}`,
        { sudo: true }
      );

      if (body.createInitUser) {
        const username = validateUsername(body.initUsername || '');
        const pwd = body.initPassword || '';
        if (!pwd || pwd.length < 4) {
          throw new Error('初始 FTP 用户密码至少需要 4 位');
        }
        const b64Pwd = Buffer.from(`${pwd}\n`, 'utf8').toString('base64');
        const hashRes = await driver.exec(
          `printf %s ${shellEscape(b64Pwd)} | base64 -d | openssl passwd -6 -stdin`
        );
        if (hashRes.code !== 0 || !hashRes.stdout.trim().startsWith('$6$')) {
          throw new Error(hashRes.stderr.trim() || '生成密码哈希失败（请确认已安装 openssl）');
        }
        const currentPasswd = await driver.readTextFile(passwdFile, { sudo: true });
        const users = parseFtpdPasswd(currentPasswd);
        const existingIdx = users.findIndex((u) => u.username === username);
        const entry: VirtualUser = {
          username,
          passwordHash: hashRes.stdout.trim(),
          disabled: false,
          uid: targetUid,
          gid: targetGid,
          gecos: sanitizeField('由初始化向导创建'),
          homedir: ftpRoot,
          shell: '/bin/false',
        };
        if (existingIdx >= 0) users[existingIdx] = entry;
        else users.push(entry);

        await driver.writeTextFile(passwdFile, serializeFtpdPasswd(users), {
          sudo: true,
          mode: '600',
        });
      }

      // 4. Create FTP root directory and apply standard ownership + ACL inheritance
      const sshUid = Number(sshUidStr) || targetUid;
      const aclCmds = [
        `mkdir -p ${shellEscape(ftpRoot)}`,
        `chown ${targetUid}:${targetGid} ${shellEscape(ftpRoot)}`,
        `chmod 775 ${shellEscape(ftpRoot)}`,
      ];
      if (sshUid !== targetUid) {
        aclCmds.push(
          `(command -v setfacl >/dev/null 2>&1 && setfacl -m ${shellEscape(`u:${sshUid}:rwx`)} -d -m ${shellEscape(`u:${sshUid}:rwx`)} -d -m ${shellEscape(`u:${targetUid}:rwx`)} ${shellEscape(ftpRoot)} || true)`
        );
      } else {
        aclCmds.push(
          `(command -v setfacl >/dev/null 2>&1 && setfacl -d -m ${shellEscape(`u:${targetUid}:rwx`)} ${shellEscape(ftpRoot)} || true)`
        );
      }
      await driver.exec(aclCmds.join(' && '), { sudo: true });

      // 5. Validate ProFTPD config and enable/restart service
      const testRes = await driver.exec(`${shellEscape(proftpdBin)} -t`, { sudo: true });
      if (testRes.code !== 0) {
        if (prevConf) {
          await driver.writeTextFile(customConfPath, prevConf, { sudo: true, mode: '644' });
        }
        throw new Error(
          `ProFTPD 配置语法校验失败：\n${(testRes.stderr || testRes.stdout).trim()}`
        );
      }

      const svcRes = await driver.exec('systemctl enable --now proftpd && systemctl restart proftpd', {
        sudo: true,
      });
      if (svcRes.code !== 0) {
        throw new Error(`启动 ProFTPD 服务失败：${(svcRes.stderr || svcRes.stdout).trim()}`);
      }

      // 6. Sync allowedRoots & defaultUid/Gid in panel settings
      const currentSettings = store.getSettings();
      const nextRoots = currentSettings.allowedRoots.includes(ftpRoot)
        ? currentSettings.allowedRoots
        : [ftpRoot, ...currentSettings.allowedRoots];
      store.saveSettings({
        allowedRoots: nextRoots,
        defaultUid: targetUid,
        defaultGid: targetGid,
      });

      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'proftpd.setup-wizard',
        detail: `完成一键初始化（${isOfflineLan ? '无外网局域网优化' : '常规网络'}，根目录: ${ftpRoot}）`,
        ip: request.ip,
        ok: true,
      });

      return { ok: true, ftpRoot, customConfPath };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.appendAuditLog({
        actor: store.getAdminUsername(),
        action: 'proftpd.setup-wizard',
        detail: `一键初始化失败: ${msg.slice(0, 160)}`,
        ip: request.ip,
        ok: false,
      });
      reply.code(400);
      return { ok: false, error: msg };
    }
  });
}
