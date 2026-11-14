import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { AppSettings } from '../types';

export const DEFAULT_SETTINGS: AppSettings = {
  readingFontSize: 18,
  timerMinutes: 40,
  autoPauseOnHidden: true,
  reviewIntervals: { again: 1, hard: 3, good: [1, 3, 7, 15, 30, 60, 90] },
  showDemoNotice: true,
};

interface SettingsContextValue {
  settings: AppSettings;
  ready: boolean;
  setFontSize: (size: number) => void;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  reload: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function applyFontSize(size: number) {
  document.documentElement.style.setProperty('--reading-size', `${size}px`);
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = Number(localStorage.getItem('kaoyan.fontSize'));
    return { ...DEFAULT_SETTINGS, readingFontSize: saved >= 14 && saved <= 24 ? saved : DEFAULT_SETTINGS.readingFontSize };
  });
  const [ready, setReady] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    applyFontSize(settings.readingFontSize);
    localStorage.setItem('kaoyan.fontSize', String(settings.readingFontSize));
  }, [settings.readingFontSize]);

  const reload = useCallback(async () => {
    try {
      const loaded = await api.get<AppSettings>('/settings');
      setSettings(loaded);
      applyFontSize(loaded.readingFontSize);
    } catch {
      /* 离线时继续使用本机字号 */
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void reload();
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

  const setFontSize = useCallback(
    (size: number) => {
      const clamped = Math.min(24, Math.max(14, Math.round(size)));
      setSettings((prev) => ({ ...prev, readingFontSize: clamped }));
      applyFontSize(clamped);
      localStorage.setItem('kaoyan.fontSize', String(clamped));
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        const next = { ...settingsRef.current, readingFontSize: clamped };
        persist(next).catch(() => undefined);
      }, 450);
    },
    [persist],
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
    () => ({ settings, ready, setFontSize, update, reload }),
    [settings, ready, setFontSize, update, reload],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('SettingsProvider missing');
  return ctx;
}
