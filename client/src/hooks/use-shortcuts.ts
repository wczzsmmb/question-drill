import { useEffect, useRef, useState } from 'react';
import { readPersisted, writePersisted } from './use-persisted';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUTS_KEY,
  matchShortcut,
  normalizeShortcutMap,
  type ShortcutAction,
  type ShortcutMap,
} from '../lib/shortcuts';

/** 设置页改完快捷键后广播，正在练习的页面立刻换新键位 */
const SHORTCUTS_EVENT = 'kaoyan:shortcuts';

export function readShortcuts(): ShortcutMap {
  return normalizeShortcutMap(readPersisted<Partial<ShortcutMap>>(SHORTCUTS_KEY, {}));
}

export function writeShortcuts(map: ShortcutMap): void {
  writePersisted(SHORTCUTS_KEY, map);
  window.dispatchEvent(new CustomEvent(SHORTCUTS_EVENT));
}

/** 读当前键位，设置页改完会即时同步 */
export function useShortcutMap(): ShortcutMap {
  const [map, setMap] = useState<ShortcutMap>(() => readShortcuts());
  useEffect(() => {
    const sync = () => setMap(readShortcuts());
    window.addEventListener(SHORTCUTS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SHORTCUTS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return map;
}

/** 输入框/可编辑区域里打字时不抢快捷键 */
function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return element.isContentEditable;
}

/**
 * 绑定快捷键：只在 enabled 时生效，handler 可以随时变（内部用 ref，不会重复解绑）。
 * 带 Ctrl/⌘/Alt 的组合键一律放行给浏览器，避免和系统快捷键打架。
 */
export function useShortcuts(handlers: Partial<Record<ShortcutAction, () => void>>, enabled = true): ShortcutMap {
  const map = useShortcutMap();
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const mapRef = useRef(map);
  mapRef.current = map;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      const action = matchShortcut(mapRef.current, event.key);
      if (!action) return;
      const handler = handlersRef.current[action];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);

  return map;
}

export { DEFAULT_SHORTCUTS };
