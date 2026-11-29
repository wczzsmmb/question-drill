/**
 * 快捷键：动作 → 按键 的映射，存在 localStorage（kaoyan.shortcuts）。
 *
 * 按键统一用 KeyboardEvent.key 的规范写法：单字符小写（a、1）、空格是 ' '、
 * 方向键 'ArrowLeft' / 'ArrowRight'、'Enter' / 'Tab' / 'Escape' 等。
 * 空串表示「不绑定」。
 */

export type ShortcutAction =
  | 'flip'
  | 'optionA'
  | 'optionB'
  | 'optionC'
  | 'optionD'
  | 'confirm'
  | 'prev'
  | 'next'
  | 'sheet'
  | 'rateAgain'
  | 'rateHard'
  | 'rateGood';

export type ShortcutMap = Record<ShortcutAction, string>;

export const SHORTCUTS_KEY = 'kaoyan.shortcuts';

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  flip: 'f',
  optionA: 'a',
  optionB: 'b',
  optionC: 'c',
  optionD: 'd',
  confirm: ' ',
  prev: 'ArrowLeft',
  next: 'ArrowRight',
  sheet: 'g',
  rateAgain: '1',
  rateHard: '2',
  rateGood: '3',
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  flip: '翻转答案',
  optionA: '选 A',
  optionB: '选 B',
  optionC: '选 C',
  optionD: '选 D',
  confirm: '提交 / 下一题',
  prev: '上一题',
  next: '下一题',
  sheet: '打开答题卡',
  rateAgain: '知识点卡：不会',
  rateHard: '知识点卡：模糊',
  rateGood: '知识点卡：掌握',
};

/** 设置页分组顺序，也是按键匹配的优先级（越靠前越优先） */
export const SHORTCUT_GROUPS: { title: string; actions: ShortcutAction[] }[] = [
  { title: '题目', actions: ['optionA', 'optionB', 'optionC', 'optionD', 'confirm', 'prev', 'next', 'sheet'] },
  { title: '知识点卡', actions: ['flip', 'rateAgain', 'rateHard', 'rateGood'] },
];

export const ALL_SHORTCUT_ACTIONS: ShortcutAction[] = SHORTCUT_GROUPS.flatMap((group) => group.actions);

/** 特殊键的中文标签 */
const KEY_LABELS: Record<string, string> = {
  ' ': '空格',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Enter: '回车',
  Escape: 'Esc',
  Tab: 'Tab',
  Backspace: '退格',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Home: 'Home',
  End: 'End',
};

export function keyLabel(key: string): string {
  if (!key) return '未绑定';
  return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** 只保留「能当快捷键」的键：单字符 / 方向键 / 功能键名 */
export function normalizeKey(key: string): string {
  if (!key) return '';
  if (key === ' ' || key === 'Spacebar') return ' ';
  if (key.length === 1) return key.toLowerCase();
  return key;
}

export function normalizeShortcutMap(raw: unknown): ShortcutMap {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const map = { ...DEFAULT_SHORTCUTS };
  for (const action of ALL_SHORTCUT_ACTIONS) {
    const value = source[action];
    if (typeof value === 'string') map[action] = normalizeKey(value);
  }
  return map;
}

/** 事件 → 动作；没有命中返回 null */
export function matchShortcut(map: ShortcutMap, key: string): ShortcutAction | null {
  const normalized = normalizeKey(key);
  if (!normalized) return null;
  for (const action of ALL_SHORTCUT_ACTIONS) {
    if (map[action] && map[action] === normalized) return action;
  }
  return null;
}

/**
 * 从设置页粘贴过来的文本里读一份映射：既吃 JSON，
 * 也吃 `export default { flip: 'f', ... }` / `const keys = {...}` 这种 JS 片段。
 */
export function parseShortcutMap(text: string): ShortcutMap | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const jsonCandidate = trimmed.slice(trimmed.indexOf('{'), trimmed.lastIndexOf('}') + 1);
  if (!jsonCandidate) return null;
  const attempts = [
    jsonCandidate,
    // 单引号 → 双引号、裸键名加引号，容忍 JS 对象字面量
    jsonCandidate
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
      .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"'),
  ];
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt) as unknown;
      if (parsed && typeof parsed === 'object') return normalizeShortcutMap(parsed);
    } catch {
      /* 试下一种写法 */
    }
  }
  return null;
}

export function serializeShortcutMap(map: ShortcutMap): string {
  return JSON.stringify(map, null, 2);
}

/** 一个键被别的动作占用了就返回那个动作 */
export function shortcutOwner(map: ShortcutMap, action: ShortcutAction, key: string): ShortcutAction | null {
  const normalized = normalizeKey(key);
  for (const other of ALL_SHORTCUT_ACTIONS) {
    if (other !== action && map[other] === normalized) return other;
  }
  return null;
}
