import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { DatabaseHolder } from './db/index.js';
import { HttpError } from './lib/http.js';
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
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 4 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

  const ctx: AppContext = {
    holder: options.holder,
    attachmentsDir: options.attachmentsDir,
    clientDist: options.clientDist,
    settings: undefined as never,
  };

  fs.mkdirSync(options.attachmentsDir, { recursive: true });
  const hasClient = fs.existsSync(path.join(options.clientDist, 'index.html'));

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
