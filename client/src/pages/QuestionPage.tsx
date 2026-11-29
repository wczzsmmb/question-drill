import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, ChevronLeft, Plus, Star, X } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { MathText, hasMathText } from '../components/MathText';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/form-controls';
import { ConfirmDialog } from '../components/ui/responsive-dialog';
import { Textarea } from '../components/ui/textarea';
import { ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import { fmtDateTime } from '../lib/format';
import {
  SELF_LEVEL_LABELS,
  type FavoriteResult,
  type KnowledgePoint,
  type QuestionAdmin,
  type QuestionHistory,
  type SelfLevel,
} from '../types';

const RESULT_LABELS: Record<string, string> = {
  correct: '答对',
  wrong: '答错',
  unanswered: '未答',
};

const LEVELS: SelfLevel[] = ['understand', 'lucky', 'dont_know'];

interface DraftOption {
  id?: number;
  content: string;
  isCorrect: boolean;
}

interface Draft {
  type: 'single' | 'multi';
  stem: string;
  options: DraftOption[];
  analysis: string;
  note: string;
  kpIds: number[];
}

function draftFrom(admin: QuestionAdmin, history: QuestionHistory): Draft {
  return {
    type: admin.type,
    stem: admin.stem,
    options: admin.options.map((option) => ({ id: option.id, content: option.content, isCorrect: option.is_correct })),
    analysis: admin.personalAnalysis?.content ?? admin.defaultAnalysis ?? '',
    note: history.note ?? '',
    kpIds: admin.knowledgePoints.map((point) => point.id),
  };
}

export default function QuestionPage() {
  const { id } = useParams();
  const questionId = Number(id);

  const { data, loading, error, reload, setData } = useAsync<{ admin: QuestionAdmin; history: QuestionHistory; allKps: KnowledgePoint[] }>(
    async () => {
      const [admin, history, allKps] = await Promise.all([
        api.get<QuestionAdmin>(`/questions/${questionId}`),
        api.get<QuestionHistory>(`/mistakes/question/${questionId}/history`),
        api.get<KnowledgePoint[]>('/knowledge-points'),
      ]);
      return { admin, history, allKps };
    },
    [questionId],
  );

  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [levelBusy, setLevelBusy] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [confirm, setConfirm] = useState<
    { kind: 'save' } | { kind: 'option'; index: number } | { kind: 'kp'; id: number; name: string } | null
  >(null);

  const [newKpName, setNewKpName] = useState('');
  const [newKpCategory, setNewKpCategory] = useState('');
  const [addKpId, setAddKpId] = useState('');

  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardCloze, setCardCloze] = useState('');
  const [cardBusy, setCardBusy] = useState<'qa' | 'cloze' | null>(null);

  useEffect(() => {
    if (!data) return;
    const next = draftFrom(data.admin, data.history);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setCardFront(data.admin.stem);
    setCardBack(
      data.admin.options
        .filter((option) => option.is_correct)
        .map((option) => option.content)
        .join('\n'),
    );
    setCardCloze(data.admin.personalAnalysis?.content ?? data.admin.defaultAnalysis ?? '');
  }, [data, questionId]);

  const dirty = useMemo(() => (draft ? JSON.stringify(draft) : '') !== baseline, [draft, baseline]);

  if (loading) {
    return (
      <PageShell>
        <div className="app-card">
          <LoadingState lines={8} />
        </div>
      </PageShell>
    );
  }
  if (error || !data || !draft) {
    return (
      <PageShell>
        <div className="app-card">
          <ErrorState error={error ?? new Error('题目不存在')} onRetry={reload} />
        </div>
      </PageShell>
    );
  }

  const { admin, history, allKps } = data;
  // 填空题：type 仍然是 single，靠 blankCount 判断；老数据没有这个字段时退回看题干下划线
  const fillLike = (admin.blankCount ?? 0) > 0 || (draft.options.length === 0 && /_{2,}/.test(draft.stem));
  const correctLabels = draft.options
    .map((option, index) => (option.isCorrect ? String.fromCharCode(65 + index) : ''))
    .filter(Boolean)
    .join('、');
  const linked = allKps.filter((point) => draft.kpIds.includes(point.id));
  const latest = history.attempts[0];
  const categories = Array.from(new Set(allKps.map((point) => point.category).filter(Boolean)));

  async function toggleFavorite() {
    if (!data || favoriteBusy) return;
    const next = !admin.favorite;
    setFavoriteBusy(true);
    try {
      const result = await api.put<FavoriteResult>(`/questions/${questionId}/favorite`, { favorite: next });
      setData((prev) =>
        prev
          ? {
              ...prev,
              admin: { ...prev.admin, favorite: result.favorite },
              history: { ...prev.history, favorite: result.favorite },
            }
          : prev,
      );
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setFavoriteBusy(false);
    }
  }

  function patch(next: Partial<Draft>) {
    setDraft((prev) => (prev ? { ...prev, ...next } : prev));
    setSavedAt(null);
  }

  function patchOption(index: number, next: Partial<DraftOption>) {
    setDraft((prev) => {
      if (!prev) return prev;
      const options = prev.options.map((option, i) => (i === index ? { ...option, ...next } : option));
      return { ...prev, options };
    });
    setSavedAt(null);
  }

  function toggleCorrect(index: number) {
    if (!draft) return;
    const target = draft.options[index];
    if (!target) return;
    setDraft({
      ...draft,
      options: draft.options.map((option, i) => {
        if (i === index) return { ...option, isCorrect: !target.isCorrect };
        return draft.type === 'single' ? { ...option, isCorrect: false } : option;
      }),
    });
    setSavedAt(null);
  }

  function setType(type: 'single' | 'multi') {
    if (!draft) return;
    let firstCorrect = true;
    const options = draft.options.map((option) => {
      if (type === 'multi') return option;
      if (option.isCorrect && firstCorrect) {
        firstCorrect = false;
        return option;
      }
      return { ...option, isCorrect: false };
    });
    setDraft({ ...draft, type, options });
    setSavedAt(null);
  }

  function addOption() {
    if (!draft) return;
    setDraft({ ...draft, options: [...draft.options, { content: '', isCorrect: false }] });
    setSavedAt(null);
  }

  function removeOption(index: number) {
    if (!draft || draft.options.length <= 2) return;
    setDraft({ ...draft, options: draft.options.filter((_, i) => i !== index) });
    setSavedAt(null);
  }

  async function save() {
    if (!draft) return;
    const pending = baseline ? (JSON.parse(baseline) as Draft) : draft;
    // 填空题没有选项，不参与选择题的选项校验
    if (fillLike && draft.options.length === 0) {
      if (!draft.stem.trim()) {
        setMessage('题干不能为空');
        return;
      }
    }
    if (!fillLike || draft.options.length > 0) {
      if (draft.type === 'single' && draft.options.filter((option) => option.isCorrect).length !== 1) {
        setMessage('单选题需要且只有一个正确选项');
        return;
      }
      if (draft.options.some((option) => !option.content.trim())) {
        setMessage('选项内容不能为空');
        return;
      }
    }
    if (!draft.stem.trim()) {
      setMessage('题干不能为空');
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await api.patch(`/questions/${questionId}`, {
        type: draft.type,
        stem: draft.stem,
        options: draft.options.map((option) => ({
          ...(option.id ? { id: option.id } : {}),
          content: option.content,
          isCorrect: option.isCorrect,
        })),
        knowledgePointIds: draft.kpIds,
      });
      if (draft.analysis !== pending.analysis) {
        await api.post(`/questions/${questionId}/analysis`, { content: draft.analysis });
      }
      if (draft.note !== pending.note) {
        await api.put(`/mistakes/question/${questionId}/note`, { content: draft.note });
      }
      // 重新读取，避免版本号与选项 id 对不上
      const [nextAdmin, nextHistory] = await Promise.all([
        api.get<QuestionAdmin>(`/questions/${questionId}`),
        api.get<QuestionHistory>(`/mistakes/question/${questionId}/history`),
      ]);
      const next = draftFrom(nextAdmin, nextHistory);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setData((prev) => (prev ? { ...prev, admin: nextAdmin, history: nextHistory } : prev));
      setSavedAt(Date.now());
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function setLevel(level: SelfLevel) {
    const next = history.selfLevel === level ? null : level;
    setLevelBusy(true);
    try {
      await api.put(`/mistakes/question/${questionId}/self-level`, { level: next });
      setData((prev) => (prev ? { ...prev, history: { ...prev.history, selfLevel: next } } : prev));
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setLevelBusy(false);
    }
  }

  async function createKnowledgePoint() {
    if (!newKpName.trim() || !draft) return;
    try {
      const created = await api.post<KnowledgePoint>('/knowledge-points', {
        name: newKpName.trim(),
        category: newKpCategory.trim() || undefined,
      });
      setData((prev) => (prev ? { ...prev, allKps: [...prev.allKps, created] } : prev));
      patch({ kpIds: Array.from(new Set([...draft.kpIds, created.id])) });
      setNewKpName('');
      setNewKpCategory('');
    } catch (err) {
      setMessage((err as Error).message);
    }
  }

  async function createCard(type: 'qa' | 'cloze') {
    if (!draft) return;
    setCardBusy(type);
    setMessage(null);
    try {
      const created = await api.post<{ id: number; type: 'qa' | 'cloze' | 'compare' | 'trap'; title: string }>('/cards', {
        type,
        title: admin.stem.slice(0, 24),
        front: type === 'qa' ? cardFront : '',
        back: type === 'qa' ? cardBack : '',
        clozeText: type === 'cloze' ? cardCloze : '',
        questionIds: [questionId],
        knowledgePointIds: draft.kpIds,
        sourceQuestionId: questionId,
        sourceKind: 'manual',
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              admin: {
                ...prev.admin,
                cards: [...prev.admin.cards, { id: created.id, type: created.type, title: created.title }],
              },
            }
          : prev,
      );
      setSavedAt(Date.now());
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setCardBusy(null);
    }
  }

  return (
    <PageShell>
      <header className="app-card mb-3 flex shrink-0 items-center gap-2 px-3.5 py-3">
        <Link
          to="/mistakes"
          aria-label="返回试题"
          className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground active:scale-95"
        >
          <ChevronLeft className="size-5" strokeWidth={1.8} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title font-semibold tracking-tight text-foreground">
            {admin.paper.fullName} · 第 {admin.number} 题
          </h1>
          <p className="truncate text-meta tabular-nums text-muted-foreground">
            {fillLike ? '填空题' : draft.type === 'single' ? '单选题' : '多选题'}
            {latest ? ` · 最近 ${fmtDateTime(latest.answeredAt)}` : ' · 还没作答过'}
          </p>
        </div>
        <button
          type="button"
          aria-label={admin.favorite ? '取消收藏' : '收藏这道题'}
          aria-pressed={admin.favorite}
          disabled={favoriteBusy}
          onClick={() => void toggleFavorite()}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground active:scale-95 disabled:opacity-50"
        >
          <Star
            className={cn('size-5', admin.favorite ? 'fill-current text-foreground' : 'text-muted-foreground')}
            strokeWidth={1.8}
          />
        </button>
        <Button
          size="sm"
          className="h-8 shrink-0 px-3 font-semibold"
          onClick={() => setConfirm({ kind: 'save' })}
          disabled={!dirty}
          loading={saving}
        >
          {savedAt ? '已保存' : '保存'}
        </Button>
      </header>

      <div className="space-y-2.5">
        {message ? (
          <div className="app-card px-3.5 py-2.5 text-label text-destructive">{message}</div>
        ) : null}

        <section className="app-card">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">题干</span>
            <div className="flex gap-1 rounded-lg border border-border p-0.5">
              {(['single', 'multi'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setType(type)}
                  className={cn(
                    'h-7 rounded-md px-2.5 text-meta transition-colors',
                    draft.type === type ? 'btn-ink font-medium' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {type === 'single' ? '单选题' : '多选题'}
                </button>
              ))}
            </div>
          </div>
          <Textarea
            rows={4}
            value={draft.stem}
            onChange={(event) => patch({ stem: event.target.value })}
            className="min-h-0 rounded-lg border-border text-label leading-6"
            aria-label="题干"
          />
          {hasMathText(draft.stem) ? (
            <div className="mt-2 rounded-lg border border-dashed border-border px-3 py-2">
              <div className="text-meta text-muted-foreground">公式预览</div>
              <MathText as="div" text={draft.stem} className="reading-sm mt-1" />
            </div>
          ) : null}

          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">选项</span>
            <span className="text-meta tabular-nums text-muted-foreground">
              {draft.options.length > 0 ? `正确答案 ${correctLabels || '—'}` : '填空题无选项'}
            </span>
          </div>
          {draft.options.length === 0 ? (
            <p className="mt-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-label leading-6 text-muted-foreground">
              填空题在题干里用 ______ 表示空位，答题页会原位换成输入框；参考答案：
              <span className="text-foreground">
                {(admin.blankAnswer ?? []).filter((item) => item.trim()).join('；') || '未设置'}
              </span>
            </p>
          ) : null}
          <div className="mt-2 space-y-2">
            {draft.options.map((option, index) => (
              <div key={option.id ?? `new-${index}`} className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={option.isCorrect}
                  aria-label={`把第 ${index + 1} 项设为正确`}
                  onClick={() => toggleCorrect(index)}
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-full border text-label font-semibold transition-colors',
                    option.isCorrect
                      ? 'border-success bg-success text-success-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {option.isCorrect ? <Check className="size-4" strokeWidth={2.4} /> : String.fromCharCode(65 + index)}
                </button>
                <Textarea
                  rows={1}
                  value={option.content}
                  onChange={(event) => patchOption(index, { content: event.target.value })}
                  className="min-h-9 flex-1 resize-none rounded-lg border-border py-2 text-label leading-5"
                  aria-label={`第 ${index + 1} 项内容`}
                />
                <button
                  type="button"
                  aria-label={`删除第 ${index + 1} 项`}
                  disabled={draft.options.length <= 2}
                  onClick={() => setConfirm({ kind: 'option', index })}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground/70 transition-colors hover:text-destructive disabled:opacity-30"
                >
                  <X className="size-4" strokeWidth={1.8} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={addOption}
            className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-meta text-muted-foreground transition-colors hover:text-foreground"
          >
            <Plus className="size-3.5" strokeWidth={1.8} /> 添加选项
          </button>
        </section>

        <section className="app-card">
          <span className="text-label font-medium text-foreground">我的自评</span>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {LEVELS.map((level) => {
              const active = history.selfLevel === level;
              return (
                <button
                  key={level}
                  type="button"
                  disabled={levelBusy}
                  aria-pressed={active}
                  onClick={() => void setLevel(level)}
                  className={cn(
                    'h-9 rounded-lg border text-label transition-colors disabled:opacity-50',
                    active
                      ? 'border-foreground bg-foreground font-medium text-background'
                      : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {SELF_LEVEL_LABELS[level]}
                </button>
              );
            })}
          </div>
        </section>

        <section className="app-card">
          <div className="flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">解析</span>
            {admin.personalAnalysis ? (
              <span className="text-meta text-muted-foreground">已改 {fmtDateTime(admin.personalAnalysis.updatedAt)}</span>
            ) : null}
          </div>
          <Textarea
            rows={6}
            value={draft.analysis}
            onChange={(event) => patch({ analysis: event.target.value })}
            className="mt-2 min-h-0 rounded-lg border-border text-label leading-6"
            aria-label="解析"
            placeholder="写下这道题的解析"
          />
          {hasMathText(draft.analysis) ? (
            <div className="mt-2 rounded-lg border border-dashed border-border px-3 py-2">
              <div className="text-meta text-muted-foreground">公式预览</div>
              <MathText as="div" text={draft.analysis} className="reading-sm mt-1" />
            </div>
          ) : null}
        </section>

        <section className="app-card">
          <span className="text-label font-medium text-foreground">我的补充</span>
          <Textarea
            rows={3}
            value={draft.note}
            onChange={(event) => patch({ note: event.target.value })}
            className="mt-2 min-h-0 rounded-lg border-border text-label leading-6"
            aria-label="我的补充"
            placeholder="自己的理解、易错点，会用于试题复习"
          />
        </section>

        <section className="app-card">
          <div className="flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">关联考点</span>
            <span className="text-meta tabular-nums text-muted-foreground">{draft.kpIds.length} 个</span>
          </div>
          {linked.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {linked.map((point) => (
                <span
                  key={point.id}
                  className="inline-flex items-center gap-1 rounded-full border border-border py-0.5 pl-2.5 pr-1 text-meta text-foreground"
                >
                  {point.category ? <span className="text-muted-foreground">#{point.category}</span> : null}
                  <span>{point.name}</span>
                  <button
                    type="button"
                    aria-label={`移除 ${point.name}`}
                    onClick={() => setConfirm({ kind: 'kp', id: point.id, name: point.name })}
                    className="flex size-4 items-center justify-center rounded-full text-muted-foreground/70 hover:text-destructive"
                  >
                    <X className="size-3" strokeWidth={2} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-label text-muted-foreground">还没有关联考点</p>
          )}

          <div className="mt-3 flex gap-2">
            <Select
              value={addKpId}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (!value) return;
                patch({ kpIds: Array.from(new Set([...draft.kpIds, value])) });
                setAddKpId('');
              }}
              className="h-9 min-w-0 flex-1 rounded-lg border-border"
              aria-label="添加已有考点"
            >
              <option value="">添加已有考点…</option>
              {allKps
                .filter((point) => !draft.kpIds.includes(point.id))
                .map((point) => (
                  <option key={point.id} value={point.id}>
                    {point.category ? `${point.category} · ${point.name}` : point.name}
                  </option>
                ))}
            </Select>
          </div>

          <div className="mt-2 flex gap-2">
            <Input
              value={newKpName}
              onChange={(event) => setNewKpName(event.target.value)}
              placeholder="新考点名称"
              className="h-9 min-w-0 flex-1 rounded-lg border-border text-label"
              aria-label="新考点名称"
            />
            <Input
              value={newKpCategory}
              onChange={(event) => setNewKpCategory(event.target.value)}
              placeholder="大章（如 马原）"
              list="kp-categories"
              className="h-9 w-28 shrink-0 rounded-lg border-border text-label"
              aria-label="新考点大章"
            />
            <datalist id="kp-categories">
              {categories.map((category) => (
                <option key={category} value={category} />
              ))}
            </datalist>
            <Button
              size="sm"
              variant="secondary"
              disabled={!newKpName.trim()}
              onClick={() => void createKnowledgePoint()}
              className="h-9 shrink-0 px-3"
            >
              新建
            </Button>
          </div>
        </section>

        <section className="app-card">
          <div className="flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">由本题创建知识卡</span>
            <span className="text-meta tabular-nums text-muted-foreground">
              {admin.cards.length > 0 ? `已创建 ${admin.cards.length} 张` : ''}
            </span>
          </div>

          <div className="mt-2 rounded-lg border border-border">
            <div className="border-b border-border px-3 py-2">
              <span className="text-label font-medium text-foreground">问答卡</span>
            </div>
            <div className="space-y-2 p-3">
              <Textarea
                rows={2}
                value={cardFront}
                onChange={(event) => setCardFront(event.target.value)}
                placeholder="正面：问题"
                className="min-h-0 rounded-lg border-border text-label leading-6"
                aria-label="卡片正面"
              />
              <Textarea
                rows={3}
                value={cardBack}
                onChange={(event) => setCardBack(event.target.value)}
                placeholder="背面：答案"
                className="min-h-0 rounded-lg border-border text-label leading-6"
                aria-label="卡片背面"
              />
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 px-3"
                  loading={cardBusy === 'qa'}
                  disabled={!cardFront.trim() || !cardBack.trim()}
                  onClick={() => void createCard('qa')}
                >
                  创建问答卡
                </Button>
              </div>
            </div>
          </div>

          <div className="mt-2 rounded-lg border border-border">
            <div className="border-b border-border px-3 py-2">
              <span className="text-label font-medium text-foreground">挖空卡</span>
            </div>
            <div className="space-y-2 p-3">
              <Textarea
                rows={3}
                value={cardCloze}
                onChange={(event) => setCardCloze(event.target.value)}
                placeholder="用 {{ }} 标出要挖空的内容"
                className="min-h-0 rounded-lg border-border text-label leading-6"
                aria-label="挖空文本"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-meta text-muted-foreground">例如：物质的唯一特性是{"{{"}客观实在性{"}}"}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 shrink-0 px-3"
                  loading={cardBusy === 'cloze'}
                  disabled={!/\{\{[^}]+\}\}/.test(cardCloze)}
                  onClick={() => void createCard('cloze')}
                >
                  创建挖空卡
                </Button>
              </div>
            </div>
          </div>

          {admin.cards.length > 0 ? (
            <div className="mt-2 space-y-1">
              {admin.cards.map((card) => (
                <Link key={card.id} to={`/study/${card.id}`} className="block truncate text-meta text-muted-foreground hover:text-foreground">
                  · {card.title || '未命名卡片'}
                </Link>
              ))}
            </div>
          ) : null}
        </section>

        <section className="app-card">
          <div className="flex items-center justify-between gap-3">
            <span className="text-label font-medium text-foreground">历史作答</span>
            <span className="text-meta tabular-nums text-muted-foreground">{history.attempts.length} 次</span>
          </div>
          {history.attempts.length === 0 ? (
            <p className="mt-2 text-label text-muted-foreground">还没有作答记录</p>
          ) : (
            <div className="mt-2 divide-y divide-border">
              {history.attempts.map((attempt) => (
                <div key={attempt.id} className="py-2.5 text-meta">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                    <span
                      className={cn(
                        'font-medium',
                        attempt.result === 'correct'
                          ? 'text-success'
                          : attempt.result === 'wrong'
                            ? 'text-destructive'
                            : 'text-muted-foreground',
                      )}
                    >
                      {RESULT_LABELS[attempt.result] ?? attempt.result}
                    </span>
                    <span className="text-border">｜</span>
                    <span className="text-muted-foreground">选 {attempt.answerLabels.join('、') || '—'}</span>
                    <span className="text-border">｜</span>
                    <span className="text-muted-foreground">正确 {attempt.correctLabels.join('、')}</span>
                    <span className="ml-auto text-muted-foreground">{fmtDateTime(attempt.answeredAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirm?.kind === 'save'}
        title="保存修改"
        message="保存后会改写这道题的题干、选项、解析与考点，原内容会留下版本记录。确定保存？"
        confirmLabel="保存"
        busy={saving}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void save();
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === 'option'}
        title="删除选项"
        message="删除后选项会重新编号，已作答记录里的标签不会变。确定删除这个选项？"
        confirmLabel="删除"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === 'option') removeOption(confirm.index);
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === 'kp'}
        title="移除考点"
        message={`确定把「${confirm?.kind === 'kp' ? confirm.name : ''}」从这道题上移除？`}
        confirmLabel="移除"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === 'kp' && draft) {
            patch({ kpIds: draft.kpIds.filter((kpId) => kpId !== confirm.id) });
          }
          setConfirm(null);
        }}
      />
    </PageShell>
  );
}
