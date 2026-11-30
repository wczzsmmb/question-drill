/**
 * GET 结果的内存缓存（stale-while-revalidate）。
 *
 * 目的：页面重新挂载时先用上一次的数据渲染，不再闪骨架屏、不再多等一个 RTT，
 * 同时在后台静默刷新一次，保证跨设备改动也能同步过来。
 * 任何写操作（POST/PATCH/PUT/DELETE）成功后整体失效，避免看到脏数据。
 */

type Entry = { data: unknown; at: number };

const store = new Map<string, Entry>();

/** 超过这个年龄的缓存直接丢弃，避免展示几天前的数据 */
const MAX_AGE = 5 * 60_000;

export function readCache<T>(key: string): { data: T; age: number } | null {
  const entry = store.get(key);
  if (!entry) return null;
  const age = Date.now() - entry.at;
  if (age > MAX_AGE) {
    store.delete(key);
    return null;
  }
  return { data: entry.data as T, age };
}

export function writeCache(key: string, data: unknown): void {
  store.set(key, { data, at: Date.now() });
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export function cacheSize(): number {
  return store.size;
}
