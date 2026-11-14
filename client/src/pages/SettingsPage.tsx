import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, HardDriveDownload } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/form-controls';
import { ConfirmDialog, Modal } from '../components/ui/responsive-dialog';
import { Switch } from '../components/ui/switch';
import { Textarea } from '../components/ui/textarea';
import { ErrorState } from '../components/ui/states';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import type { BackupManifest } from '../types';
import { fmtDateTime } from '../lib/format';

export default function SettingsPage() {
  const { settings, update, setFontSize } = useSettings();
  const { show } = useToast();
  const [timer, setTimer] = useState(settings.timerMinutes);
  const [again, setAgain] = useState(String(settings.reviewIntervals.again));
  const [hard, setHard] = useState(String(settings.reviewIntervals.hard));
  const [good, setGood] = useState(settings.reviewIntervals.good.join(', '));
  const [savingRule, setSavingRule] = useState(false);
  const [backups, setBackups] = useState<BackupManifest[]>([]);
  const [backupLoading, setBackupLoading] = useState(true);
  const [backupError, setBackupError] = useState<Error | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupManifest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupManifest | null>(null);
  const [note, setNote] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const health = useAsync<{ ok: boolean; database: string; tables: { n: number }; integrity: string[] }>(() => api.get('/health'));

  useEffect(() => {
    setTimer(settings.timerMinutes);
    setAgain(String(settings.reviewIntervals.again));
    setHard(String(settings.reviewIntervals.hard));
    setGood(settings.reviewIntervals.good.join(', '));
  }, [settings]);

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

  async function saveTimer() {
    try {
      await update({ timerMinutes: Math.min(600, Math.max(1, Number(timer))) });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function saveReviewRule() {
    setSavingRule(true);
    try {
      const goodDays = good.split(/[,，\s]+/).map(Number).filter((value) => Number.isFinite(value) && value > 0);
      await update({
        reviewIntervals: {
          again: Math.max(0.01, Number(again) || 1),
          hard: Math.max(0.01, Number(hard) || 3),
          good: goodDays.length ? goodDays : [1, 3, 7, 15, 30, 60],
        },
      });
      show('已保存', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSavingRule(false);
    }
  }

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

  const lanHost = window.location.hostname;
  const lanPort = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');

  return (
    <PageShell>
      <h1 className="text-page font-bold tracking-tight text-foreground">设置</h1>

      <section className="mt-7">
        <h2 className="text-heading font-semibold text-foreground">阅读</h2>
        <div className="mt-2">
          <Row label="字体大小">
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={14}
                max={24}
                value={settings.readingFontSize}
                onChange={(event) => setFontSize(Number(event.target.value))}
                className="h-1 w-28 cursor-pointer accent-[hsl(var(--primary))]"
                aria-label="字体大小"
              />
              <span className="w-5 text-right text-label tabular-nums text-muted-foreground">{settings.readingFontSize}</span>
            </div>
          </Row>
          <div className="border-t border-border py-3">
            <p className="reading rounded-lg bg-muted/60 px-3.5 py-3 text-foreground/90">物质的唯一特性是客观实在性。</p>
          </div>
          <Row label="页面隐藏时暂停" hint="切后台自动暂停计时">
            <Switch
              checked={settings.autoPauseOnHidden}
              onCheckedChange={(checked) => void update({ autoPauseOnHidden: checked }).catch((err) => show((err as Error).message, 'error'))}
              aria-label="页面隐藏时暂停"
            />
          </Row>
          <Row label="演示题库提示" hint="在演示套卷上显示声明">
            <Switch
              checked={settings.showDemoNotice}
              onCheckedChange={(checked) => void update({ showDemoNotice: checked }).catch((err) => show((err as Error).message, 'error'))}
              aria-label="显示演示题库提示"
            />
          </Row>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-heading font-semibold text-foreground">计时</h2>
        <div className="mt-2">
          <Row label="整套提醒（分钟）" hint="开始整卷练习时的默认计时">
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                max={600}
                value={timer}
                onChange={(event) => setTimer(Number(event.target.value))}
                className="h-9 w-20 rounded-lg border-border px-2 text-right tabular-nums"
                aria-label="整套提醒分钟"
              />
              <Button size="sm" className="px-3.5 font-semibold" onClick={() => void saveTimer()}>
                保存
              </Button>
            </div>
          </Row>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-heading font-semibold text-foreground">背诵间隔</h2>
        <div className="mt-2">
          <Row label="不会（天）">
            <Input
              type="number"
              min={0.1}
              step={0.5}
              value={again}
              onChange={(event) => setAgain(event.target.value)}
              className="h-9 w-20 rounded-lg border-border px-2 text-right tabular-nums"
              aria-label="不会间隔天数"
            />
          </Row>
          <Row label="模糊（天）">
            <Input
              type="number"
              min={0.1}
              step={0.5}
              value={hard}
              onChange={(event) => setHard(event.target.value)}
              className="h-9 w-20 rounded-lg border-border px-2 text-right tabular-nums"
              aria-label="模糊间隔天数"
            />
          </Row>
          <Row label="记住了（天，逗号分隔）">
            <Input
              value={good}
              onChange={(event) => setGood(event.target.value)}
              className="h-9 w-40 rounded-lg border-border px-2 text-right tabular-nums"
              aria-label="记住了间隔天数"
            />
          </Row>
          <div className="flex justify-end border-t border-border py-3">
            <Button size="sm" className="px-3.5 font-semibold" onClick={() => void saveReviewRule()} loading={savingRule}>
              保存
            </Button>
          </div>
        </div>
      </section>

      <section className="mt-8">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-heading font-semibold text-foreground">数据与备份</h2>
          <Button size="sm" variant="secondary" className="px-3" onClick={() => setCreateOpen(true)}>
            <HardDriveDownload className="size-3.5" strokeWidth={1.8} /> 创建备份
          </Button>
        </div>
        <div className="mt-2">
          {backupLoading ? (
            <div className="border-t border-border py-2.5 text-label text-muted-foreground">读取备份…</div>
          ) : null}
          {backupError ? <ErrorState error={backupError} onRetry={loadBackups} /> : null}
          {!backupLoading && !backupError && backups.length === 0 ? (
            <div className="border-t border-border py-2.5 text-label text-muted-foreground">暂无备份</div>
          ) : null}
          {backups.map((backup) => (
            <div key={backup.name} className="flex items-center gap-3 border-t border-border py-3">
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
                  className="font-medium text-primary transition-opacity hover:opacity-80"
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

          <details className="group border-t border-border py-2.5">
            <summary className="cursor-pointer list-none text-label text-muted-foreground transition-colors hover:text-foreground">
              存储与完整性
            </summary>
            <div className="mt-1.5 space-y-1 text-meta text-muted-foreground">
              <p className="break-all font-mono text-[11px] leading-5">{health.data?.database ?? '读取中…'}</p>
              <p>
                完整性 {health.data?.integrity?.includes('ok') ? '正常' : health.data?.integrity?.join('; ') ?? '检查中'}
                <span className="mx-1.5 text-border">|</span>
                <button type="button" onClick={() => void loadBackups()} className="text-primary hover:underline">
                  刷新备份列表
                </button>
              </p>
            </div>
          </details>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-heading font-semibold text-foreground">手机访问</h2>
        <div className="mt-2">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-t border-border py-2.5">
            <div className="min-w-0">
              <div className="text-body text-foreground">本机地址</div>
              <div className="text-meta text-muted-foreground">手机与电脑连同一 Wi-Fi</div>
            </div>
            <span className="min-w-0 break-all text-right text-label font-mono text-muted-foreground">
              http://{lanHost}:{lanPort}
            </span>
          </div>
          <p className="border-t border-border py-2.5 text-meta leading-5 text-muted-foreground">
            应用无登录校验，请勿暴露到公网。
          </p>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-heading font-semibold text-foreground">更多</h2>
        <div className="mt-2">
          <Link to="/admin" className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-2.5 transition-colors hover:text-foreground">
            <span className="text-body text-foreground">题库管理</span>
            <ChevronRight className="size-4 text-muted-foreground/60" strokeWidth={1.8} />
          </Link>
          <Link to="/stats" className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-2.5 transition-colors hover:text-foreground">
            <span className="text-body text-foreground">学习统计</span>
            <ChevronRight className="size-4 text-muted-foreground/60" strokeWidth={1.8} />
          </Link>
        </div>
      </section>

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
    </PageShell>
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
    <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-2.5">
      <div className="min-w-0">
        <div className="text-body text-foreground">{label}</div>
        {hint ? <div className="text-meta text-muted-foreground">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
