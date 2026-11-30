import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest, unauthorized } from '../lib/http.js';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  changeOwnPassword,
  createSession,
  login,
  resolveSession,
  revokeSession,
  listUsers,
} from '../services/authService.js';
import type { AppContext } from './context.js';

/** 会话 Cookie 的有效期（秒）：400 天，用着就一直续 */
const COOKIE_MAX_AGE = SESSION_MAX_AGE_SECONDS;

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

export function cookieHeader(token: string, maxAgeSeconds: number, secure: boolean): string {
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
  /** 反代转发时按 x-forwarded-proto 判断；COOKIE_SECURE=1 可以强制打开 */
  const secure = (req: FastifyRequest) => ctx.secureCookies || req.protocol === 'https';

  app.post('/auth/login', (req: FastifyRequest, reply: FastifyReply) => {
    const body = parse(z.object({ username: z.string().min(1), password: z.string().min(1) }), req.body);
    const result = login(db(), {
      username: body.username,
      password: body.password,
      ip: req.ip,
      userAgent: req.headers['user-agent'] ?? undefined,
    });
    reply.header('set-cookie', cookieHeader(result.session.token, COOKIE_MAX_AGE, secure(req)));
    return { user: result.user, expiresAt: result.session.expiresAt };
  });

  app.post('/auth/logout', (req: FastifyRequest, reply: FastifyReply) => {
    const token = readSessionCookie(req.headers.cookie);
    if (token) revokeSession(db(), token);
    reply.header('set-cookie', cookieHeader('', 0, secure(req)));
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

  app.post('/auth/password', (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) throw unauthorized();
    const body = parse(z.object({ current: z.string().min(1), next: z.string().min(8) }), req.body);
    const token = readSessionCookie(req.headers.cookie);
    // 只踢其它设备，这台继续登录状态
    changeOwnPassword(db(), req.user.id, body.current, body.next, token);
    if (token) reply.header('set-cookie', cookieHeader(token, COOKIE_MAX_AGE, secure(req)));
    return { ok: true };
  });

  /** 心跳式校验：给部署后的健康检查用，不暴露任何数据 */
  app.get('/auth/ping', (req: FastifyRequest) => ({ ok: true, user: req.user?.username ?? null }));
}

/** 给鉴权钩子用：会话该续期时顺手把 Cookie 的 Max-Age 也往后推 */
export function renewCookie(token: string, secure: boolean): string {
  return cookieHeader(token, COOKIE_MAX_AGE, secure);
}

/** 供其它路由复用：当前登录用户（一定存在，钩子已经拦过） */
export function currentUser(req: FastifyRequest) {
  if (!req.user) throw unauthorized();
  return req.user;
}


