import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { DemoNotice, PageShell } from '../components/Layout';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Select, Textarea } from '../components/ui';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { CARD_TYPE_LABELS, type Card, type CollectionSummary, type KnowledgePoint, type PaperSummary } from '../types';
import { IconChevron, IconPlus, IconTrash } from '../components/icons';
import { ChevronLeft } from 'lucide-react';

type Issue = {
  paperId: number;
  paperName: string;
  questionId?: number;
  number?: number;
  level: 'error' | 'warning';
  message: string;
};

type Dialog =
  | { type: 'collection'; collection?: CollectionSummary }
  | { type: 'paper'; collectionId?: number; paper?: PaperSummary }
  | { type: 'kp'; kp?: KnowledgePoint }
  | { type: 'delete'; kind: 'collection' | 'paper'; id: number; name: string }
  | null;

export default function AdminPage() {
  const { show } = useToast();
  const { data, loading, error, reload } = useAsync<{
    collections: CollectionSummary[];
    papers: PaperSummary[];
    kps: KnowledgePoint[];
    cards: Card[];
  }>(async () => {
    const [collections, papers, kps, cardList] = await Promise.all([
      api.get<CollectionSummary[]>('/collections'),
      api.get<PaperSummary[]>('/papers'),
      api.get<KnowledgePoint[]>('/knowledge-points'),
      api.get<{ items: Card[] }>('/cards?pageSize=100'),
    ]);
    return { collections, papers, kps, cards: cardList.items };
  });
  const validation = useAsync<{ issues: Issue[] }>(() => api.get('/validation'));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);

  const [collectionName, setCollectionName] = useState('');
  const [collectionYear, setCollectionYear] = useState(new Date().getFullYear());
  const [publisher, setPublisher] = useState('');
  const [description, setDescription] = useState('');
  const [isDemo, setIsDemo] = useState(false);
  const [paperCollectionId, setPaperCollectionId] = useState('');
  const [paperYear, setPaperYear] = useState(new Date().getFullYear());
  const [paperName, setPaperName] = useState('');
  const [paperFullName, setPaperFullName] = useState('');
  const [paperDuration, setPaperDuration] = useState(40);
  const [kpName, setKpName] = useState('');
  const [kpCategory, setKpCategory] = useState('综合');
  const [kpDescription, setKpDescription] = useState('');

  function openCollection(collection?: CollectionSummary) {
    setCollectionName(collection?.name ?? '');
    setCollectionYear(collection?.year ?? new Date().getFullYear());
    setPublisher(collection?.publisher ?? '');
    setDescription(collection?.description ?? '');
    setIsDemo(collection?.is_demo ?? false);
    setDialog({ type: 'collection', collection });
  }

  function openPaper(paper?: PaperSummary, collectionId?: number) {
    setPaperCollectionId(String(paper?.collection_id ?? collectionId ?? data?.collections[0]?.id ?? ''));
    setPaperYear(paper?.year ?? data?.collections.find((c) => c.id === (paper?.collection_id ?? collectionId))?.year ?? new Date().getFullYear());
    setPaperName(paper?.name ?? '');
    setPaperFullName(paper?.full_name ?? '');
    setPaperDuration(paper?.default_duration_minutes ?? 40);
    setDialog({ type: 'paper', paper, collectionId });
  }

  function openKp(kp?: KnowledgePoint) {
    setKpName(kp?.name ?? '');
    setKpCategory(kp?.category ?? '综合');
    setKpDescription(kp?.description ?? '');
    setDialog({ type: 'kp', kp });
  }

  async function saveCollection() {
    setBusy(true);
    try {
      if (dialog?.type !== 'collection') return;
      const body = { name: collectionName, year: collectionYear, publisher, description, isDemo };
      if (dialog.collection) await api.patch(`/collections/${dialog.collection.id}`, body);
      else await api.post('/collections', body);
      show('题集已保存', 'success');
      setDialog(null);
      await reload();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function savePaper() {
    setBusy(true);
    try {
      if (dialog?.type !== 'paper') return;
      const body = {
        collectionId: Number(paperCollectionId),
        year: paperYear,
        name: paperName,
        fullName: paperFullName || undefined,
        defaultDurationMinutes: paperDuration,
      };
      if (dialog.paper) await api.patch(`/papers/${dialog.paper.id}`, body);
      else await api.post('/papers', body);
      show('试卷已保存', 'success');
      setDialog(null);
      await reload();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveKp() {
    setBusy(true);
    try {
      if (dialog?.type !== 'kp') return;
      const body = { name: kpName, category: kpCategory, description: kpDescription };
      if (dialog.kp) await api.patch(`/knowledge-points/${dialog.kp.id}`, body);
      else await api.post('/knowledge-points', body);
      show('考点已保存', 'success');
      setDialog(null);
      await reload();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (dialog?.type !== 'delete') return;
    setBusy(true);
    try {
      if (dialog.kind === 'collection') await api.del(`/collections/${dialog.id}`);
      else await api.del(`/papers/${dialog.id}`);
      show('已删除', 'success');
      setDialog(null);
      await Promise.all([reload(), validation.reload()]);
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const issues = validation.data?.issues ?? [];
  const errorCount = issues.filter((issue) => issue.level === 'error').length;
  const totalQuestions = (data?.papers ?? []).reduce((sum, paper) => sum + paper.question_count, 0);

  return (
    <PageShell wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/settings"
            className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" strokeWidth={2} /> 设置
          </Link>
          <h1 className="mt-0.5 text-page font-bold tracking-tight text-foreground">题库管理</h1>
          <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
            {data
              ? `${data.collections.length} 个题集 · ${data.papers.length} 套试卷 · ${totalQuestions} 题 · ${data.kps.length} 个考点`
              : '题集、试卷、考点与数据校验'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 pt-1">
          <Button size="sm" onClick={() => openCollection()}>
            <IconPlus size={14} /> 新建题集
          </Button>
          <Button size="sm" onClick={() => openPaper()}>
            <IconPlus size={14} /> 新建试卷
          </Button>
          <Button size="sm" onClick={() => openKp()}>
            <IconPlus size={14} /> 新建考点
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-2.5 text-body">
        <Link to="/cards" className="font-medium text-primary transition-opacity hover:opacity-80">
          背诵卡片管理
        </Link>
        <Link to="/admin/source" className="font-medium text-primary transition-opacity hover:opacity-80">
          题库校对台
        </Link>
        <Link to="/review" className="font-medium text-primary transition-opacity hover:opacity-80">
          待核对清单
        </Link>
        <button
          type="button"
          onClick={() => document.getElementById('validation')?.scrollIntoView({ behavior: 'smooth' })}
          className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          校验结果
          <span className={cn('tabular-nums', errorCount > 0 ? 'text-destructive' : 'text-muted-foreground')}>
            {errorCount > 0 ? `${errorCount} 个错误` : '正常'}
          </span>
        </button>
      </div>

      {loading && <LoadingState lines={6} />}
      {error && <ErrorState error={error} onRetry={reload} />}

      {data && (
        <div className="pb-10">
          {data.collections.some((c) => c.is_demo) && <DemoNotice className="mt-4" />}

          <section className="mt-5">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">题集与试卷</h2>
              <span className="text-body tabular-nums text-muted-foreground">
                {data.collections.length} 个题集 / {data.papers.length} 套
              </span>
            </div>

            {data.collections.length === 0 && (
              <div className="mt-3">
                <EmptyState
                  title="还没有题集"
                  description="题集按“年份 → 题集 → 试卷 → 题目”组织，例如肖秀荣八套卷（演示）。"
                  action={
                    <Button onClick={() => openCollection()}>
                      <IconPlus size={14} /> 新建题集
                    </Button>
                  }
                />
              </div>
            )}

            {data.collections.map((collection) => {
              const papers = data.papers.filter((p) => p.collection_id === collection.id);
              return (
                <div key={collection.id} className="border-b border-border py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-title font-semibold text-foreground">{collection.name}</h3>
                        {collection.is_demo && (
                          <span className="rounded border border-border px-1.5 text-meta text-muted-foreground">演示</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-meta tabular-nums text-muted-foreground">
                        {collection.year} 年 · {collection.paper_count} 套试卷 · {collection.question_count} 题
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-meta">
                      <button
                        type="button"
                        onClick={() => openCollection(collection)}
                        className="text-muted-foreground transition-colors hover:text-foreground"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => setDialog({ type: 'delete', kind: 'collection', id: collection.id, name: collection.name })}
                        className="text-muted-foreground transition-colors hover:text-destructive"
                      >
                        删除
                      </button>
                    </div>
                  </div>

                  <div className="mt-1.5 border-l border-border pl-3">
                    {papers.map((paper) => (
                      <div
                        key={paper.id}
                        className="flex items-center gap-3 border-b border-border/70 py-2 last:border-b-0"
                      >
                        <Link to={`/admin/papers/${paper.id}`} className="group min-w-0 flex-1">
                          <span className="block truncate text-body font-medium text-foreground group-hover:text-primary">
                            {paper.full_name}
                          </span>
                          <span className="mt-0.5 flex flex-wrap gap-x-2.5 text-meta tabular-nums text-muted-foreground">
                            <span>{paper.question_count} 题</span>
                            <span>满分 {paper.max_score}</span>
                            <span>{paper.default_duration_minutes} 分钟</span>
                            {paper.is_demo && <span>演示</span>}
                          </span>
                        </Link>
                        <div className="flex shrink-0 items-center gap-3 text-meta">
                          <button
                            type="button"
                            onClick={() => openPaper(paper)}
                            className="text-muted-foreground transition-colors hover:text-foreground"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => setDialog({ type: 'delete', kind: 'paper', id: paper.id, name: paper.full_name })}
                            className="text-muted-foreground transition-colors hover:text-destructive"
                          >
                            删除
                          </button>
                          <Link
                            to={`/admin/papers/${paper.id}`}
                            className="inline-flex items-center gap-0.5 font-medium text-primary transition-opacity hover:opacity-80"
                          >
                            题目 <IconChevron size={14} />
                          </Link>
                        </div>
                      </div>
                    ))}
                    {papers.length === 0 && (
                      <p className="py-2 text-meta text-muted-foreground">还没有试卷。</p>
                    )}
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 py-1.5 text-meta text-primary transition-opacity hover:opacity-80"
                      onClick={() => openPaper(undefined, collection.id)}
                    >
                      <IconPlus size={13} /> 在此题集下新建试卷
                    </button>
                  </div>
                </div>
              );
            })}
          </section>

          <section className="mt-6">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">考点</h2>
              <span className="text-body tabular-nums text-muted-foreground">{data.kps.length} 个</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {data.kps.map((kp) => (
                <button
                  key={kp.id}
                  type="button"
                  onClick={() => openKp(kp)}
                  title="点击编辑"
                  className="inline-flex items-center gap-1.5 rounded border border-border px-1.5 py-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
                >
                  {kp.name}
                  <span className="tabular-nums opacity-70">
                    {kp.question_count}题/{kp.card_count}卡
                  </span>
                </button>
              ))}
              {data.kps.length === 0 && <p className="text-meta text-muted-foreground">还没有考点。</p>}
            </div>
          </section>

          <section className="mt-6">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">背诵卡片</h2>
              <Link to="/cards" className="text-body font-medium text-primary transition-opacity hover:opacity-80">
                全部卡片与复习
              </Link>
            </div>
            <p className="mt-2 text-meta leading-5 text-muted-foreground">
              默认卡片和自建卡片都在这里维护；可以从题目解析片段生成，也可以手动新建。
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(data.cards ?? []).slice(0, 20).map((card) => (
                <Link
                  key={card.id}
                  to={`/cards/${card.id}/edit`}
                  className="inline-flex items-center gap-1.5 rounded border border-border px-1.5 py-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
                >
                  {CARD_TYPE_LABELS[card.type]} · {card.title || '未命名'}
                </Link>
              ))}
              {(data.cards ?? []).length === 0 && <span className="text-meta text-muted-foreground">还没有卡片。</span>}
            </div>
          </section>

          <section id="validation" className="mt-6 border-t border-border pt-3">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">数据校验</h2>
              <button
                type="button"
                onClick={() => void validation.reload()}
                className="text-meta text-muted-foreground transition-colors hover:text-foreground"
              >
                重新检查
              </button>
            </div>
            {validation.loading && <p className="mt-2 text-meta text-muted-foreground">检查中…</p>}
            {issues.length === 0 && !validation.loading && (
              <p className="mt-2 text-meta text-success">✓ 未发现缺失答案、无效选项或重复编号。</p>
            )}
            {issues.length > 0 && (
              <div className="mt-1.5 max-h-80 overflow-y-auto scroll-thin">
                {issues.map((issue, index) => (
                  <div
                    key={index}
                    className="flex items-start gap-2 border-b border-border py-2 text-meta leading-5 last:border-b-0"
                  >
                    <span className={issue.level === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
                      {issue.level === 'error' ? '✕' : '!'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="tabular-nums text-muted-foreground">
                        {issue.paperName}
                        {issue.number ? ` · 第${issue.number}题` : ''}
                      </span>
                      <span className="ml-1 text-foreground">{issue.message}</span>
                    </span>
                    {issue.questionId && (
                      <Link
                        to={`/admin/questions/${issue.questionId}`}
                        className="shrink-0 font-medium text-primary transition-opacity hover:opacity-80"
                      >
                        修复
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <Modal
        open={dialog?.type === 'collection'}
        onClose={() => setDialog(null)}
        title={dialog?.type === 'collection' && dialog.collection ? '编辑题集' : '新建题集'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>取消</Button>
            <Button onClick={() => void saveCollection()} loading={busy}>保存</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-[5rem_1fr] gap-2">
            <Field label="年份">
              <Input type="number" value={collectionYear} onChange={(e) => setCollectionYear(Number(e.target.value))} />
            </Field>
            <Field label="题集名称" required>
              <Input value={collectionName} onChange={(e) => setCollectionName(e.target.value)} placeholder="例如：肖秀荣八套卷（演示）" />
            </Field>
          </div>
          <Field label="出版方 / 来源">
            <Input value={publisher} onChange={(e) => setPublisher(e.target.value)} placeholder="例如：演示题库" />
          </Field>
          <Field label="说明">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-meta">
            <input
              type="checkbox"
              checked={isDemo}
              onChange={(e) => setIsDemo(e.target.checked)}
              className="size-4 accent-[hsl(var(--primary))]"
            />
            标记为演示题库（界面显示“演示、非原题”提示）
          </label>
        </div>
      </Modal>

      <Modal
        open={dialog?.type === 'paper'}
        onClose={() => setDialog(null)}
        title={dialog?.type === 'paper' && dialog.paper ? '编辑试卷' : '新建试卷'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>取消</Button>
            <Button onClick={() => void savePaper()} loading={busy}>保存</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="所属题集" required>
            <Select value={paperCollectionId} onChange={(e) => setPaperCollectionId(e.target.value)}>
              {(data?.collections ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="年份">
              <Input type="number" value={paperYear} onChange={(e) => setPaperYear(Number(e.target.value))} />
            </Field>
            <Field label="试卷名称" required>
              <Input value={paperName} onChange={(e) => setPaperName(e.target.value)} placeholder="例如：第三套" />
            </Field>
          </div>
          <Field label="完整名称" hint="用于试卷页顶部，例如：肖秀荣八套卷第三套。留空则自动组合。">
            <Input value={paperFullName} onChange={(e) => setPaperFullName(e.target.value)} placeholder="留空自动生成" />
          </Field>
          <Field label="默认计时提醒（分钟）">
            <Input type="number" min={1} max={600} value={paperDuration} onChange={(e) => setPaperDuration(Number(e.target.value))} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog?.type === 'kp'}
        onClose={() => setDialog(null)}
        title={dialog?.type === 'kp' && dialog.kp ? '编辑考点' : '新建考点'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>取消</Button>
            <Button onClick={() => void saveKp()} loading={busy}>保存</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="考点名称" required>
            <Input value={kpName} onChange={(e) => setKpName(e.target.value)} />
          </Field>
          <Field label="分类">
            <Input value={kpCategory} onChange={(e) => setKpCategory(e.target.value)} placeholder="马原 / 毛中特 / 史纲 / 思修法基 / 时政" />
          </Field>
          <Field label="说明">
            <Textarea rows={3} value={kpDescription} onChange={(e) => setKpDescription(e.target.value)} />
          </Field>
          {dialog?.type === 'kp' && dialog.kp && (
            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                try {
                  await api.del(`/knowledge-points/${dialog.kp!.id}`);
                  show('考点已删除', 'success');
                  setDialog(null);
                  await reload();
                } catch (err) {
                  show((err as Error).message, 'error');
                }
              }}
            >
              <IconTrash size={13} /> 删除考点
            </Button>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={dialog?.type === 'delete'}
        title="确认删除"
        message={
          dialog?.type === 'delete'
            ? `将删除「${dialog.name}」。如果已有练习记录，删除会被拒绝以保护历史；可以改为归档错题或保留试卷。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={() => void confirmDelete()}
      />
    </PageShell>
  );
}
