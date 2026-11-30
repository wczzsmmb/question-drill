import { useCallback, useEffect, useRef, useState } from 'react';
import { readCache, writeCache } from './cache';

export type UseAsyncOptions = {
  /** 传入后启用内存缓存：有旧数据就先渲染，再后台静默刷新 */
  key?: string;
};

export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = [], options: UseAsyncOptions = {}) {
  const key = options.key;
  const [data, setData] = useState<T | null>(() => (key ? readCache<T>(key)?.data ?? null : null));
  const [loading, setLoading] = useState(() => !(key && readCache<T>(key)));
  const [error, setError] = useState<Error | null>(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const alive = useRef(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await loaderRef.current();
      if (key) writeCache(key, result);
      if (alive.current) setData(result);
    } catch (err) {
      if (alive.current) setError(err as Error);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [key]);

  /** 静默刷新：不进入 loading、不重挂组件，适合保存后同步数据 */
  const refresh = useCallback(async () => {
    try {
      const result = await loaderRef.current();
      if (key) writeCache(key, result);
      if (alive.current) setData(result);
    } catch (err) {
      if (alive.current) setError(err as Error);
    }
  }, [key]);

  useEffect(() => {
    alive.current = true;
    const hit = key ? readCache<T>(key) : null;
    if (hit) {
      // 先用缓存渲染，再静默刷新：切页不再闪骨架屏
      setData(hit.data);
      setLoading(false);
      void refresh();
    } else {
      void reload();
    }
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, key]);

  return { data, loading, error, reload, refresh, setData };
}

export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
