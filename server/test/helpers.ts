import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { DatabaseHolder } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { bootstrapAdmin, createSession, createUser } from '../src/services/authService.js';

/** 测试默认账号 */
export const ADMIN = { username: 'admin', password: 'test-admin-123' };

export interface TestContext {
  app: FastifyInstance;
  holder: DatabaseHolder;
  dir: string;
  attachments: string;
  /** 默认用 admin 的身份发请求 */
  cookie?: string;
}

/** 直接建一个会话，省去走登录接口 */
export function sessionCookie(ctx: TestContext, userId: number): string {
  const session = createSession(ctx.holder.db, userId);
  return `ky_sid=${session.token}`;
}

export async function createTestContext(): Promise<TestContext> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaoyan-test-'));
  const attachments = path.join(dir, 'attachments');
  const holder = new DatabaseHolder(path.join(dir, 'test.db'));
  // 1 号账号是迁移时插的占位，这里给它设一个测试密码，然后灌演示数据
  bootstrapAdmin(holder.db, ADMIN.password);
  seedDemo(holder.db, { attachmentsDir: attachments });
  const app = await buildApp({
    holder,
    attachmentsDir: attachments,
    clientDist: path.join(dir, 'no-client'),
    logger: false,
  });
  await app.ready();
  const ctx: TestContext = { app, holder, dir, attachments };
  const login = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: ADMIN,
  });
  if (login.statusCode !== 200) throw new Error(`测试登录失败：${login.body}`);
  const setCookie = login.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  ctx.cookie = String(raw ?? '').split(';')[0];
  return ctx;
}

export async function destroyTestContext(ctx: TestContext): Promise<void> {
  await ctx.app.close();
  ctx.holder.close();
  fs.rmSync(ctx.dir, { recursive: true, force: true });
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
}

export async function api<T = any>(
  ctx: TestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<ApiResult<T>> {
  const response = await ctx.app.inject({
    method,
    url,
    payload: payload === undefined ? undefined : (payload as never),
    headers: ctx.cookie ? { cookie: ctx.cookie } : undefined,
  });
  let body: unknown = null;
  try {
    body = response.body ? JSON.parse(response.body) : null;
  } catch {
    body = response.body;
  }
  return { status: response.statusCode, body: body as T };
}

export async function adminQuestion(ctx: TestContext, id: number) {
  const result = await api(ctx, 'GET', `/api/questions/${id}`);
  if (result.status !== 200) throw new Error(`question ${id} load failed: ${JSON.stringify(result.body)}`);
  return result.body;
}

export async function createQuestionSession(
  ctx: TestContext,
  paperId: number,
  input: Record<string, unknown>,
): Promise<{ id: number; sequenceNumber: number; view: any }> {
  const created = await api(ctx, 'POST', '/api/practice-sessions', {
    paperId,
    kind: 'full',
    feedback: 'per_question',
    questionOrder: 'original',
    optionOrder: 'original',
    questionType: 'all',
    ...input,
  });
  if (created.status !== 200) throw new Error(`create session failed: ${JSON.stringify(created.body)}`);
  const view = await api(ctx, 'GET', `/api/practice-sessions/${created.body.id}`);
  return { ...created.body, view: view.body };
}

export function correctIds(q: any): number[] {
  return q.options.filter((o: any) => o.is_correct).map((o: any) => o.id);
}

export function wrongId(q: any): number {
  return q.options.find((o: any) => !o.is_correct).id;
}

/** 再建一个普通账号，返回它的 id 与可直接用的 cookie（用来验证数据隔离） */
export function createMember(ctx: TestContext, username = 'member1', password = 'test-member-123') {
  const user = createUser(ctx.holder.db, { username, password, displayName: username, role: 'member' });
  const session = createSession(ctx.holder.db, user.id);
  return { user, cookie: `ky_sid=${session.token}`, password };
}

/** 以另一个人的身份发请求 */
export async function apiAs<T = any>(
  ctx: TestContext,
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<ApiResult<T>> {
  const saved = ctx.cookie;
  ctx.cookie = cookie;
  try {
    return await api<T>(ctx, method, url, payload);
  } finally {
    ctx.cookie = saved;
  }
}
