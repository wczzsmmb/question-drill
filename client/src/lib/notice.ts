import { useSyncExternalStore } from 'react';

/**
 * 公告内容是否存在。
 * `NoticeHost` 拉取 `/notice.md` 后写入，顶栏的公告入口据此决定是否显示，
 * 避免 notice.md 为空时留一个点了没反应的按钮。
 */
let hasNotice = false;
const listeners = new Set<() => void>();

export function setHasNotice(next: boolean): void {
  if (hasNotice === next) return;
  hasNotice = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): boolean {
  return hasNotice;
}

export function useHasNotice(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
