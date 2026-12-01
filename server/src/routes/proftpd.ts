import type { FastifyInstance } from 'fastify';
import { createDriver } from '../drivers/index.js';
import {
  applyStructuredToRaw,
  parseCustomConf,
  type StructuredProftpdConfig,
} from '../services/proftpd-config.js';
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
}
