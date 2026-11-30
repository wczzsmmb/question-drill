import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest, unauthorized } from '../lib/http.js';
import {
  SESSION_COOKIE,
  changeOwnPassword,
  createSession,
  login,
  resolveSession,
  revokeSession,
  listUsers,
} from '../services/authService.js';
import type { AppContext } from './context.js';

const COOKIE_DAYS = 30;

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

/** 从 Cookie 头里抠出会话 token（没装 @fastify/cookie，手解析足够） */
export function readSessionCookie(cookieHeader: string | undefined): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === SESSION_COOKIE) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return '';
}

function cookieHeader(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const db = () => ctx.holder.db;
  const secure = () => ctx.secureCookies;

  app.post('/auth/login', (req: FastifyRequest, reply: FastifyReply) => {
    const body = parse(z.object({ username: z.string().min(1), password: z.string().min(1) }), req.body);
    const result = login(db(), {
      username: body.username,
      password: body.password,
      ip: req.ip,
      userAgent: req.headers['user-agent'] ?? undefined,
    });
    reply.header('set-cookie', cookieHeader(result.session.token, COOKIE_DAYS * 86_400, secure()));
    return { user: result.user, expiresAt: result.session.expiresAt };
  });

  app.post('/auth/logout', (req: FastifyRequest, reply: FastifyReply) => {
    const token = readSessionCookie(req.headers.cookie);
    if (token) revokeSession(db(), token);
    reply.header('set-cookie', cookieHeader('', 0, secure()));
    return { ok: true };
  });

  /** 前端启动时问「我是谁」；没登录会 401 */
  app.get('/auth/me', (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
    const me = req.user;
    return {
      user: me,
      /** 只有管理员才看得到名单，用来确认谁在用 */
      users: me.role === 'admin' ? listUsers(db()) : undefined,
    };
  });

  app.post('/auth/password', (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
    const body = parse(z.object({ current: z.string().min(1), next: z.string().min(8) }), req.body);
    changeOwnPassword(db(), req.user.id, body.current, body.next);
    // 改完密码所有会话都失效了，给自己重开一个，免得当场被踢
    const session = createSession(db(), req.user.id, { userAgent: req.headers['user-agent'] ?? undefined, ip: req.ip });
    return { ok: true, token: session.token, expiresAt: session.expiresAt };
  });

  /** 心跳式校验：给部署后的健康检查用，不暴露任何数据 */
  app.get('/auth/ping', (req: FastifyRequest) => ({ ok: true, user: req.user?.username ?? null }));
}

/** 供其它路由复用：当前登录用户（一定存在，钩子已经拦过） */
export function currentUser(req: FastifyRequest) {
  if (!req.user) throw unauthorized();
  return req.user;
}

export { resolveSession };
