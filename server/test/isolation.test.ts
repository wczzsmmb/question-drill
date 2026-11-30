import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSession, resetLoginFailures } from '../src/services/authService.js';
import {
  ADMIN,
  api,
  apiAs,
  createMember,
  createTestContext,
  destroyTestContext,
  type TestContext,
} from './helpers.js';

/**
 * 多用户隔离：两个人用同一份题库，但练习、错题、收藏、背诵进度、标注、设置各归各的。
 * 这里只通过 HTTP 验证，顺带覆盖「没登录一律 401」。
 */

let ctx: TestContext;
let member: { user: { id: number }; cookie: string; password: string };

beforeEach(async () => {
  // 登录失败计数是进程内 Map，测试之间要清掉
  resetLoginFailures();
  ctx = await createTestContext();
  member = createMember(ctx);
});

afterEach(async () => {
  resetLoginFailures();
  await destroyTestContext(ctx);
});

/** 不带头直接打接口 */
async function anon(method: 'GET' | 'POST', url: string) {
  const response = await ctx.app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
  return { status: response.statusCode, body: JSON.parse(response.body || 'null') };
}

describe('账号', () => {
  it('没登录的请求一律 401', async () => {
    for (const url of ['/api/home', '/api/records', '/api/settings', '/api/cards']) {
      const result = await anon('GET', url);
      expect(result.status, url).toBe(401);
      expect(result.body.error.code).toBe('unauthorized');
    }
    expect((await anon('POST', '/api/practice-sessions')).status).toBe(401);
  });

  it('登录成功给会话 Cookie，退出后就失效', async () => {
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(JSON.parse(me.body).user.username).toBe('admin');

    await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('密码错误进不来，用户名不存在也是同一句话', async () => {
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'nope-nope-nope' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(JSON.parse(wrong.body).error.message).toBe('用户名或密码不正确');

    const missing = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'nobody', password: 'nope-nope-nope' },
    });
    expect(missing.statusCode).toBe(401);
    expect(JSON.parse(missing.body).error.message).toBe('用户名或密码不正确');
  });

  it('密码不对时会按 IP+用户名 锁一段时间', async () => {
    for (let i = 0; i < 5; i += 1) {
      await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: `bad-${i}` } });
    }
    const locked = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(locked.statusCode).toBe(401);
    expect(JSON.parse(locked.body).error.message).toContain('分钟后再试');
  });

  it('禁用账号后它的会话立刻失效', async () => {
    expect((await apiAs(ctx, member.cookie, 'GET', '/api/home')).status).toBe(200);
    ctx.holder.db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(member.user.id);
    expect((await apiAs(ctx, member.cookie, 'GET', '/api/home')).status).toBe(401);
  });

  it('登录 Cookie 管很久（400 天），不是一会儿就退', async () => {
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    const setCookie = String(login.headers['set-cookie']);
    const maxAge = Number(/Max-Age=(\d+)/.exec(setCookie)?.[1] ?? 0);
    expect(maxAge).toBeGreaterThanOrEqual(365 * 86_400);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
  });

  it('改密码后这台设备继续登录，只把其它设备踢掉', async () => {
    // member 在另一台设备上也登着（第二个会话）
    const other = createMember(ctx, 'member2');
    const otherDevice = createSession(ctx.holder.db, member.user.id);
    const changed = await apiAs(ctx, member.cookie, 'POST', '/api/auth/password', {
      current: member.password,
      next: 'brand-new-pass-1',
    });
    expect(changed.status).toBe(200);
    // 当前设备不受影响
    expect((await apiAs(ctx, member.cookie, 'GET', '/api/home')).status).toBe(200);
    // 另一台设备被踢
    expect((await apiAs(ctx, `ky_sid=${otherDevice.token}`, 'GET', '/api/home')).status).toBe(401);
    // 别人（另一个账号）当然也没事
    expect((await apiAs(ctx, other.cookie, 'GET', '/api/home')).status).toBe(200);
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'member1', password: 'brand-new-pass-1' },
    });
    expect(login.statusCode).toBe(200);
  });
});

describe('数据隔离', () => {
  it('两个人的练习记录 / 错题 / 首页统计互不可见', async () => {
    const papers = await api(ctx, 'GET', '/api/papers');
    const paper = papers.body[0];
    const created = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: paper.id,
      kind: 'full',
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
    });
    expect(created.status).toBe(200);
    const view = await api(ctx, 'GET', `/api/practice-sessions/${created.body.id}`);
    const first = view.body.questions[0];
    const wrongOption = first.options.find((option: { isCorrect: boolean }) => !option.isCorrect);
    await api(ctx, 'POST', `/api/practice-sessions/${created.body.id}/questions/${first.id}/submit`, {
      answer: [wrongOption.id],
    });
    await api(ctx, 'POST', `/api/practice-sessions/${created.body.id}/complete`, {});

    // admin 有自己的记录
    const adminRecords = await api(ctx, 'GET', '/api/records');
    expect(adminRecords.body.items.length).toBeGreaterThan(0);
    const adminMistakes = await api(ctx, 'GET', '/api/mistakes');
    expect(adminMistakes.body.items.length).toBe(1);

    // member 看到的还是空的
    const memberRecords = await apiAs(ctx, member.cookie, 'GET', '/api/records');
    expect(memberRecords.body.items).toHaveLength(0);
    const memberMistakes = await apiAs(ctx, member.cookie, 'GET', '/api/mistakes');
    expect(memberMistakes.body.items).toHaveLength(0);
    const memberHome = await apiAs(ctx, member.cookie, 'GET', '/api/home');
    expect(memberHome.body.recent).toHaveLength(0);
    const memberStats = await apiAs(ctx, member.cookie, 'GET', '/api/stats');
    expect(memberStats.body.counts.attempts).toBe(0);
    expect(memberStats.body.counts.sessions).toBe(0);
  });

  it('拿到别人的练习 id 也读不出来', async () => {
    const papers = await api(ctx, 'GET', '/api/papers');
    const created = await api(ctx, 'POST', '/api/practice-sessions', {
      paperId: papers.body[0].id,
      kind: 'full',
      feedback: 'per_question',
      questionOrder: 'original',
      optionOrder: 'original',
      questionType: 'all',
    });
    const stolen = await apiAs(ctx, member.cookie, 'GET', `/api/practice-sessions/${created.body.id}`);
    expect(stolen.status).toBe(404);
    const stolenRecords = await apiAs(ctx, member.cookie, 'GET', `/api/records`);
    expect(stolenRecords.body.items).toHaveLength(0);
  });

  it('收藏、标注、自评、设置都是各管各的', async () => {
    const papers = await api(ctx, 'GET', '/api/papers');
    const questions = await api(ctx, 'GET', `/api/questions?paperId=${papers.body[0].id}&wrongOnly=false`);
    const questionId = questions.body.items[0].questionId;

    // 收藏
    await api(ctx, 'PUT', `/api/questions/${questionId}/favorite`, { favorite: true });
    expect((await api(ctx, 'GET', `/api/questions/${questionId}`)).body.favorite).toBe(true);
    expect((await apiAs(ctx, member.cookie, 'GET', `/api/questions/${questionId}`)).body.favorite).toBe(false);
    const favoriteList = await api(ctx, 'GET', '/api/questions?favorite=true&wrongOnly=false');
    expect(favoriteList.body.items.map((item: { questionId: number }) => item.questionId)).toContain(questionId);
    const memberFavorites = await apiAs(ctx, member.cookie, 'GET', '/api/questions?favorite=true&wrongOnly=false');
    expect(memberFavorites.body.items).toHaveLength(0);

    // 自评
    await api(ctx, 'PUT', `/api/mistakes/question/${questionId}/self-level`, { level: 'dont_know' });
    const adminHistory = await api(ctx, 'GET', `/api/mistakes/question/${questionId}/history`);
    expect(adminHistory.body.selfLevel).toBe('dont_know');
    const memberHistory = await apiAs(ctx, member.cookie, 'GET', `/api/mistakes/question/${questionId}/history`);
    expect(memberHistory.body.selfLevel).toBeNull();

    // 标注
    const admin = await api(ctx, 'GET', `/api/questions/${questionId}`);
    const blockText: string = admin.body.defaultAnalysis ?? '';
    const quote = blockText.slice(0, 6);
    const created = await api(ctx, 'POST', `/api/questions/${questionId}/annotations`, {
      source: 'default',
      blockId: 'p0',
      startOffset: 0,
      endOffset: quote.length,
      quote,
      note: 'admin 的标注',
    });
    expect(created.status).toBe(200);
    const adminList = (await api(ctx, 'GET', `/api/questions/${questionId}/annotations`)).body as { id: number }[];
    expect(adminList.map((item) => item.id)).toContain(created.body.id);
    expect((await apiAs(ctx, member.cookie, 'GET', `/api/questions/${questionId}/annotations`)).body).toHaveLength(0);
    // 别人的标注 id 改不动
    const steal = await apiAs(ctx, member.cookie, 'PATCH', `/api/annotations/${created.body.id}`, { note: '改一下' });
    expect(steal.status).toBe(404);

    // 设置
    const settings = await api(ctx, 'GET', '/api/settings');
    await api(ctx, 'PUT', '/api/settings', { ...settings.body, readingFontSize: 22 });
    expect((await api(ctx, 'GET', '/api/settings')).body.readingFontSize).toBe(22);
    expect((await apiAs(ctx, member.cookie, 'GET', '/api/settings')).body.readingFontSize).toBe(18);
  });

  it('背诵进度各算各的：一个人刷过的卡不会出现在另一个人的到期里', async () => {
    const session = await api(ctx, 'POST', '/api/study/session', { scope: {}, groupSize: 5 });
    expect(session.status).toBe(200);
    const next = await api(ctx, 'GET', `/api/study/next?sessionId=${session.body.sessionId}`);
    expect(next.status).toBe(200);
    await api(ctx, 'POST', '/api/study/attempt', {
      sessionId: session.body.sessionId,
      attemptId: next.body.attemptId,
      cardId: next.body.card.id,
      rating: 'good',
    });
    const adminCards = await api(ctx, 'GET', '/api/cards?source=reviewed');
    expect(adminCards.body.items.length).toBeGreaterThan(0);
    const memberCards = await apiAs(ctx, member.cookie, 'GET', '/api/cards?source=reviewed');
    expect(memberCards.body.items).toHaveLength(0);
    // 另一个人的 study 轮次也不能被接管
    const memberNext = await apiAs(ctx, member.cookie, 'GET', `/api/study/next?sessionId=${session.body.sessionId}`);
    expect(memberNext.status).toBe(404);
  });

  it('错题笔记与归档只影响自己', async () => {
    const papers = await api(ctx, 'GET', '/api/papers');
    const questions = await api(ctx, 'GET', `/api/questions?paperId=${papers.body[0].id}&wrongOnly=false`);
    const questionId = questions.body.items[0].questionId;
    await api(ctx, 'PUT', `/api/mistakes/question/${questionId}/note`, { content: 'admin 的笔记' });
    expect((await api(ctx, 'GET', `/api/mistakes/question/${questionId}/history`)).body.note).toBe('admin 的笔记');
    expect((await apiAs(ctx, member.cookie, 'GET', `/api/mistakes/question/${questionId}/history`)).body.note).toBe('');
  });
});
