import { useEffect, useState } from 'react';

/** 从 localStorage 读一份配置（对象会与默认值合并，新增字段自动补上） */
export function readPersisted<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      fallback &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback)
    ) {
      return { ...(fallback as object), ...(parsed as object) } as T;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writePersisted<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 无痕模式/配额满：静默忽略，不影响使用 */
  }
}

/**
 * 会落盘的 useState：筛选、页码、选项这类配置刷新后原样还原。
 * 对象型默认值会做浅合并，以后加字段不会让老数据失效。
 */
export function usePersisted<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => readPersisted(key, fallback));
  useEffect(() => {
    writePersisted(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}
