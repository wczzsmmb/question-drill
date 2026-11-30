import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { invalidateCache } from '../api/cache';
import { setSoundEnabled } from '../lib/sfx';
import type { AppSettings } from '../types';

export const DEFAULT_SETTINGS: AppSettings = {
  readingFontSize: 18,
  readingLineHeight: 1.72,
  readingLetterSpacing: 0,
  timerMinutes: 40,
  autoPauseOnHidden: true,
  reviewIntervals: { again: 1, hard: 3, good: [1, 3, 7, 15, 30, 60, 90], seen: 1 },
  showDemoNotice: true,
  soundEnabled: true,
  headerMode: 'date',
  headerLabel: '距离考研还有',
  headerTarget: '',
  headerDoneText: '已结束',
  headerText: '',
};

export type ReadingFont = 'sans' | 'song' | 'kai';

export const READING_FONT_STACKS: Record<ReadingFont, string> = {
  sans: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif",
  song: "'Songti SC', 'STSong', 'SimSun', '宋体', 'Noto Serif SC', 'Source Han Serif SC', serif",
  kai: "'Kaiti SC', 'KaiTi', 'STKaiti', '楷体', 'Kaiti TC', 'BiauKai', 'AR PL UKai CN', 'Noto Serif SC', serif",
};

export const READING_FONT_LABELS: Record<ReadingFont, string> = {
  sans: '黑体',
  song: '宋体',
  kai: '楷体',
};

interface SettingsContextValue {
  settings: AppSettings;
  ready: boolean;
  readingFont: ReadingFont;
  readingBold: boolean;
  setFontSize: (size: number) => void;
  setLineHeight: (value: number) => void;
  setLetterSpacing: (value: number) => void;
  setReadingFont: (font: ReadingFont) => void;
  setReadingBold: (bold: boolean) => void;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  reload: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function applyFontSize(size: number) {
  document.documentElement.style.setProperty('--reading-size', `${size}px`);
}

function applyReadingFont(font: ReadingFont) {
  document.documentElement.style.setProperty('--reading-font-family', READING_FONT_STACKS[font] ?? READING_FONT_STACKS.sans);
}

function applyReadingWeight(bold: boolean) {
  document.documentElement.style.setProperty('--reading-weight', bold ? '600' : '400');
  document.documentElement.style.setProperty('--reading-strong', bold ? '700' : '600');
}

function applyLineHeight(value: number) {
  document.documentElement.style.setProperty('--reading-leading', String(value));
  localStorage.setItem('kaoyan.leading', String(value));
}

function applyLetterSpacing(value: number) {
  document.documentElement.style.setProperty('--reading-tracking', `${value}em`);
  localStorage.setItem('kaoyan.tracking', String(value));
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = Number(localStorage.getItem('kaoyan.fontSize'));
    const leading = Number(localStorage.getItem('kaoyan.leading'));
    const tracking = Number(localStorage.getItem('kaoyan.tracking'));
    return {
      ...DEFAULT_SETTINGS,
      readingFontSize: saved >= 14 && saved <= 24 ? saved : DEFAULT_SETTINGS.readingFontSize,
      readingLineHeight: leading >= 1.2 && leading <= 2.6 ? leading : DEFAULT_SETTINGS.readingLineHeight,
      readingLetterSpacing:
        tracking >= 0 && tracking <= 0.2 ? tracking : DEFAULT_SETTINGS.readingLetterSpacing,
    };
  });
  const [readingFont, setReadingFontState] = useState<ReadingFont>(() => {
    const saved = localStorage.getItem('kaoyan.font.v2');
    return saved === 'song' || saved === 'kai' || saved === 'sans' ? saved : 'song';
  });
  const [readingBold, setReadingBoldState] = useState<boolean>(() => {
    const saved = localStorage.getItem('kaoyan.bold.v2');
    return saved === '1';
  });
  const [ready, setReady] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    applyFontSize(settings.readingFontSize);
    localStorage.setItem('kaoyan.fontSize', String(settings.readingFontSize));
  }, [settings.readingFontSize]);

  useEffect(() => {
    applyReadingFont(readingFont);
    localStorage.setItem('kaoyan.font.v2', readingFont);
  }, [readingFont]);

  const setReadingFont = useCallback((font: ReadingFont) => {
    setReadingFontState(font);
    applyReadingFont(font);
  }, []);

  useEffect(() => {
    applyReadingWeight(readingBold);
    localStorage.setItem('kaoyan.bold.v2', readingBold ? '1' : '0');
  }, [readingBold]);

  const setReadingBold = useCallback((bold: boolean) => {
    setReadingBoldState(bold);
    applyReadingWeight(bold);
  }, []);

  useEffect(() => {
    applyLineHeight(settings.readingLineHeight ?? DEFAULT_SETTINGS.readingLineHeight);
  }, [settings.readingLineHeight]);

  useEffect(() => {
    applyLetterSpacing(settings.readingLetterSpacing ?? DEFAULT_SETTINGS.readingLetterSpacing);
  }, [settings.readingLetterSpacing]);

  useEffect(() => {
    setSoundEnabled(settings.soundEnabled !== false);
  }, [settings.soundEnabled]);

  const reload = useCallback(async () => {
    try {
      const loaded = await api.get<AppSettings>('/settings');
      setSettings(loaded);
      applyFontSize(loaded.readingFontSize);
      applyLineHeight(loaded.readingLineHeight ?? DEFAULT_SETTINGS.readingLineHeight);
      applyLetterSpacing(loaded.readingLetterSpacing ?? DEFAULT_SETTINGS.readingLetterSpacing);
    } catch {
      /* 离线时继续使用本机字号 */
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 换账号后设置也得跟着换（每个人的字号、梯子都是自己的）
  useEffect(() => {
    const onAuthChanged = () => {
      invalidateCache();
      void reload();
    };
    window.addEventListener('kaoyan:auth-changed', onAuthChanged);
    return () => window.removeEventListener('kaoyan:auth-changed', onAuthChanged);
  }, [reload]);

  const persist = useCallback(async (next: AppSettings) => {
    try {
      const saved = await api.put<AppSettings>('/settings', next);
      setSettings(saved);
    } catch {
      setSettings(settingsRef.current);
      throw new Error('设置保存失败，请检查网络');
    }
  }, []);

  const persistSoon = useCallback(
    (patch: Partial<AppSettings>) => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        persist({ ...settingsRef.current, ...patch }).catch(() => undefined);
      }, 450);
    },
    [persist],
  );

  const setFontSize = useCallback(
    (size: number) => {
      const clamped = Math.min(24, Math.max(14, Math.round(size)));
      setSettings((prev) => ({ ...prev, readingFontSize: clamped }));
      applyFontSize(clamped);
      localStorage.setItem('kaoyan.fontSize', String(clamped));
      persistSoon({ readingFontSize: clamped });
    },
    [persistSoon],
  );

  const setLineHeight = useCallback(
    (value: number) => {
      const clamped = Math.min(2.6, Math.max(1.2, Math.round(value * 100) / 100));
      setSettings((prev) => ({ ...prev, readingLineHeight: clamped }));
      applyLineHeight(clamped);
      persistSoon({ readingLineHeight: clamped });
    },
    [persistSoon],
  );

  const setLetterSpacing = useCallback(
    (value: number) => {
      const clamped = Math.min(0.2, Math.max(0, Math.round(value * 1000) / 1000));
      setSettings((prev) => ({ ...prev, readingLetterSpacing: clamped }));
      applyLetterSpacing(clamped);
      persistSoon({ readingLetterSpacing: clamped });
    },
    [persistSoon],
  );

  const update = useCallback(
    async (patch: Partial<AppSettings>) => {
      const previous = settingsRef.current;
      const next: AppSettings = {
        ...previous,
        ...patch,
        reviewIntervals: { ...previous.reviewIntervals, ...(patch.reviewIntervals ?? {}) },
      };
      setSettings(next);
      applyFontSize(next.readingFontSize);
      try {
        const saved = await api.put<AppSettings>('/settings', next);
        setSettings(saved);
        applyFontSize(saved.readingFontSize);
      } catch (error) {
        setSettings(previous);
        throw error;
      }
    },
    [],
  );

  const value = useMemo(
    () => ({
      settings,
      ready,
      readingFont,
      readingBold,
      setFontSize,
      setLineHeight,
      setLetterSpacing,
      setReadingFont,
      setReadingBold,
      update,
      reload,
    }),
    [
      settings,
      readingFont,
      readingBold,
      ready,
      setFontSize,
      setLineHeight,
      setLetterSpacing,
      setReadingFont,
      setReadingBold,
      update,
      reload,
    ],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('SettingsProvider missing');
  return ctx;
}
