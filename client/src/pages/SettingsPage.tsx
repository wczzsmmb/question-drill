import { useEffect, useState, type ReactNode } from 'react';
import { HardDriveDownload } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/form-controls';
import { DatePicker } from '../components/ui/date-picker';
import { LetterSpacingControl, LineHeightControl } from '../components/ReadingSpacing';
import { ConfirmDialog, Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { Textarea } from '../components/ui/textarea';
import { ErrorState } from '../components/ui/states';
import { READING_FONT_LABELS, useSettings, type ReadingFont } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { BackupManifest } from '../types';
import { fmtDateTime } from '../lib/format';
import {
  headerTargetKind,
  resolveHeaderDisplay,
  suggestExamDate,
  type HeaderMode,
  type HeaderTargetKind,
} from '../lib/headerDisplay';
import { useNow } from '../hooks/use-now';
import { readShortcuts, writeShortcuts } from '../hooks/use-shortcuts';
import {
  ALL_SHORTCUT_ACTIONS,
  DEFAULT_SHORTCUTS,
  SHORTCUT_LABELS,
  keyLabel,
  normalizeKey,
  parseShortcutMap,
  serializeShortcutMap,
  shortcutOwner,
  type ShortcutAction,
  type ShortcutMap,
} from '../lib/shortcuts';
import { cn } from '../lib/cn';
import { playConfirm, setSoundEnabled } from '../lib/sfx';

const FONT_PRESETS = [
  { label: '小', size: 16 },
  { label: '标准', size: 18 },
  { label: '大', size: 20 },
  { label: '特大', size: 22 },
];

const TIMER_PRESETS = [20, 25, 30, 40];

export function SettingsContent({ compact = false }: { compact?: boolean }) {
  const { settings, update, setFontSize, readingFont, readingBold, setReadingFont, setReadingBold } = useSettings();
  const { show } = useToast();
  const [shortcutMap, setShortcutMap] = useState<ShortcutMap>(() => readShortcuts());
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [shortcutEditor, setShortcutEditor] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupManifest[]>([]);
  const [backupLoading, setBackupLoading] = useState(true);
  const [backupError, setBackupError] = useState<Error | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupManifest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupManifest | null>(null);
  const [note, setNote] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [headerMode, setHeaderMode] = useState<HeaderMode>(settings.headerMode);
  const [headerText, setHeaderText] = useState(settings.headerText);
  const [headerLabel, setHeaderLabel] = useState(settings.headerLabel);
  const [headerDoneText, setHeaderDoneText] = useState(settings.headerDoneText);
  const [targetKind, setTargetKind] = useState<HeaderTargetKind>(() => headerTargetKind(settings.headerTarget));
  const [targetDate, setTargetDate] = useState(() =>
    /^\d{4}-\d{2}-\d{2}/.test(settings.headerTarget) ? settings.headerTarget.slice(0, 10) : '',
  );
  const [targetTime, setTargetTime] = useState(() => {
    const matched = /(\d{2}:\d{2})$/.exec(settings.headerTarget);
    return matched ? matched[1] : '';
  });
  const [savingHeader, setSavingHeader] = useState(false);
  const previewNow = useNow();

  useEffect(() => {
    setHeaderMode(settings.headerMode);
    setHeaderText(settings.headerText);
    setHeaderLabel(settings.headerLabel);
    setHeaderDoneText(settings.headerDoneText);
    setTargetKind(headerTargetKind(settings.headerTarget));
    setTargetDate(/^\d{4}-\d{2}-\d{2}/.test(settings.headerTarget) ? settings.headerTarget.slice(0, 10) : '');
    const matched = /(\d{2}:\d{2})$/.exec(settings.headerTarget);
    setTargetTime(matched ? matched[1] : '');
  }, [
    settings.headerMode,
    settings.headerText,
    settings.headerLabel,
    settings.headerTarget,
    settings.headerDoneText,
  ]);

  const health = useAsync<{ ok: boolean; database: string; tables: { n: number }; integrity: string[] }>(() => api.get('/health'), [], { key: '/health' });

  async function loadBackups() {
    setBackupLoading(true);
    setBackupError(null);
    try {
      setBackups(await api.get<BackupManifest[]>('/backups'));
    } catch (err) {
      setBackupError(err as Error);
    } finally {
      setBackupLoading(false);
    }
  }

  useEffect(() => {
    void loadBackups();
  }, []);

  async function saveTimer(minutes: number) {
    try {
      await update({ timerMinutes: minutes });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function saveHeader() {
    const target = (targetKind === 'time' ? targetTime : `${targetDate}${targetTime ? `T${targetTime}` : ''}`).trim();
    if (headerMode === 'countdown') {
      if (targetKind === 'date' && !targetDate) {
        show('请先选择目标日期', 'error');
        return;
      }
      if (targetKind === 'time' && !targetTime) {
        show('请先设置每日时刻', 'error');
        return;
      }
    }
    if (headerMode === 'custom' && !headerText.trim()) {
      show('请先填写自定义内容', 'error');
      return;
    }
    setSavingHeader(true);
    try {
      await update({
        headerMode,
        headerText: headerText.trim(),
        headerLabel: headerLabel.trim(),
        headerDoneText: headerDoneText.trim() || '已结束',
        headerTarget: target,
      });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSavingHeader(false);
    }
  }

  const draftTarget = targetKind === 'time' ? targetTime : `${targetDate}${targetTime ? `T${targetTime}` : ''}`;
  const headerPreview = resolveHeaderDisplay(
    { headerMode, headerText, headerLabel, headerTarget: draftTarget, headerDoneText },
    previewNow,
  );

  async function createBackup() {
    setBackupBusy(true);
    try {
      await api.post('/backups', { note });
      setNote('');
      setCreateOpen(false);
      await loadBackups();
      show('备份已创建', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBackupBusy(false);
    }
  }

  async function restore() {
    if (!restoreTarget) return;
    setBackupBusy(true);
    try {
      const result = await api.post<{ restored: string; preRestoreBackup: string }>(
        `/backups/${restoreTarget.name}/restore`,
        { confirm: true },
      );
      show(`已恢复，恢复前备份 ${result.preRestoreBackup}`, 'success');
      setRestoreTarget(null);
      window.setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBackupBusy(false);
    }
  }

  async function removeBackup() {
    if (!deleteTarget) return;
    setBackupBusy(true);
    try {
      await api.del(`/backups/${deleteTarget.name}`);
      setDeleteTarget(null);
      await loadBackups();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBackupBusy(false);
    }
  }

  // 录制快捷键：点「改」后按下一个键就绑定；Esc 取消；被别的动作占用就把它清空
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = normalizeKey(event.key);
      if (!key) return;
      const owner = shortcutOwner(shortcutMap, recording, key);
      const next: ShortcutMap = { ...shortcutMap, [recording]: key };
      if (owner) {
        next[owner] = '';
        show(`「${keyLabel(key)}」原来属于「${SHORTCUT_LABELS[owner]}」，已解绑`, 'error');
      }
      setShortcutMap(next);
      writeShortcuts(next);
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, shortcutMap, show]);

  function applyShortcutMap(next: ShortcutMap) {
    setShortcutMap(next);
    writeShortcuts(next);
  }

  const optionButton = (active: boolean) =>
    cn(
      'h-8 min-w-[44px] rounded-lg border px-2.5 text-label transition-colors',
      active
        ? 'border-foreground bg-foreground font-medium text-background'
        : 'border-border text-muted-foreground hover:text-foreground',
    );

  return (
    <>
      <div className={cn('space-y-4', compact ? 'pb-3' : 'pb-6')}>
        <Group title="阅读">
          <Row label="字体大小">
            <div className="flex gap-1.5" role="group" aria-label="字体大小">
              {FONT_PRESETS.map((preset) => (
                <button
                  key={preset.size}
                  type="button"
                  aria-pressed={settings.readingFontSize === preset.size}
                  onClick={() => setFontSize(preset.size)}
                  className={optionButton(settings.readingFontSize === preset.size)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </Row>
          <Row label="字体">
            <div className="flex gap-1.5" role="group" aria-label="字体">
              {(['song', 'sans', 'kai'] as ReadingFont[]).map((font) => (
                <button
                  key={font}
                  type="button"
                  aria-pressed={readingFont === font}
                  onClick={() => setReadingFont(font)}
                  className={optionButton(readingFont === font)}
                >
                  {READING_FONT_LABELS[font]}
                </button>
              ))}
            </div>
          </Row>
          <Row label="字重">
            <div className="flex gap-1.5" role="group" aria-label="字重">
              {[
                { label: '常规', value: false },
                { label: '加粗', value: true },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  aria-pressed={readingBold === item.value}
                  onClick={() => setReadingBold(item.value)}
                  className={optionButton(readingBold === item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Row>
          <Row label="行距">
            <LineHeightControl />
          </Row>
          <Row label="字间距">
            <LetterSpacingControl />
          </Row>
          <div className="py-3">
            <p className="reading rounded-xl bg-muted/50 px-3.5 py-3 text-foreground/90">
              物质的唯一特性是客观实在性。意识是客观世界的主观映象，是客观内容和主观形式的统一。
            </p>
          </div>
          <Row label="页面隐藏时暂停" hint="切后台自动暂停计时">
            <Switch
              checked={settings.autoPauseOnHidden}
              onCheckedChange={(checked) => void update({ autoPauseOnHidden: checked }).catch((err) => show((err as Error).message, 'error'))}
              aria-label="页面隐藏时暂停"
            />
          </Row>
          <Row label="音效" hint="答题、自评与交卷提示音">
            <Switch
              checked={settings.soundEnabled !== false}
              onCheckedChange={(checked) => {
                setSoundEnabled(checked);
                if (checked) playConfirm();
                void update({ soundEnabled: checked }).catch((err) => show((err as Error).message, 'error'));
              }}
              aria-label="音效"
            />
          </Row>
        </Group>

        <Group title="顶部标题">
          <Row label="显示内容">
            <div className="flex gap-1.5" role="group" aria-label="顶部标题显示内容">
              {([
                { label: '日期', value: 'date' as HeaderMode },
                { label: '倒计时', value: 'countdown' as HeaderMode },
                { label: '自定义', value: 'custom' as HeaderMode },
              ]).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={headerMode === item.value}
                  onClick={() => {
                    setHeaderMode(item.value);
                    if (item.value !== 'countdown') return;
                    if (targetKind === 'date' && !targetDate) setTargetDate(suggestExamDate());
                    if (targetKind === 'time' && !targetTime) setTargetTime('20:00');
                  }}
                  className={optionButton(headerMode === item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Row>

          {headerMode === 'countdown' ? (
            <>
              <div className="py-3">
                <label htmlFor="setting-header-label" className="text-label font-medium text-foreground">
                  前缀显示为
                </label>
                <Input
                  id="setting-header-label"
                  value={headerLabel}
                  maxLength={24}
                  placeholder="距离考研还有"
                  onChange={(event) => setHeaderLabel(event.target.value)}
                  className="mt-2 h-9 rounded-lg border-border"
                />
              </div>

              <div className="py-3">
                <div className="text-label font-medium text-foreground">目标类型</div>
                <div className="mt-2 flex gap-1.5" role="group" aria-label="倒计时目标类型">
                  {([
                    { label: '指定日期', value: 'date' as HeaderTargetKind },
                    { label: '每日时刻', value: 'time' as HeaderTargetKind },
                  ]).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={targetKind === item.value}
                      onClick={() => {
                        setTargetKind(item.value);
                        if (item.value === 'date' && !targetDate) setTargetDate(suggestExamDate());
                        if (item.value === 'time' && !targetTime) setTargetTime('20:00');
                      }}
                      className={optionButton(targetKind === item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {targetKind === 'date' ? (
                <div className="py-3">
                  <div className="text-label font-medium text-foreground">目标日期</div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <DatePicker value={targetDate} onChange={setTargetDate} aria-label="目标日期" />
                    <span className="text-meta text-muted-foreground">时刻</span>
                    <Input
                      type="time"
                      value={targetTime}
                      onChange={(event) => setTargetTime(event.target.value)}
                      aria-label="目标时刻"
                      className="h-9 w-[124px] rounded-lg border-border tabular-nums"
                    />
                  </div>
                </div>
              ) : (
                <div className="py-3">
                  <label htmlFor="setting-header-time" className="text-label font-medium text-foreground">
                    每日时刻
                  </label>
                  <Input
                    id="setting-header-time"
                    type="time"
                    value={targetTime}
                    onChange={(event) => setTargetTime(event.target.value)}
                    className="mt-2 h-9 w-[124px] rounded-lg border-border tabular-nums"
                  />
                </div>
              )}

              <div className="py-3">
                <label htmlFor="setting-header-done" className="text-label font-medium text-foreground">
                  到期显示
                </label>
                <Input
                  id="setting-header-done"
                  value={headerDoneText}
                  maxLength={12}
                  placeholder="已结束"
                  onChange={(event) => setHeaderDoneText(event.target.value)}
                  className="mt-2 h-9 rounded-lg border-border"
                />
              </div>
            </>
          ) : null}

          {headerMode === 'custom' ? (
            <div className="py-3">
              <label htmlFor="setting-header-text" className="text-label font-medium text-foreground">
                自定义内容
              </label>
              <Input
                id="setting-header-text"
                value={headerText}
                maxLength={40}
                placeholder="随手写一句，比如：肖四大题背第 3 遍"
                onChange={(event) => setHeaderText(event.target.value)}
                className="mt-2 h-9 rounded-lg border-border"
              />
            </div>
          ) : null}

          <div className="py-3">
            <p className="text-meta text-muted-foreground">预览</p>
            <p className="mt-1 truncate text-title font-medium tabular-nums tracking-tight text-foreground">
              {headerPreview.text}
            </p>
          </div>
          <div className="flex justify-end py-3">
            <Button size="sm" className="px-3.5 font-semibold" onClick={() => void saveHeader()} loading={savingHeader}>
              保存
            </Button>
          </div>
        </Group>

        <Group
          title="快捷键"
          action={
            <div className="flex gap-1.5">
              <Button size="sm" variant="secondary" className="h-7 px-2.5" onClick={() => applyShortcutMap({ ...DEFAULT_SHORTCUTS })}>
                恢复默认
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5"
                onClick={() => setShortcutEditor(serializeShortcutMap(shortcutMap))}
              >
                导入 / 导出
              </Button>
            </div>
          }
        >
          {ALL_SHORTCUT_ACTIONS.map((action) => (
            <Row key={action} label={SHORTCUT_LABELS[action]}>
              <button
                type="button"
                onClick={() => setRecording(action)}
                aria-label={`修改快捷键：${SHORTCUT_LABELS[action]}`}
                className={cn(
                  'h-8 min-w-[64px] rounded-lg border px-2.5 text-label tabular-nums transition-colors',
                  recording === action
                    ? 'border-foreground bg-foreground font-semibold text-background'
                    : shortcutMap[action]
                      ? 'border-border text-foreground hover:bg-muted/60'
                      : 'border-dashed border-border text-muted-foreground',
                )}
              >
                {recording === action ? '按键…' : keyLabel(shortcutMap[action])}
              </button>
            </Row>
          ))}
        </Group>

        <Group title="计时">
          <Row label="整套提醒（分钟）">
            <div className="flex items-center gap-1.5" role="group" aria-label="整套提醒分钟">
              {TIMER_PRESETS.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={settings.timerMinutes === minutes}
                  onClick={() => void saveTimer(minutes)}
                  className={cn(optionButton(settings.timerMinutes === minutes), 'tabular-nums')}
                >
                  {minutes}
                </button>
              ))}
            </div>
          </Row>
        </Group>

        <AccountGroup />

        <Group
          title="数据与备份"
          action={
            <Button size="sm" variant="secondary" className="h-7 px-2.5" onClick={() => setCreateOpen(true)}>
              <HardDriveDownload className="size-3.5" strokeWidth={1.8} /> 创建备份
            </Button>
          }
        >
          {backupLoading ? <div className="py-3 text-label text-muted-foreground">读取备份…</div> : null}
          {backupError ? <ErrorState error={backupError} onRetry={loadBackups} /> : null}
          {!backupLoading && !backupError && backups.length === 0 ? (
            <div className="py-3 text-label text-muted-foreground">暂无备份</div>
          ) : null}
          {backups.map((backup) => (
            <div key={backup.name} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-body tabular-nums text-foreground">{fmtDateTime(backup.createdAt)}</span>
                  <span className="shrink-0 text-meta text-muted-foreground">v{backup.schemaVersion}</span>
                </div>
                <div className="mt-0.5 truncate text-meta tabular-nums text-muted-foreground">
                  {backup.counts.questions ?? 0} 题 ｜ {backup.counts.practice_sessions ?? 0} 次练习 ｜ {backup.counts.cards ?? 0} 卡片 ｜ {backup.attachments.length} 附件
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-meta">
                <button
                  type="button"
                  onClick={() => setRestoreTarget(backup)}
                  className="font-medium text-foreground transition-opacity hover:opacity-70"
                >
                  恢复
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(backup)}
                  className="text-muted-foreground transition-colors hover:text-destructive"
                >
                  删除
                </button>
              </div>
            </div>
          ))}

          <details className="group py-3">
            <summary className="cursor-pointer list-none text-label text-muted-foreground transition-colors hover:text-foreground">
              存储与完整性
            </summary>
            <div className="mt-1.5 space-y-1 text-meta text-muted-foreground">
              <p className="break-all font-mono text-[11px] leading-5">{health.data?.database ?? '读取中…'}</p>
              <p>
                完整性 {health.data?.integrity?.includes('ok') ? '正常' : health.data?.integrity?.join('; ') ?? '检查中'}
                <span className="mx-1.5 text-border">|</span>
                <button type="button" onClick={() => void loadBackups()} className="text-foreground hover:underline">
                  刷新备份列表
                </button>
              </p>
            </div>
          </details>
        </Group>
      </div>

      <Modal
        open={shortcutEditor !== null}
        onClose={() => setShortcutEditor(null)}
        title="导入 / 导出键位"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setShortcutEditor(null)} className="flex-1">
              取消
            </Button>
            <Button
              className="flex-1 font-semibold"
              onClick={() => {
                const parsed = parseShortcutMap(shortcutEditor ?? '');
                if (!parsed) {
                  show('这段内容读不出键位，需要形如 { "flip": "f", "confirm": " " }', 'error');
                  return;
                }
                applyShortcutMap(parsed);
                setShortcutEditor(null);
                show('键位已应用', 'success');
              }}
            >
              应用
            </Button>
          </div>
        }
      >
        <div className="space-y-2 pb-1">
          <p className="text-meta leading-5 text-muted-foreground">
            可以直接改这段文本，也可以粘贴 `export default {"{ flip: 'f' }"}` 这种 JS 片段；没写的动作回到默认键。
          </p>
          <Textarea
            value={shortcutEditor ?? ''}
            onChange={(event) => setShortcutEditor(event.target.value)}
            spellCheck={false}
            className="h-64 w-full rounded-lg border-border font-mono text-meta leading-5"
            aria-label="快捷键 JSON"
          />
        </div>
      </Modal>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="创建备份"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={backupBusy}>取消</Button>
            <Button onClick={() => void createBackup()} loading={backupBusy} className="font-semibold">创建</Button>
          </>
        }
      >
        <div className="space-y-3 pb-1">
          <p className="text-label leading-6 text-muted-foreground">包含数据库与附件，恢复前会自动备份当前数据。</p>
          <div>
            <div className="text-label font-medium text-foreground">备注</div>
            <Textarea
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="可选"
              className="mt-1.5 min-h-0 rounded-lg border-border"
              aria-label="备注"
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!restoreTarget}
        title="恢复备份"
        message={restoreTarget ? `将用「${restoreTarget.name}」覆盖当前数据库与附件，恢复前会自动备份当前数据。` : ''}
        confirmLabel="恢复"
        danger
        busy={backupBusy}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={() => void restore()}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        title="删除备份"
        message={`删除「${deleteTarget?.name ?? ''}」？`}
        confirmLabel="删除"
        danger
        busy={backupBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void removeBackup()}
      />
    </>
  );
}

export default function SettingsPage() {
  return (
    <PageShell>
      <h1 className="mb-3 px-1.5 text-title font-semibold tracking-tight text-foreground">设置</h1>
      <SettingsContent />
    </PageShell>
  );
}

/** 账号：显示当前身份、改密码、退出登录（没有注册，账号由管理员手动加） */
function AccountGroup() {
  const { user, logout, changePassword } = useAuth();
  const { show } = useToast();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function submitPassword() {
    setBusy(true);
    try {
      await changePassword(current, next);
      setPasswordOpen(false);
      setCurrent('');
      setNext('');
      show('密码已修改，其他设备需要重新登录', 'success');
    } catch (error) {
      show((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Group title="账号">
        <Row label={user.displayName} hint={user.role === 'admin' ? `${user.username} · 管理员` : user.username}>
          <span className="text-meta text-muted-foreground">
            {user.lastLoginAt ? `上次登录 ${fmtDateTime(user.lastLoginAt)}` : '首次登录'}
          </span>
        </Row>
        <Row label="密码" hint="改完其他设备会被踢下线">
          <Button size="sm" variant="secondary" className="h-8 px-3" onClick={() => setPasswordOpen(true)}>
            修改密码
          </Button>
        </Row>
        <Row label="退出登录">
          <Button
            size="sm"
            variant="secondary"
            className="h-8 px-3"
            onClick={() => {
              void logout();
            }}
          >
            退出
          </Button>
        </Row>
      </Group>

      <Modal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="修改密码"
        footer={
          <Button
            className="w-full font-semibold"
            disabled={busy || current.length === 0 || next.length < 8}
            onClick={() => void submitPassword()}
          >
            {busy ? '保存中…' : '保存'}
          </Button>
        }
      >
        <div className="space-y-3 pb-1">
          <label className="block">
            <span className="mb-1.5 block text-meta text-muted-foreground">当前密码</span>
            <Input type="password" value={current} onChange={(event) => setCurrent(event.target.value)} className="h-10" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-meta text-muted-foreground">新密码（至少 8 位）</span>
            <Input type="password" value={next} onChange={(event) => setNext(event.target.value)} className="h-10" />
          </label>
        </div>
      </Modal>
    </>
  );
}

function Group({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      {title || action ? (
        <div className="mb-1.5 flex min-h-7 items-center justify-between gap-3 px-1.5">
          <h2 className="text-meta text-muted-foreground">{title}</h2>
          {action}
        </div>
      ) : null}
      <div className="app-card divide-y divide-border px-4 py-0">{children}</div>
    </section>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="text-body leading-6 text-foreground">{label}</div>
        {hint ? <div className="mt-0.5 text-meta text-muted-foreground">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
