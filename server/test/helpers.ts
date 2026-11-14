import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { DatabaseHolder } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';

export interface TestContext {
  app: FastifyInstance;
  holder: DatabaseHolder;
  dir: string;
  attachments: string;
}

export async function createTestContext(): Promise<TestContext> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaoyan-test-'));
  const attachments = path.join(dir, 'attachments');
  const holder = new DatabaseHolder(path.join(dir, 'test.db'));
  seedDemo(holder.db, { attachmentsDir: attachments });
  const app = await buildApp({
    holder,
    attachmentsDir: attachments,
    clientDist: path.join(dir, 'no-client'),
    logger: false,
  });
  await app.ready();
  return { app, holder, dir, attachments };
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
