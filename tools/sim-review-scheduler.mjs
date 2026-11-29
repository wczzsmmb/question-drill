#!/usr/bin/env node
/**
 * 背诵调度算法模拟器（纯内存 + 真实 ts-fsrs 6 + 可控时钟，不碰数据库）
 *
 * 目的：改 reviewPolicy.ts / cardService.ts 之前，先把「两层调度」跑通，
 * 验证规格第 7 节的 8 个验收场景。
 *
 * 三个状态分开记：
 *   1. 本轮覆盖 round.covered   —— 这轮快刷过了没有（评级或点下一张才写）
 *   2. 本轮重试 round.retry     —— 这张卡什么时候可以在本轮再出现一次
 *   3. FSRS 记忆 memory         —— 只在用户明确评级时更新，决定跨天复习
 *
 * 运行：node tools/sim-review-scheduler.mjs
 *
 * ⚠️ 注意：线上引擎最终定为「成熟度档位」(server/src/services/reviewPolicy.ts)，
 * 不是 FSRS。这个脚本保留下来是当年对比两种引擎、验证「覆盖 / 回看 / 幂等 / 续刷」
 * 这些与引擎无关的调度规则用的；FSRS 那一层现在不参与线上排期。
 * 线上口径的验收测试见 server/test/scheduler.test.ts。
 */
import assert from 'node:assert/strict';
import { createEmptyCard, fsrs, generatorParameters, Rating, State } from 'ts-fsrs';

const MIN = 60_000;
const DAY = 86_400_000;
const RETENTION = 0.9;

/* ------------------------------------------------------------------ *
 * 0. 可控时钟
 * ------------------------------------------------------------------ */
class Clock {
  constructor(iso = '2026-03-01T08:00:00.000Z') {
    this.t = new Date(iso).getTime();
  }
  now() {
    return new Date(this.t);
  }
  advance(ms) {
    this.t += ms;
    return this.now();
  }
}

/* ------------------------------------------------------------------ *
 * 1. FSRS 层：同一次评级只有一个权威的下次时间
 * ------------------------------------------------------------------ */
const f = fsrs(generatorParameters({ request_retention: RETENTION }));
const GRADE = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good };

/** 按「作答前的记忆快照 + 最终评级」算；改评级也走这里重算 */
function applyGrade(memoryBefore, grade, answeredAt) {
  const base = memoryBefore ? toCard(memoryBefore) : createEmptyCard(new Date(answeredAt));
  const { card } = f.next(base, new Date(answeredAt), GRADE[grade]);
  return fromCard(card);
}
const toCard = (m) => ({ ...m, due: new Date(m.due), last_review: m.last_review ? new Date(m.last_review) : undefined });
const fromCard = (c) => ({
  due: new Date(c.due).toISOString(),
  stability: c.stability,
  difficulty: c.difficulty,
  elapsed_days: c.elapsed_days,
  scheduled_days: c.scheduled_days,
  learning_steps: c.learning_steps,
  reps: c.reps,
  lapses: c.lapses,
  state: c.state,
  last_review: c.last_review ? new Date(c.last_review).toISOString() : undefined,
});
/** 只读：预计回忆概率，用于「已到期卡里谁更可能忘」排序 */
const recallProbability = (m, now) => f.retrievability(toCard(m), new Date(now), false);
const hasArrived = (iso, now) => Date.parse(iso) <= new Date(now).getTime();

/* ------------------------------------------------------------------ *
 * 2. 存储：cards / memory / attempts / rounds / sessions
 * ------------------------------------------------------------------ */
class Store {
  constructor(clock, { maxRoundRetries = Infinity } = {}) {
    this.clock = clock;
    this.maxRoundRetries = maxRoundRetries;
    this.cards = new Map(); // id -> { id, questionId, demerit }
    this.memory = new Map(); // cardId -> FSRS memory（没有 = 从没评过级）
    this.attempts = new Map(); // `${roundId}:${attemptId}` -> attempt（幂等键）
    this.rounds = new Map();
    this.sessions = new Map();
    this.seq = 0;
  }

  addCards(n, { questionOf = (i) => Math.ceil((i + 1) / 2), demeritOf = () => 0 } = {}) {
    const ids = [];
    for (let i = 0; i < n; i += 1) {
      this.seq += 1;
      this.cards.set(this.seq, { id: this.seq, questionId: questionOf(i), demerit: demeritOf(i) });
      ids.push(this.seq);
    }
    return ids;
  }

  /** 开一轮：固定成员 + 稳定顺序（随机也只洗一次并存在本轮里） */
  startRound(scopeKey, cardIds, { random = false, seed = 1 } = {}) {
    const existing = [...this.rounds.values()].find((r) => r.scopeKey === scopeKey && !r.completedAt);
    if (existing) return existing; // 退出重进：接着没刷完的那一轮
    const round = {
      id: this.rounds.size + 1,
      scopeKey,
      order: random ? shuffleDeterministic(cardIds, seed) : [...cardIds],
      covered: new Map(), // cardId -> { at, rating }
      retry: new Map(), // cardId -> { due, priority }  priority 0=again 1=hard
      retried: new Map(), // cardId -> 本轮已被重试过几次（可选上限：防止难卡霸占名额）
      createdAt: this.clock.now().toISOString(),
      completedAt: null,
    };
    this.rounds.set(round.id, round);
    return round;
  }

  /** 一组 = 一次会话；改每组张数不清轮次状态，只开新会话 */
  startSession(round, { groupSize = 10, groupKey = 'g1' } = {}) {
    const key = `${round.id}|${groupKey}`;
    if (!this.sessions.has(key)) {
      this.sessions.set(key, {
        key,
        roundId: round.id,
        groupSize,
        shown: 0,
        firstCover: 0,
        retryShown: 0,
        sinceRetry: 0,
        retried: new Set(),
        served: [],
        finished: false,
      });
    }
    return this.sessions.get(key);
  }

  isRoundComplete(round) {
    const live = round.order.filter((id) => this.cards.has(id));
    return live.length > 0 && live.every((id) => round.covered.has(id));
  }

  /** 取下一张：服务端唯一入口，只看本轮成员状态，不用 OFFSET */
  next(session) {
    const round = this.rounds.get(session.roundId);
    const now = this.clock.now();
    if (session.finished) return null;
    if (session.groupSize > 0 && session.shown >= session.groupSize) {
      session.finished = true;
      return null;
    }

    const uncovered = round.order.filter((id) => this.cards.has(id) && !round.covered.has(id));
    const readyRetries = round.order
      .filter((id) => {
        const r = round.retry.get(id);
        if (!this.cards.has(id) || !r || session.retried.has(id) || !hasArrived(r.due, now)) return false;
        return (round.retried.get(id) ?? 0) < this.maxRoundRetries;
      })
      .sort((a, b) => {
        const ra = round.retry.get(a);
        const rb = round.retry.get(b);
        return ra.priority - rb.priority || ra.due.localeCompare(rb.due) || a - b;
      });

    // 重试配额：每组 20%（10→2、20→4）；「全部」按每 10 次 2 次滚动
    const quotaOk =
      session.groupSize > 0
        ? session.retryShown < Math.floor(session.groupSize * 0.2)
        : session.retryShown < Math.ceil(session.shown / 5);

    let pick = null;
    const cadenceOk = session.sinceRetry >= 4;
    if (readyRetries.length > 0 && quotaOk && (cadenceOk || uncovered.length === 0)) {
      pick = { cardId: readyRetries[0], kind: 'retry' };
    } else if (uncovered.length > 0) {
      pick = { cardId: this.pickFirstCover(uncovered, round, now), kind: 'first' };
    } else if (readyRetries.length > 0 && quotaOk) {
      pick = { cardId: readyRetries[0], kind: 'retry' };
    }
    if (!pick) {
      session.finished = true; // 首覆耗尽 + 没有可立即展示的重试 → 本组结束
      return null;
    }

    session.shown += 1;
    session.served.push({ cardId: pick.cardId, kind: pick.kind });
    if (pick.kind === 'retry') {
      session.retryShown += 1;
      session.retried.add(pick.cardId);
      round.retried.set(pick.cardId, (round.retried.get(pick.cardId) ?? 0) + 1);
      session.sinceRetry = 0;
    } else {
      session.firstCover += 1;
      session.sinceRetry += 1;
    }
    // 只「交付」，不标记覆盖：打开卡片本身不算过完
    return { cardId: pick.cardId, kind: pick.kind, attemptId: `${session.key}#${session.shown}` };
  }

  /** 首次覆盖优先级：未学 > 关联题错得多 > 已到期更可能忘 > 未到期 > 稳定顺序 */
  pickFirstCover(uncovered, round, now) {
    const rank = (id) => {
      const pos = round.order.indexOf(id);
      const m = this.memory.get(id);
      if (!m) return [0, -this.cards.get(id).demerit, pos];
      const dueAt = Date.parse(m.due);
      if (!hasArrived(m.due, now)) return [1, 1, 0, dueAt, pos];
      return [1, 0, recallProbability(m, now), dueAt, pos];
    };
    return [...uncovered].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      for (let i = 0; i < Math.max(ra.length, rb.length); i += 1) {
        const d = (ra[i] ?? 0) - (rb[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    })[0];
  }

  /** 提交一次作答：attemptId 幂等；改评级按「作答前快照」重算 */
  submit({ session, cardId, attemptId, grade }) {
    const round = this.rounds.get(session.roundId);
    const key = `${round.id}:${attemptId}`;
    const now = this.clock.now();
    const existing = this.attempts.get(key);
    if (existing && existing.cardId !== cardId) throw new Error('attemptId 复用到别的卡');

    const memoryBefore = existing ? existing.memoryBefore : this.memory.get(cardId) ?? null;
    const answeredAt = existing ? new Date(existing.answeredAt) : now;

    // 1) FSRS：只有明确评级才动记忆状态；seen 完全不动
    const memoryAfter = grade === 'seen' ? memoryBefore : applyGrade(memoryBefore, grade, answeredAt);
    if (grade !== 'seen') this.memory.set(cardId, memoryAfter);

    // 2) 本轮覆盖：幂等，覆盖数只算一次
    if (!round.covered.has(cardId)) round.covered.set(cardId, { at: now.toISOString(), rating: grade });
    else round.covered.get(cardId).rating = grade;

    // 3) 本轮重试：good 毕业；hard/again 用 FSRS 给的下次时间当重试时间
    if (grade === 'good' || grade === 'seen') round.retry.delete(cardId);
    else round.retry.set(cardId, { due: memoryAfter.due, priority: grade === 'again' ? 0 : 1 });

    const attempt = {
      key,
      attemptId,
      cardId,
      roundId: round.id,
      answeredAt: answeredAt.toISOString(),
      grade,
      memoryBefore,
      memoryAfter,
      revisions: existing ? existing.revisions + 1 : 0,
    };
    this.attempts.set(key, attempt);

    if (this.isRoundComplete(round)) round.completedAt = now.toISOString();
    return attempt;
  }

  /** 有效复习数：只认明确评级，且按卡去重（改评级不重复计） */
  validReviewCount(cardIds = null) {
    const cards = new Set();
    for (const a of this.attempts.values()) {
      if (a.grade === 'seen') continue;
      if (cardIds && !cardIds.includes(a.cardId)) continue;
      cards.add(a.cardId);
    }
    return cards.size;
  }

  /** 「待复习」筛选：只取正式学习过（有记忆状态）且已经到期的卡 */
  dueFilter(cardIds, now = this.clock.now()) {
    return cardIds.filter((id) => {
      const m = this.memory.get(id);
      return !!m && hasArrived(m.due, now);
    });
  }
}

function shuffleDeterministic(ids, seed) {
  const out = [...ids];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i -= 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 把一张卡养成 Review 状态（模拟以前学过、已到期的旧卡） */
function warmReviewState(store, cardId, { dueInDays = -1 } = {}) {
  const clock = store.clock;
  let m = applyGrade(null, 'good', clock.now());
  store.memory.set(cardId, m);
  clock.advance(10 * MIN);
  m = applyGrade(m, 'good', clock.now());
  store.memory.set(cardId, m);
  const target = Date.parse(m.due) - dueInDays * DAY;
  clock.advance(Math.max(0, target - clock.now().getTime()));
  return store.memory.get(cardId);
}

/* ------------------------------------------------------------------ *
 * 3. 驱动一组
 * ------------------------------------------------------------------ */
function runGroup(store, round, { groupSize = 10, groupKey = 'g1', stepMs = 20_000, answer }) {
  const session = store.startSession(round, { groupSize, groupKey });
  const log = [];
  for (;;) {
    const item = store.next(session);
    if (!item) break;
    const grade = answer(item, store.clock.now());
    store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade });
    log.push({ ...item, grade });
    if (stepMs) store.clock.advance(stepMs);
  }
  return { session, log };
}

/* ------------------------------------------------------------------ *
 * 4. 验收场景
 * ------------------------------------------------------------------ */
const results = [];
function scenario(name, fn) {
  try {
    results.push({ ok: true, name, detail: fn() });
  } catch (err) {
    results.push({ ok: false, name, detail: err.message });
  }
}

/* ① 100 张、每组 10、全点下一张 */
scenario('① 100 张 / 每组 10 / 全点下一张', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(100);
  const round = store.startRound('all', ids);

  const g1 = runGroup(store, round, { groupSize: 10, groupKey: 'g1', answer: () => 'seen' });
  const g2 = runGroup(store, round, { groupSize: 10, groupKey: 'g2', answer: () => 'seen' });
  const covered = new Set(round.covered.keys());

  assert.equal(g1.log.length, 10);
  assert.equal(g2.log.length, 10);
  assert.equal(covered.size, 20, '两组合计必须覆盖 20 张不同卡');
  assert.equal([...g1.log, ...g2.log].filter((x) => x.kind === 'retry').length, 0, 'seen 不应产生重试');
  assert.equal(store.validReviewCount(ids), 0, '全点下一张不得产生有效复习');
  assert.equal(store.memory.size, 0, 'seen 不得写记忆状态');

  const resumed = store.startRound('all', ids); // 刷新 = 恢复同一轮
  assert.equal(resumed.id, round.id, '刷新后必须接同一轮');
  const g3 = store.startSession(resumed, { groupSize: 10, groupKey: 'g3' });
  const firstOfThird = store.next(g3);
  assert.equal(firstOfThird.cardId, round.order[20], '第 3 组第一张应是本轮第 21 张');

  return `覆盖 ${covered.size} 张不同卡 / 有效复习 0 / 续刷从第 21 张开始`;
});

/* ② 80 张全部模式，边评级边加载，必须覆盖到原分页边界的第 41 张 */
scenario('② 80 张 / 全部模式 / 边评级边加载', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(80);
  const round = store.startRound('all', ids);
  const session = store.startSession(round, { groupSize: 0, groupKey: 'all' });
  const served = [];

  for (;;) {
    const item = store.next(session);
    if (!item) break;
    served.push(item.cardId);
    const grade = item.cardId % 9 === 0 ? 'again' : item.cardId % 4 === 0 ? 'hard' : 'good';
    store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade });
    clock.advance(45_000);
  }

  assert.equal(round.covered.size, 80, `80 张必须全部覆盖，实际 ${round.covered.size}`);
  assert.ok(served.includes(round.order[40]), '第 41 张必须出现过');
  assert.ok(store.isRoundComplete(round), '整轮应判定完成');

  // 旧做法（ORDER BY 最近复习时间 + OFFSET 翻页）具体漏在哪：
  const coveredFirstPage = new Set(round.order.slice(0, 40));
  const oldPage2 = [...round.order.filter((id) => !coveredFirstPage.has(id)), ...round.order.filter((id) => coveredFirstPage.has(id))].slice(
    40,
    80,
  );
  const oldNewCards = oldPage2.filter((id) => !coveredFirstPage.has(id)).length;

  return `覆盖 ${round.covered.size}/80，含第 41 张，共展示 ${served.length} 次；旧 OFFSET 翻页第 2 页新卡 ${oldNewCards} 张（漏 41~80）`;
});

/* ③ 新卡点「不会」：不立刻重现，到点且配额允许才重试，覆盖仍算 1 */
scenario('③ 新卡点「不会」的短时重学', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(30);
  const round = store.startRound('all', ids);
  const session = store.startSession(round, { groupSize: 10, groupKey: 'g1' });

  const first = store.next(session);
  store.submit({ session, cardId: first.cardId, attemptId: first.attemptId, grade: 'again' });
  const memory = store.memory.get(first.cardId);
  assert.equal(memory.state, State.Learning, '新卡 again 应落在短时学习步骤');
  assert.equal(Date.parse(memory.due) - clock.now().getTime(), MIN, 'again 的下次时间应是 1 分钟后');
  assert.equal(round.covered.size, 1, '点一次评级覆盖数就 +1');

  const second = store.next(session);
  assert.notEqual(second.cardId, first.cardId, '未到时间不得把刚看完答案的原卡塞回来');
  store.submit({ session, cardId: second.cardId, attemptId: second.attemptId, grade: 'good' });

  clock.advance(MIN);
  let retry = null;
  while (!retry && session.shown < session.groupSize) {
    const item = store.next(session);
    if (!item) break;
    if (item.cardId === first.cardId) {
      retry = item;
      store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade: 'again' });
      break;
    }
    store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade: 'good' });
  }
  assert.ok(retry, '到点且配额允许时应穿插回来');
  assert.equal(retry.kind, 'retry');
  assert.equal([...store.attempts.values()].filter((a) => a.cardId === first.cardId).length, 2, '应是两次真实作答');
  assert.equal(store.validReviewCount([first.cardId]), 1, '覆盖数仍是 1');

  return `1m 内不重现；第 ${session.served.findIndex((s) => s.cardId === first.cardId && s.kind === 'retry') + 1} 次展示重试；该卡 2 次作答 / 覆盖 1 次`;
});

/* ④ 同组大量「不会」：10 次最多 2 次重试；刷得快时 10 次全向前 */
scenario('④ 同组大量「不会」的重试上限', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const round = store.startRound('all', store.addCards(40));
  const slow = runGroup(store, round, { groupSize: 10, groupKey: 'slow', stepMs: 20_000, answer: () => 'again' });
  const slowRetries = slow.log.filter((x) => x.kind === 'retry').length;
  assert.equal(slow.log.length, 10, '一组必须刷满 10 次（只要还有卡）');
  assert.ok(slowRetries <= 2, `10 次展示最多 2 次重试，实际 ${slowRetries}`);

  const clock2 = new Clock();
  const store2 = new Store(clock2);
  const round2 = store2.startRound('all', store2.addCards(40));
  const fast = runGroup(store2, round2, { groupSize: 10, groupKey: 'fast', stepMs: 0, answer: () => 'again' });
  assert.equal(fast.log.filter((x) => x.kind === 'retry').length, 0, '没一张到时间时不得为凑 20% 强行重试');
  assert.equal(new Set(fast.log.map((x) => x.cardId)).size, 10, '应连续推进 10 张不同卡');

  const seq = slow.log.map((x) => (x.kind === 'retry' ? 'R' : 'F')).join('');
  return `慢速 ${seq}（${slowRetries} 次重试）；快速 ${fast.log.map((x) => (x.kind === 'retry' ? 'R' : 'F')).join('')}`;
});

/* ⑤ 「模糊」改「掌握」= 一开始就点掌握；重复请求不双算 */
scenario('⑤ 「模糊」改「掌握」的一致性', () => {
  const build = () => {
    const clock = new Clock();
    const store = new Store(clock);
    const ids = store.addCards(3);
    warmReviewState(store, ids[0], { dueInDays: -1 }); // 已到期旧卡
    const round = store.startRound(`scope-${Math.random()}`, [ids[0]]);
    return { clock, store, round, session: store.startSession(round, { groupSize: 5, groupKey: 'g1' }), id: ids[0] };
  };

  const a = build();
  const itemA = a.store.next(a.session);
  a.store.submit({ session: a.session, cardId: itemA.cardId, attemptId: itemA.attemptId, grade: 'hard' });
  const hardMemory = a.store.memory.get(itemA.cardId);
  assert.equal(hardMemory.state, State.Review, '应仍处于 Review 状态');
  const answeredAt = a.store.attempts.get(`${a.round.id}:${itemA.attemptId}`).answeredAt;

  a.store.submit({ session: a.session, cardId: itemA.cardId, attemptId: itemA.attemptId, grade: 'good' });
  const revised = a.store.memory.get(itemA.cardId);
  a.store.submit({ session: a.session, cardId: itemA.cardId, attemptId: itemA.attemptId, grade: 'good' });
  const revisedAgain = a.store.memory.get(itemA.cardId);

  const b = build();
  const itemB = b.store.next(b.session);
  b.store.submit({ session: b.session, cardId: itemB.cardId, attemptId: itemB.attemptId, grade: 'good' });
  const directGood = b.store.memory.get(itemB.cardId);

  assert.deepEqual(revised, directGood, '改评级结果必须与「一开始就 Good」完全一致');
  assert.deepEqual(revisedAgain, revised, '重复请求结果必须一致');
  assert.notDeepEqual(hardMemory, revised, 'hard 与 good 的记忆状态应不同，说明确实从作答前状态重算了');
  assert.equal(a.store.validReviewCount([itemA.cardId]), 1, '有效复习只算一次');
  const attempts = [...a.store.attempts.values()].filter((x) => x.cardId === itemA.cardId);
  assert.equal(attempts.length, 1, '同一 attemptId 只留一条作答记录');
  assert.equal(attempts[0].revisions, 2, '作答记录里保留改评级痕迹');
  assert.equal(attempts[0].answeredAt, answeredAt, '重算用的是原作答时刻，不是改评级时刻');

  return `作答时刻 ${answeredAt} 的 hard→good 与 direct good 完全一致，due=${revised.due}，有效复习 1 次`;
});

/* ⑥ 已到期旧卡只看答案：覆盖 +1，到期时间不变，仍能被「待复习」找到 */
scenario('⑥ 已到期旧卡只看答案', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(3);
  warmReviewState(store, ids[0], { dueInDays: -1 });
  const dueAt = store.memory.get(ids[0]).due;
  assert.ok(store.dueFilter(ids).includes(ids[0]), '预热后应已到期');

  const round = store.startRound('due-only', [ids[0]]);
  const session = store.startSession(round, { groupSize: 10, groupKey: 'g1' });
  const item = store.next(session);
  store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade: 'seen' });

  assert.equal(item.cardId, ids[0]);
  assert.equal(round.covered.size, 1, '看答案也算本轮覆盖');
  assert.equal(store.memory.get(ids[0]).due, dueAt, 'seen 不得推进到期日');
  assert.ok(store.dueFilter(ids).includes(ids[0]), '再按「待复习」筛选仍能找到它');
  assert.equal([...store.attempts.values()].filter((a) => a.grade !== 'seen').length, 0, 'seen 不产生有效复习');

  return `到期日 ${dueAt} 未变；覆盖 1 / 有效复习 0；仍出现在待复习`;
});

/* ⑦ 随机顺序稳定、退出重进接着刷、加载失败不误报完成 */
scenario('⑦ 随机 / 退出 / 加载失败', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(30);
  const round = store.startRound('random-scope', ids, { random: true, seed: 42 });
  const order1 = round.order.slice();
  assert.deepEqual(store.startRound('random-scope', ids, { random: true, seed: 42 }).order, order1, '刷新后顺序必须一致');

  const g1 = runGroup(store, round, { groupSize: 10, groupKey: 'g1', answer: () => 'seen' });
  const g2 = runGroup(store, round, { groupSize: 10, groupKey: 'g2', answer: () => 'seen' });
  const g1Ids = g1.log.map((x) => x.cardId);
  const g2Ids = g2.log.map((x) => x.cardId);
  assert.equal(new Set([...g1Ids, ...g2Ids]).size, 20, '两组之间不得重复');
  assert.ok(g2Ids.every((id) => !g1Ids.includes(id)), '已覆盖卡只能通过显式重试再次出现');
  assert.ok([...g1Ids, ...g2Ids].every((id, i, arr) => i === 0 || order1.indexOf(arr[i - 1]) < order1.indexOf(id)), '组内顺序沿本轮稳定顺序');

  // 取卡失败：不消耗组内位置、不判完成，恢复后继续
  const session3 = store.startSession(round, { groupSize: 10, groupKey: 'g3' });
  const backup = round.order;
  let threw = false;
  try {
    round.order = null; // 模拟接口/加载失败
    store.next(session3);
  } catch {
    threw = true;
  } finally {
    round.order = backup;
  }
  assert.ok(threw, '失败应当抛错');
  assert.equal(session3.shown, 0, '失败不得消耗组内位置');
  assert.equal(session3.finished, false, '失败不得判定本组完成');
  assert.ok(store.next(session3), '恢复后应能继续取卡');
  assert.equal(store.isRoundComplete(round), false, '还剩 10 张，整轮不得报完成');

  return `随机顺序固定；两组 20 张无重复且沿稳定顺序；失败后位置保留、恢复续刷`;
});

/* ⑧ 最后一张点「不会」：整轮照样完成，重学时间仍有效 */
scenario('⑧ 最后一张点「不会」', () => {
  const clock = new Clock();
  const store = new Store(clock);
  const ids = store.addCards(3);
  const round = store.startRound('all', ids);
  const session = store.startSession(round, { groupSize: 10, groupKey: 'g1' });

  for (let i = 0; i < 2; i += 1) {
    const item = store.next(session);
    store.submit({ session, cardId: item.cardId, attemptId: item.attemptId, grade: 'good' });
  }
  const last = store.next(session);
  store.submit({ session, cardId: last.cardId, attemptId: last.attemptId, grade: 'again' });

  assert.ok(store.isRoundComplete(round), '最后一张答完即完成整轮');
  assert.equal(store.next(session), null, '完成后本组直接结束，不必在完成页等重学时间');
  const memory = store.memory.get(last.cardId);
  assert.ok(Date.parse(memory.due) > clock.now().getTime(), '重学时间仍在将来');
  clock.advance(Date.parse(memory.due) - clock.now().getTime() + 1000);
  assert.ok(store.dueFilter(ids).includes(last.cardId), '到点后该卡照旧到期');

  return `整轮完成；难卡重学时间 ${memory.due} 仍然有效`;
});

/* ------------------------------------------------------------------ *
 * 5. 压力测试：经常不能直接点「下一张」，大部分卡都得停下来评级
 *    关心的不是算法对不对，而是覆盖会不会被重试拖死、难卡会不会霸占名额
 * ------------------------------------------------------------------ */
function stressRun({ label, cards = 4000, stepMs = 30_000, groupSize = 10, maxRoundRetries = Infinity, hardCards = 0, grade }) {
  const clock = new Clock();
  const store = new Store(clock, { maxRoundRetries });
  const ids = store.addCards(cards, { demeritOf: (i) => (i < hardCards ? 5 : 0) });
  const round = store.startRound(`stress-${label}`, ids);
  const perCard = new Map();
  let shows = 0;
  let retries = 0;
  let groups = 0;
  while (!store.isRoundComplete(round)) {
    groups += 1;
    assert.ok(groups < 5000, '整轮必须能结束');
    const { log } = runGroup(store, round, { groupSize, stepMs, groupKey: `g${groups}`, answer: (item) => grade(item.cardId) });
    shows += log.length;
    retries += log.filter((x) => x.kind === 'retry').length;
    for (const x of log) perCard.set(x.cardId, (perCard.get(x.cardId) ?? 0) + 1);
  }
  const top = [...perCard.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    label,
    cards,
    groups,
    shows,
    retries,
    perGroupNew: ((shows - retries) / groups).toFixed(1),
    retryShare: shows ? ((retries / shows) * 100).toFixed(0) : '0',
    topCardShows: top ? top[1] : 0,
    hours: ((shows * stepMs) / 3_600_000).toFixed(1),
    dueAfter: store.dueFilter(ids).length,
  };
}

const stress = [
  stressRun({ label: '全点下一张（不评级）', grade: () => 'seen' }),
  stressRun({ label: '全点掌握', grade: () => 'good' }),
  stressRun({ label: '六成掌握 + 四成不会', grade: (id) => (id % 10 < 4 ? 'again' : 'good') }),
  stressRun({ label: '全部不会（重试无上限）', grade: () => 'again' }),
  stressRun({ label: '全部不会（单卡本轮上限 2）', grade: () => 'again', maxRoundRetries: 2 }),
  stressRun({ label: '30 张死磕 + 3970 张会（无上限）', hardCards: 30, grade: (id) => (id <= 30 ? 'again' : 'good') }),
  stressRun({ label: '30 张死磕 + 3970 张会（上限 2）', hardCards: 30, grade: (id) => (id <= 30 ? 'again' : 'good'), maxRoundRetries: 2 }),
];

/* ------------------------------------------------------------------ *
 * 5. 默认参数速查
 * ------------------------------------------------------------------ */
function scheduleTable() {
  const t = new Date('2026-03-01T08:00:00.000Z');
  const rows = [];
  const fresh = createEmptyCard(t);
  for (const [grade, r] of [['again', Rating.Again], ['hard', Rating.Hard], ['good', Rating.Good]]) {
    const { card } = f.next(fresh, t, r);
    rows.push(['新卡', grade, new Date(card.due).toISOString(), `state=${card.state}`, span(card.due, t)]);
  }
  let card = fresh;
  let cur = t;
  for (let i = 0; i < 2; i += 1) {
    card = f.next(card, cur, Rating.Good).card;
    cur = card.due;
  }
  for (const [grade, r] of [['again', Rating.Again], ['hard', Rating.Hard], ['good', Rating.Good]]) {
    const at = new Date(Date.parse(cur) + 3 * DAY);
    const next = f.next(card, at, r).card;
    rows.push([
      '复习中',
      grade,
      new Date(next.due).toISOString(),
      `state=${next.state} scheduled_days=${next.scheduled_days}`,
      span(next.due, at),
    ]);
  }
  return rows;
}
function span(due, from) {
  const m = Math.round((Date.parse(due) - new Date(from).getTime()) / MIN);
  return m < 180 ? `${m} 分钟` : `${(m / 1440).toFixed(1)} 天`;
}

/* ------------------------------------------------------------------ *
 * 6. 输出
 * ------------------------------------------------------------------ */
console.log('\n== ts-fsrs 6.0.1 默认参数（request_retention=0.9，learning_steps=1m/10m，relearning_steps=10m）==');
console.log('阶段  '.padEnd(8), '评级'.padEnd(8), '下次时间'.padEnd(28), 'FSRS 状态'.padEnd(38), '间隔');
for (const row of scheduleTable()) {
  console.log(row[0].padEnd(8), row[1].padEnd(8), row[2].padEnd(28), row[3].padEnd(38), row[4]);
}

console.log('\n== 压力：经常不能直接点「下一张」，大部分卡要评级（4000 张 / 每组 10 / 每张 30s）==');
console.log(
  '场景'.padEnd(30),
  '组数'.padEnd(6),
  '展示'.padEnd(7),
  '重试'.padEnd(7),
  '重试占比'.padEnd(9),
  '每组新卡'.padEnd(9),
  '单卡最多次数'.padEnd(13),
  '累计耗时'.padEnd(9),
  '轮末到期',
);
for (const s of stress) {
  console.log(
    s.label.padEnd(30),
    String(s.groups).padEnd(6),
    String(s.shows).padEnd(7),
    String(s.retries).padEnd(7),
    `${s.retryShare}%`.padEnd(9),
    String(s.perGroupNew).padEnd(9),
    String(s.topCardShows).padEnd(13),
    `${s.hours}h`.padEnd(9),
    s.dueAfter,
  );
}

console.log('\n== 验收场景 ==');
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? '✔' : '✘'} ${r.name}`);
  console.log(`   ${r.detail}`);
  if (!r.ok) failed += 1;
}
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exit(failed === 0 ? 0 : 1);
