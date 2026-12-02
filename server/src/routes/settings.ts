import type { FastifyInstance } from 'fastify';
import { createDriver } from '../drivers/index.js';
import { store, type SettingsUpdateInput } from '../services/store.js';

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/settings',
    { preHandler: [app.authenticate] },
    async () => {
      return store.getPublicSettings();
    }
  );

  app.put<{ Body: SettingsUpdateInput }>(
    '/api/settings',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const updated = store.saveSettings(request.body || {});
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'settings.update',
          detail: `更新系统设置（模式: ${updated.mode}, 主机: ${updated.ssh.host || '-'}）`,
          ip: request.ip,
          ok: true,
        });
        return updated;
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '保存设置失败' };
      }
    }
  );

  app.post<{ Body?: SettingsUpdateInput }>(
    '/api/settings/test-connection',
    { preHandler: [app.authenticate] },
    async (request) => {
      const current = store.getSettings();
      const body = request.body || {};

      // Allow testing unsaved form edits without forcing a save first
      const effectiveSettings = {
        ...current,
        mode: body.mode ?? current.mode,
        ssh: {
          ...current.ssh,
          ...(body.ssh || {}),
          password: body.ssh?.password || current.ssh.password,
          privateKey: body.ssh?.privateKey || current.ssh.privateKey,
          passphrase: body.ssh?.passphrase || current.ssh.passphrase,
          sudoPassword: body.ssh?.sudoPassword || current.ssh.sudoPassword,
        },
        paths: {
          ...current.paths,
          ...(body.paths || {}),
        },
      };

      try {
        const driver = createDriver(effectiveSettings);
        const result = await driver.testConnection();
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'settings.test-connection',
          detail: `${effectiveSettings.ssh.username}@${effectiveSettings.ssh.host}:${effectiveSettings.ssh.port} -> ${result.message}`,
          ip: request.ip,
          ok: result.ok,
        });
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, message };
      }
    }
  );

  app.get<{ Querystring: { page?: string; pageSize?: string } }>(
    '/api/audit-logs',
    { preHandler: [app.authenticate] },
    async (request) => {
      const page = Number(request.query.page) || 1;
      const pageSize = Number(request.query.pageSize) || 15;
      return store.getAuditLogs(page, pageSize);
    }
  );

  app.delete(
    '/api/audit-logs',
    { preHandler: [app.authenticate] },
    async () => {
      store.clearAuditLogs();
      return { ok: true };
    }
  );
}
