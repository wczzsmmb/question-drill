import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 当前请求是谁 —— 所有用户数据的读写都要靠它确定 user_id。
 *
 * 为什么不把 userId 一路当参数传：service 里上百条 SQL 都要用，签名会脏成一片。
 * 这里用 AsyncLocalStorage 在请求入口 `enterWith` 一次，service 里直接 `uid()`。
 *
 * 取不到就抛错（fail closed）：宁可整条请求 500，也绝不因为「忘了带 userId」
 * 而把别人的数据读出来。
 */
interface Scope {
  userId: number;
}

const storage = new AsyncLocalStorage<Scope>();

/** 在请求入口绑定当前用户 */
export function bindUser(userId: number): void {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error(`用户 id 不合法：${userId}`);
  storage.enterWith({ userId });
}

/** 当前用户 id；没有上下文直接抛 */
export function uid(): number {
  const scope = storage.getStore();
  if (!scope) throw new Error('缺少用户上下文：用户数据访问必须经过鉴权中间件');
  return scope.userId;
}

/**
 * 当前用户 id，用于直接插进 SQL 的 `WHERE user_id = ${uid()}`。
 *
 * 它是库里的整数、不是请求参数，所以没有注入面；换成占位符只会让每条 SQL 的
 * 参数顺序更容易写错。
 */
export function uidNum(): number {
  return uid();
}

/** 测试/脚本里用：临时以某个用户身份跑一段逻辑 */
export function asUser<T>(userId: number, fn: () => T): T {
  return storage.run({ userId }, fn);
}
