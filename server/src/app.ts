import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { DatabaseHolder } from './db/index.js';
import { HttpError, unauthorized } from './lib/http.js';
import { bindUser } from './lib/scope.js';
import { authRoutes, readSessionCookie, renewCookie } from './routes/auth.js';
import { resolveSession } from './services/authService.js';
import { contentRoutes } from './routes/content.js';
import { practiceRoutes } from './routes/practice.js';
import { studyRoutes } from './routes/study.js';
import { systemRoutes } from './routes/system.js';
import { sourceRoutes } from './routes/source.js';
import type { AppContext } from './routes/context.js';

export interface BuildAppOptions {
  holder: DatabaseHolder;
  attachmentsDir: string;
  clientDist: string;
  logger?: boolean | { level: string };
  /** HTTPS 部署时给会话 Cookie 加 Secure */
  secureCookies?: boolean;
}

/** 不需要登录就能打的接口（登录入口本身） */
const PUBLIC_ROUTES = new Set(['/api/auth/login']);

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 4 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    // 带 Cookie 的跨域必须指名道姓，不能再用 origin: true
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

  const ctx: AppContext = {
    holder: options.holder,
    attachmentsDir: options.attachmentsDir,
    clientDist: options.clientDist,
    settings: undefined as never,
    secureCookies: options.secureCookies ?? process.env.COOKIE_SECURE === '1',
  };

  fs.mkdirSync(options.attachmentsDir, { recursive: true });
  const hasClient = fs.existsSync(path.join(options.clientDist, 'index.html'));

  /**
   * 鉴权钩子：/api 下除了登录接口，一律要带有效会话；
   * 通过后把 user 挂到 req 上，并用 bindUser 绑定到当前请求的 user_id。
   *
   * 静态页面/资源放行（页面本身不含数据，数据都在 /api 后面）；
   * /api/attachments/ 也挂在这个实例上，所以同样会被拦。
   */
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/')) return;
    if (PUBLIC_ROUTES.has(path)) return;
    const token = readSessionCookie(req.headers.cookie);
    const session = token ? resolveSession(options.holder.db, token) : null;
    if (!session) throw unauthorized();
    req.user = session.user;
    bindUser(session.user.id);
    // 滑动续期：库里的到期时间推后了，Cookie 的有效期也要一起推，不然浏览器先过期就被登出
    if (session.renewed) {
      reply.header('set-cookie', renewCookie(token, ctx.secureCookies || req.protocol === 'https'));
    }
  });

  // 错误处理需在注册路由前设置，子上下文才能继承。
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      req.log.error(error);
      return reply.code(500).send({
        error: { code: 'internal_error', message: '服务器内部错误，请稍后重试' },
      });
    }
    return reply.code(statusCode).send({
      error: { code: 'request_error', message: (error as Error).message },
    });
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) {
      return reply.code(404).send({ error: { code: 'not_found', message: '接口不存在' } });
    }
    if (hasClient && req.method === 'GET') {
      // index.html 绝不能缓存：每次部署资源文件名都变，缓存住旧 HTML 就会指向已删除的 chunk（白屏）
      return reply
        .header('cache-control', 'no-store, must-revalidate')
        .type('text/html')
        .sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'not_found', message: '页面不存在' } });
  });

  await app.register(
    async (api) => {
      authRoutes(api, ctx);
      contentRoutes(api, ctx);
      practiceRoutes(api, ctx);
      studyRoutes(api, ctx);
      sourceRoutes(api, ctx);
      systemRoutes(api, ctx);
    },
    { prefix: '/api' },
  );

  if (hasClient) {
    await app.register(fastifyStatic, {
      root: options.clientDist,
      index: ['index.html'],
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('notice.md')) {
          reply.header('cache-control', 'no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          // 带 hash 的静态资源可以长期缓存
          reply.header('cache-control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }
  await app.register(fastifyStatic, {
    root: options.attachmentsDir,
    prefix: '/api/attachments/',
    decorateReply: false,
    cacheControl: true,
    maxAge: '7d',
  });

  return app;
}
