import { useSettings } from '../context/SettingsContext';
import { cn } from '../lib/cn';

export const LINE_HEIGHT_PRESETS = [
  { label: '紧凑', value: 1.55 },
  { label: '标准', value: 1.72 },
  { label: '宽松', value: 1.9 },
  { label: '很宽', value: 2.1 },
];

export const LETTER_SPACING_PRESETS = [
  { label: '标准', value: 0 },
  { label: '稍宽', value: 0.03 },
  { label: '宽', value: 0.06 },
];

function presetClass(active: boolean, compact: boolean) {
  return cn(
    'h-8 rounded-lg border px-2 text-label transition-colors',
    compact ? 'min-w-[38px]' : 'min-w-[46px]',
    active
      ? 'border-foreground bg-foreground font-semibold text-background'
      : 'border-border text-muted-foreground hover:text-foreground',
  );
}

/** 行距设置：写在设置页和练习配置里共用 */
export function LineHeightControl({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { settings, setLineHeight } = useSettings();
  return (
    <div className={cn('flex gap-1.5', className)} role="group" aria-label="行距">
      {LINE_HEIGHT_PRESETS.map((preset) => {
        const active = Math.abs((settings.readingLineHeight ?? 1.72) - preset.value) < 0.001;
        return (
          <button
            key={preset.value}
            type="button"
            aria-pressed={active}
            onClick={() => setLineHeight(preset.value)}
            className={cn(presetClass(active, compact), 'tabular-nums')}
          >
            {preset.label}
          </button>
        );
      })}
    </div>
  );
}

/** 字间距设置 */
export function LetterSpacingControl({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { settings, setLetterSpacing } = useSettings();
  return (
    <div className={cn('flex gap-1.5', className)} role="group" aria-label="字间距">
      {LETTER_SPACING_PRESETS.map((preset) => {
        const active = Math.abs((settings.readingLetterSpacing ?? 0) - preset.value) < 0.0001;
        return (
          <button
            key={preset.value}
            type="button"
            aria-pressed={active}
            onClick={() => setLetterSpacing(preset.value)}
            className={presetClass(active, compact)}
          >
            {preset.label}
          </button>
        );
      })}
    </div>
  );
}
