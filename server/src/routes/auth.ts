import type { FastifyInstance } from 'fastify';
import { store } from '../services/store.js';

export const AUTH_COOKIE_NAME = 'proftpd_ui_token';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/status', async (request) => {
    const initialized = store.isInitialized();
    if (!initialized) {
      return { initialized: false, authenticated: false };
    }

    try {
      await request.jwtVerify();
      return {
        initialized: true,
        authenticated: true,
        username: store.getAdminUsername(),
      };
    } catch {
      return { initialized: true, authenticated: false };
    }
  });

  app.post<{ Body: { username?: string; password?: string } }>(
    '/api/auth/setup',
    async (request, reply) => {
      const { username = 'admin', password = '' } = request.body || {};
      try {
        store.setupAdmin(username, password);
        store.appendAuditLog({
          actor: username.trim(),
          action: 'auth.setup',
          detail: '初始化管理员账号',
          ip: request.ip,
          ok: true,
        });

        const token = app.jwt.sign({ username: store.getAdminUsername() }, { expiresIn: '12h' });
        reply.setCookie(AUTH_COOKIE_NAME, token, {
          path: '/',
          httpOnly: true,
          sameSite: 'strict',
          secure: process.env.NODE_ENV === 'production' && request.protocol === 'https',
          maxAge: 12 * 3600,
        });
        return { ok: true, username: store.getAdminUsername() };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '初始化失败' };
      }
    }
  );

  app.post<{ Body: { username?: string; password?: string } }>(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      if (!store.isInitialized()) {
        reply.code(400);
        return { error: '请先初始化管理员账号' };
      }
      const { username = '', password = '' } = request.body || {};
      const ok = store.verifyAdmin(username, password);
      store.appendAuditLog({
        actor: username.trim() || 'unknown',
        action: 'auth.login',
        detail: ok ? '登录成功' : '登录失败（用户名或密码错误）',
        ip: request.ip,
        ok,
      });

      if (!ok) {
        reply.code(401);
        return { error: '用户名或密码错误' };
      }

      const token = app.jwt.sign({ username: store.getAdminUsername() }, { expiresIn: '12h' });
      reply.setCookie(AUTH_COOKIE_NAME, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        secure: process.env.NODE_ENV === 'production' && request.protocol === 'https',
        maxAge: 12 * 3600,
      });

      return { ok: true, username: store.getAdminUsername() };
    }
  );

  app.post('/api/auth/logout', async (request, reply) => {
    reply.clearCookie(AUTH_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
    });
    return { ok: true };
  });

  app.put<{ Body: { oldPassword?: string; newPassword?: string } }>(
    '/api/auth/password',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { oldPassword = '', newPassword = '' } = request.body || {};
      try {
        store.changeAdminPassword(oldPassword, newPassword);
        store.appendAuditLog({
          actor: store.getAdminUsername(),
          action: 'auth.password',
          detail: '修改管理员密码',
          ip: request.ip,
          ok: true,
        });
        return { ok: true };
      } catch (err) {
        reply.code(400);
        return { error: err instanceof Error ? err.message : '修改密码失败' };
      }
    }
  );
}
