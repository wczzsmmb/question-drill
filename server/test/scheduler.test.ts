import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, destroyTestContext, type TestContext } from './helpers.js';
import {
  nextCard as nextCardRaw,
  startSession as startSessionRaw,
  submitAttempt as submitAttemptRaw,
} from '../src/services/scheduler.js';
import { dayKey, getStudyTimezone as getStudyTimezoneRaw } from '../src/services/reviewPolicy.js';
import { asUser } from '../src/lib/scope.js';
import type { DB } from '../src/db/index.js';

/** 这些 service 直接从测试调用，没有 HTTP 请求上下文，显式以 1 号账号身份跑 */
function withUser<T extends (...args: never[]) => unknown>(fn: T): T {
  return ((...args: never[]) => asUser(1, () => fn(...args))) as unknown as T;
}
const startSession = withUser(startSessionRaw);
const nextCard = withUser(nextCardRaw);
const submitAttempt = withUser(submitAttemptRaw);
const getStudyTimezone = withUser(getStudyTimezoneRaw);

/**
 * 快刷调度验收测试（不依赖真实时钟：所有 now 都由这里注入）
 */

let ctx: TestContext;
let db: DB;
const TZ = 'Asia/Shanghai';

beforeEach(async () => {
  ctx = await createTestContext();
  db = ctx.holder.db;
  db.prepare("INSERT OR REPLACE INTO settings (user_id, key, value, updated_at) VALUES (1, 'studyTimezone', ?, ?)").run(
    JSON.stringify(TZ),
    new Date().toISOString(),
  );
});

afterEach(async () => {
  await destroyTestContext(ctx);
});

function addCards(count: number, prefix: string): number[] {
  const at = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO cards (type, title, front, back, cloze_text, compare, trap, edited, created_at, updated_at)
     VALUES ('qa', ?, ?, ?, '', '[]', NULL, 1, ?, ?)`,
  );
  const ids: number[] = [];
  for (let i = 1; i <= count; i += 1) {
    const info = stmt.run(`${prefix}${i}`, `${prefix}${i} 的正面`, `${prefix}${i} 的背面`, at, at);
    ids.push(Number(info.lastInsertRowid));
  }
  return ids;
}

const at = (iso: string) => new Date(iso);
const plus = (date: Date, ms: number) => new Date(date.getTime() + ms);

function memberOrder(roundId: number): number[] {
  return (
    db.prepare('SELECT card_id FROM study_round_members WHERE round_id = ? ORDER BY position').all(roundId) as {
      card_id: number;
    }[]
  ).map((row) => row.card_id);
}

function progressOf(cardId: number) {
  return db.prepare('SELECT * FROM card_progress WHERE card_id = ?').get(cardId) as
    | { level: number; due_at: string; due_day: string; look_day: string | null; lapses: number; reps: number }
    | undefined;
}

describe('① 一路点下一张：覆盖不漏、能续刷、失败不丢位置', () => {
  it('100 张两组覆盖 20 张不同卡，第 3 组从第 21 张开始，重复取卡不推进', () => {
    addCards(100, 'BULK-');
    const scope = { search: 'BULK-' };
    const start = at('2026-03-01T08:00:00Z');

    const runGroup = (offsetMs: number) => {
      const session = startSession(db, scope, { groupSize: 10, now: plus(start, offsetMs) });
      const served: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        const now = plus(start, offsetMs + i * 15_000);
        const item = nextCard(db, session.sessionId, { now });
        expect(item.done).toBe(false);
        served.push(item.card!.id);
        submitAttempt(db, {
          cardId: item.card!.id,
          sessionId: session.sessionId,
          attemptId: item.attemptId!,
          rating: 'seen',
          now,
        });
      }
      return { session, served };
    };

    const g1 = runGroup(0);
    const g2 = runGroup(10 * 60_000);
    const all = [...g1.served, ...g2.served];
    expect(new Set(all).size).toBe(20);
    expect(all.length).toBe(20);

    // 只点下一张：不产生成熟度档位
    expect(db.prepare('SELECT COUNT(*) AS n FROM card_progress').get()).toEqual({ n: 0 });

    // 刷新/退出再进：同一轮，从第 21 张继续
    const order = memberOrder(g1.session.roundId);
    const g3 = startSession(db, scope, { groupSize: 10, now: plus(start, 20 * 60_000) });
    expect(g3.roundId).toBe(g1.session.roundId);
    const next = nextCard(db, g3.sessionId, { now: plus(start, 20 * 60_000) });
    expect(next.card!.id).toBe(order[20]);
    expect(next.kind).toBe('forward');

    // 加载失败/重复请求：位置不变就返回同一张，不会漏卡
    const shownBefore = next.group!.shown;
    const replay = nextCard(db, g3.sessionId, { shown: shownBefore, now: plus(start, 20 * 60_000) });
    expect(replay.card!.id).toBe(next.card!.id);
    expect(replay.attemptId).toBe(next.attemptId);
    expect(replay.group!.shown).toBe(shownBefore);
  });
});

describe('② 改评级、重复请求与同日上限', () => {
  it('「模糊」改「掌握」等价于直接掌握，重复请求只生效一次', () => {
    const [a, b] = addCards(2, 'REVISE-');
    const t1 = at('2026-03-01T08:00:00Z');
    submitAttempt(db, { cardId: a, rating: 'good', attemptId: 'a1', host: 'single', now: t1 });
    submitAttempt(db, { cardId: b, rating: 'good', attemptId: 'b1', host: 'single', now: t1 });
    expect(progressOf(a)!.level).toBe(1);
    expect(progressOf(b)!.level).toBe(1);

    const t2 = at('2026-03-03T09:00:00Z');
    submitAttempt(db, { cardId: a, rating: 'hard', attemptId: 'a2', host: 'single', now: t2 });
    expect(progressOf(a)!.level).toBe(0);

    const revised = submitAttempt(db, { cardId: a, rating: 'good', attemptId: 'a2', host: 'single', now: plus(t2, 60_000) });
    const direct = submitAttempt(db, { cardId: b, rating: 'good', attemptId: 'b2', host: 'single', now: t2 });

    expect(revised.review.level).toBe(direct.review.level);
    expect(revised.review.dueAt).toBe(direct.review.dueAt);
    expect(revised.duplicate).toBe(true);

    // 再发一次同样的请求，结果不变
    const again = submitAttempt(db, { cardId: a, rating: 'good', attemptId: 'a2', host: 'single', now: plus(t2, 120_000) });
    expect(again.review.level).toBe(revised.review.level);
    expect(again.review.dueAt).toBe(revised.review.dueAt);

    const attempts = db
      .prepare('SELECT * FROM card_attempts WHERE card_id = ? AND attempt_id = ?')
      .all(a, 'a2') as { revisions: number }[];
    expect(attempts.length).toBe(1);
    expect(attempts[0].revisions).toBe(2); // hard → good → good
  });

  it('同一天反复点掌握刷不出「较稳」', () => {
    const [card] = addCards(1, 'SAME-');
    const t = at('2026-03-01T10:00:00Z');
    for (let i = 0; i < 5; i += 1) {
      submitAttempt(db, {
        cardId: card,
        rating: 'good',
        attemptId: `same-${i}`,
        host: 'single',
        now: plus(t, i * 60_000),
      });
    }
    expect(progressOf(card)!.level).toBe(1);

    // 先不会、当天回看再掌握：只贡献当天的一次成功
    const t2 = at('2026-03-02T10:00:00Z');
    submitAttempt(db, { cardId: card, rating: 'again', attemptId: 'd2-again', host: 'single', now: t2 });
    expect(progressOf(card)!.level).toBe(0);
    submitAttempt(db, { cardId: card, rating: 'good', attemptId: 'd2-good', host: 'single', now: plus(t2, 5 * 60_000) });
    expect(progressOf(card)!.level).toBe(1);
    submitAttempt(db, { cardId: card, rating: 'good', attemptId: 'd2-good2', host: 'single', now: plus(t2, 9 * 60_000) });
    expect(progressOf(card)!.level).toBe(1);
  });

  it('三次跨日掌握才算较稳，间隔 1 → 3 → 7 天', () => {
    const [card] = addCards(1, 'LADDER-');
    const days = ['2026-03-01T10:00:00Z', '2026-03-02T10:00:00Z', '2026-03-05T10:00:00Z', '2026-03-12T10:00:00Z'];
    const dueDates: string[] = [];
    days.forEach((iso, i) => {
      const result = submitAttempt(db, {
        cardId: card,
        rating: 'good',
        attemptId: `ladder-${i}`,
        host: 'single',
        now: at(iso),
      });
      dueDates.push(result.review.dueAt!);
      expect(result.review.level).toBe(i + 1);
    });
    expect(dueDates[0]).toBe('2026-03-02T10:00:00.000Z');
    expect(dueDates[1]).toBe('2026-03-05T10:00:00.000Z');
    expect(dueDates[2]).toBe('2026-03-12T10:00:00.000Z');
    expect(progressOf(card)!.level).toBeGreaterThanOrEqual(3);
  });

  it('迟到的旧作答不会覆盖更新的作答', () => {
    const [card] = addCards(1, 'STALE-');
    const t1 = at('2026-03-01T08:00:00Z');
    submitAttempt(db, { cardId: card, rating: 'good', attemptId: 's1', host: 'single', now: t1 });
    const t2 = at('2026-03-05T08:00:00Z');
    submitAttempt(db, { cardId: card, rating: 'again', attemptId: 's2', host: 'single', now: t2 });
    const levelAfter = progressOf(card)!.level;
    const late = submitAttempt(db, {
      cardId: card,
      rating: 'hard',
      attemptId: 's1',
      host: 'single',
      now: plus(t2, 1000),
    });
    expect(late.stale).toBe(true);
    expect(progressOf(card)!.level).toBe(levelAfter);
  });
});

describe('③ 回看配额：每组至少 8 张往前走', () => {
  it('一堆「不会」+ 收藏卡时，10 次里最多 2 次回看', () => {
    const ids = addCards(30, 'QUOTA-');
    db.prepare(`UPDATE cards SET favorite = 1 WHERE id IN (${ids.slice(0, 10).join(',')})`).run();
    const scope = { search: 'QUOTA-' };
    const start = at('2026-03-01T08:00:00Z');
    const session = startSession(db, scope, { groupSize: 10, now: start });

    const kinds: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const now = plus(start, i * 30_000);
      const item = nextCard(db, session.sessionId, { now });
      kinds.push(item.kind!);
      submitAttempt(db, {
        cardId: item.card!.id,
        sessionId: session.sessionId,
        attemptId: item.attemptId!,
        rating: 'again',
        now,
      });
    }
    const lookbacks = kinds.filter((kind) => kind === 'lookback').length;
    expect(kinds.filter((kind) => kind === 'forward').length).toBeGreaterThanOrEqual(8);
    expect(lookbacks).toBeLessThanOrEqual(2);

    // 同一张卡一组里只出现一次
    const shows = db
      .prepare('SELECT card_id, COUNT(*) AS n FROM study_session_shows WHERE session_id = ? GROUP BY card_id')
      .all(session.sessionId) as { card_id: number; n: number }[];
    expect(shows.every((row) => row.n === 1)).toBe(true);
  });

  it('没有到期卡时 10 次全部向前', () => {
    addCards(30, 'PLAIN-');
    const scope = { search: 'PLAIN-' };
    const start = at('2026-03-01T08:00:00Z');
    const session = startSession(db, scope, { groupSize: 10, now: start });
    const kinds: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const now = plus(start, i * 20_000);
      const item = nextCard(db, session.sessionId, { now });
      kinds.push(item.kind!);
      submitAttempt(db, {
        cardId: item.card!.id,
        sessionId: session.sessionId,
        attemptId: item.attemptId!,
        rating: 'good',
        now,
      });
    }
    expect(kinds.filter((kind) => kind === 'lookback').length).toBe(0);
    expect(kinds.length).toBe(10);
  });

  it('整轮覆盖完就收尾，遗留回看留给后面的组', () => {
    const ids = addCards(3, 'TAIL-');
    const scope = { search: 'TAIL-' };
    const start = at('2026-03-01T08:00:00Z');
    const session = startSession(db, scope, { groupSize: 10, now: start });
    const served: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const now = plus(start, i * 20_000);
      const item = nextCard(db, session.sessionId, { now });
      served.push(item.card!.id);
      submitAttempt(db, {
        cardId: item.card!.id,
        sessionId: session.sessionId,
        attemptId: item.attemptId!,
        rating: 'again',
        now,
      });
    }
    const afterAll = nextCard(db, session.sessionId, { now: plus(start, 5 * 60_000) });
    expect(afterAll.done).toBe(true);
    expect(afterAll.reason).toBe('round_complete');
    expect(served.sort()).toEqual([...ids].sort());

    // 遗留排期保留：这几张当天还能被回看一次，之后留到次日
    const dueToday = db
      .prepare('SELECT COUNT(*) AS n FROM card_progress WHERE card_id IN (?,?,?) AND due_at <= ?')
      .get(...ids, plus(start, 5 * 60_000).toISOString()) as { n: number };
    expect(dueToday.n).toBe(3);
  });

  it('较稳的卡到期还能再见；后来点不会仍能回来', () => {
    const [card] = addCards(1, 'MATURE-');
    ['2026-03-01T10:00:00Z', '2026-03-02T10:00:00Z', '2026-03-05T10:00:00Z'].forEach((iso, i) => {
      submitAttempt(db, { cardId: card, rating: 'good', attemptId: `m-${i}`, host: 'single', now: at(iso) });
    });
    expect(progressOf(card)!.level).toBe(3);

    // 到期：把到期时间挪到过去，模拟"较稳的卡到期"
    const past = '2026-03-10T00:00:00.000Z';
    db.prepare('UPDATE card_progress SET due_at = ?, due_day = ? WHERE card_id = ?').run(
      past,
      dayKey(past, TZ),
      card,
    );
    const reviewSession = startSession(db, { mode: 'review' }, { groupSize: 10, now: at('2026-03-12T08:00:00Z') });
    const due = nextCard(db, reviewSession.sessionId, { now: at('2026-03-12T08:00:00Z') });
    expect(due.done).toBe(false);
    expect(due.card!.id).toBe(card);

    // 之后点不会：回到待确认档，保留历史，当天可以回来
    const t = at('2026-03-12T08:10:00Z');
    submitAttempt(db, { cardId: card, rating: 'again', host: 'single', now: t });
    const after = progressOf(card)!;
    expect(after.level).toBe(0);
    expect(after.lapses).toBeGreaterThanOrEqual(1);
    expect(after.due_at <= t.toISOString()).toBe(true);

    // 当天被回看过一次后再次不会 → 留到次日
    db.prepare('UPDATE card_progress SET look_day = ? WHERE card_id = ?').run(dayKey(t, TZ), card);
    const t2 = plus(t, 5 * 60_000);
    submitAttempt(db, { cardId: card, rating: 'again', host: 'single', now: t2 });
    expect(progressOf(card)!.due_at > t2.toISOString()).toBe(true);
    expect(getStudyTimezone(db)).toBe(TZ);
  });

  it('只点下一张不写档位，也不改到期日', () => {
    const [card] = addCards(1, 'SEENONLY-');
    const t = at('2026-03-01T08:00:00Z');
    submitAttempt(db, { cardId: card, rating: 'good', attemptId: 'e1', host: 'single', now: t });
    const before = progressOf(card)!;
    submitAttempt(db, { cardId: card, rating: 'seen', attemptId: 'e2', host: 'single', now: plus(t, 60_000) });
    const after = progressOf(card)!;
    expect(after.level).toBe(before.level);
    expect(after.due_at).toBe(before.due_at);
  });
});
