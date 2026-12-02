import './utils/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { AUTH_COOKIE_NAME, authRoutes } from './routes/auth.js';
import { filesRoutes } from './routes/files.js';
import { proftpdRoutes } from './routes/proftpd.js';
import { settingsRoutes } from './routes/settings.js';
import { usersRoutes } from './routes/users.js';
import { store } from './services/store.js';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');

async function buildServer() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
    },
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(cookie);

  await app.register(jwt, {
    secret: store.getJwtSecret(),
    cookie: {
      cookieName: AUTH_COOKIE_NAME,
      signed: false,
    },
  });

  await app.register(rateLimit, {
    global: false,
  });

  await app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024 * 1024, // 2GB streaming upload
    },
  });

  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: '未登录或会话已过期，请重新登录' });
    }
  });

  app.get('/api/health', async () => ({ ok: true, version: '0.1.0' }));

  await app.register(authRoutes);
  await app.register(settingsRoutes);
  await app.register(proftpdRoutes);
  await app.register(usersRoutes);
  await app.register(filesRoutes);

  // Serve built Vue 3 frontend in production / single-process deployment
  if (fs.existsSync(WEB_DIST_DIR)) {
    await app.register(fastifyStatic, {
      root: WEB_DIST_DIR,
      prefix: '/',
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        reply.code(404).send({ error: 'API 接口不存在' });
        return;
      }
      reply.sendFile('index.html');
    });
  }

  return app;
}

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '0.0.0.0';

buildServer()
  .then((app) => app.listen({ port, host }))
  .then((address) => {
    console.log(`ProFTPD UI server listening at ${address}`);
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
