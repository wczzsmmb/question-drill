import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button, ConfirmDialog, ErrorState, Input, LoadingState, Select, Textarea } from '../components/ui';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { clozeFront } from '../lib/cards';
import {
  CARD_TYPE_LABELS,
  CONTENT_TYPE_LABELS,
  STUDY_REQUIREMENT_LABELS,
  type Card,
  type CardDraft,
  type CardType,
  type CompareItem,
  type KnowledgePoint,
  type TrapData,
} from '../types';
import { IconPlus, IconSearch, IconTrash } from '../components/icons';

interface RelatedQuestion {
  id: number;
  label: string;
}

const EMPTY_COMPARE: CompareItem[] = [
  { label: '概念 A', content: '', basis: '' },
  { label: '概念 B', content: '', basis: '' },
];

const EMPTY_TRAP: TrapData = {
  statement: '',
  verdict: '错误',
  explanation: '',
  correction: '',
};

const TYPE_HINTS: Record<CardType, string> = {
  qa: '正面问题，背面答案',
  cloze: '用 {{ }} 标出挖空',
  compare: '比较概念与判断依据',
  trap: '判断表述并解释',
};

const INPUT_CLASS = 'h-9 rounded-lg border-border';
const TEXTAREA_CLASS = 'rounded-lg border-border';

function Head({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <>
      <Link
        to="/cards"
        className="-ml-1 inline-flex items-center gap-0.5 text-label text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-4 shrink-0" strokeWidth={1.8} />
        背诵卡
      </Link>
      <h1 className="mt-2 text-page font-bold tracking-tight text-foreground">{title}</h1>
      {subtitle ? <p className="mt-1 truncate text-label text-muted-foreground">{subtitle}</p> : null}
    </>
  );
}

function CardField({
  label,
  hint,
  required = false,
  children,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      {label ? (
        <span className="text-label font-medium text-foreground">
          {label}
          {required ? <span className="ml-0.5 text-destructive">*</span> : null}
        </span>
      ) : null}
      <div className={label ? 'mt-1.5' : undefined}>{children}</div>
      {hint ? <p className="mt-1.5 text-meta leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export default function CardEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { show } = useToast();
  const isNew = !id;
  const [type, setType] = useState<CardType>('qa');
  const [title, setTitle] = useState('');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [clozeText, setClozeText] = useState('');
  const [compare, setCompare] = useState<CompareItem[]>(EMPTY_COMPARE);
  const [trap, setTrap] = useState<TrapData>(EMPTY_TRAP);
  const [studyRequirement, setStudyRequirement] = useState('');
  const [contentType, setContentType] = useState('');
  const [kpIds, setKpIds] = useState<number[]>([]);
  const [related, setRelated] = useState<RelatedQuestion[]>([]);
  const [sourceQuestionId, setSourceQuestionId] = useState<number | null>(null);
  const [sourceAnnotationId, setSourceAnnotationId] = useState<number | null>(null);
  const [sourceKind, setSourceKind] = useState('manual');
  const [draftNotice, setDraftNotice] = useState('');
  const [questionQuery, setQuestionQuery] = useState('');
  const [searchResults, setSearchResults] = useState<RelatedQuestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ready, setReady] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [suggestion, setSuggestion] = useState<{ needsUpdate: boolean; suggested: { version: number; text: string } | null } | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const clozeRef = useRef<HTMLTextAreaElement>(null);

  const { data, loading, error, reload } = useAsync<{ kps: KnowledgePoint[]; card: Card | null }>(async () => {
    const kps = await api.get<KnowledgePoint[]>('/knowledge-points');
    if (!id) return { kps, card: null };
    const loaded = await api.get<Card>(`/cards/${id}`);
    return { kps, card: loaded };
  }, [id]);

  useEffect(() => {
    if (!data || ready) return;
    const loadedData = data;
    let cancelled = false;
    async function initialize() {
      if (loadedData.card) {
        const c = loadedData.card;
        setCard(c);
        setType(c.type);
        setTitle(c.title);
        setFront(c.front);
        setBack(c.back);
        setClozeText(c.clozeText);
        setCompare(c.compare.length ? c.compare : EMPTY_COMPARE);
        setTrap(c.trap ?? EMPTY_TRAP);
        setStudyRequirement(c.studyRequirement ?? '');
        setContentType(c.contentType ?? '');
        setKpIds(c.knowledgePoints.map((k) => k.id));
        setRelated(c.questions.map((q) => ({ id: q.id, label: `${q.paperName}·第${q.number}题` })));
        setSourceQuestionId(c.sourceQuestionId);
        setSourceAnnotationId(c.sourceAnnotationId);
        setSourceKind(c.sourceKind);
        if (c.needsUpdate) {
          api.get<{ needsUpdate: boolean; suggested: { version: number; text: string } | null }>(`/cards/${c.id}/update-suggestion`).then(setSuggestion).catch(() => undefined);
        }
      } else {
        const raw = sessionStorage.getItem('kaoyan.cardDraft');
        if (raw) {
          try {
            const draft = JSON.parse(raw) as CardDraft & { quote?: string; questionTitle?: string };
            setType(draft.type ?? 'qa');
            setTitle(draft.title ?? '');
            setFront(draft.front ?? '');
            setBack(draft.back ?? '');
            setClozeText(draft.clozeText ?? '');
            setCompare(draft.compare?.length ? draft.compare : EMPTY_COMPARE);
            setTrap(draft.trap ?? EMPTY_TRAP);
            setStudyRequirement(draft.studyRequirement ?? '');
            setContentType(draft.contentType ?? '');
            setKpIds(draft.knowledgePointIds ?? []);
            setSourceQuestionId(draft.sourceQuestionId ?? null);
            setSourceAnnotationId(draft.sourceAnnotationId ?? null);
            setSourceKind(draft.sourceKind ?? 'analysis');
            setDraftNotice(
              `${draft.questionTitle ? `来自「${draft.questionTitle}」` : '从解析生成'}${draft.quote ? `：${draft.quote.slice(0, 40)}${draft.quote.length > 40 ? '…' : ''}` : ''}。请先检查并编辑，再保存。`,
            );
            const ids = Array.from(new Set([...(draft.questionIds ?? []), ...(draft.sourceQuestionId ? [draft.sourceQuestionId] : [])]));
            const details = await Promise.all(
              ids.map((qid) => api.get<{ id: number; number: number; paper: { fullName: string } }>(`/questions/${qid}`)),
            );
            if (!cancelled) {
              setRelated(details.map((d) => ({ id: d.id, label: `${d.paper.fullName}·第${d.number}题` })));
            }
            sessionStorage.removeItem('kaoyan.cardDraft');
          } catch {
            /* 忽略损坏的草稿 */
          }
        } else if (!cancelled) {
          setSourceKind('manual');
        }
      }
      if (!cancelled) setReady(true);
    }
    void initialize();
    return () => {
      cancelled = true;
    };
  }, [data, ready]);

  useEffect(() => {
    if (!questionQuery.trim()) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .get<{ id: number; number: number; paperName: string }[]>(
          `/questions/search?q=${encodeURIComponent(questionQuery.trim())}&limit=15`,
        )
        .then((rows) =>
          setSearchResults(rows.map((row) => ({ id: row.id, label: `${row.paperName}·第${row.number}题` }))),
        )
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [questionQuery]);

  function setCompareItem(index: number, patch: Partial<CompareItem>) {
    setCompare((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function insertClozeMarker() {
    const el = clozeRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      show('请先在原文中选中要挖空的文字');
      return;
    }
    const next = `${clozeText.slice(0, start)}{{${clozeText.slice(start, end)}}}${clozeText.slice(end)}`;
    setClozeText(next);
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + 2, end + 2);
    }, 0);
  }

  const previewFront = useMemo(() => {
    if (type === 'qa') return front || '（正面问题）';
    if (type === 'cloze') return clozeText ? clozeFront(clozeText) : '（挖空原文）';
    if (type === 'compare') return compare.map((c) => c.label || '未命名概念').join(' / ');
    return trap.statement || '（待判断的选项表述）';
  }, [type, front, clozeText, compare, trap.statement]);

  const previewBack = useMemo(() => {
    if (type === 'qa') return back || '（背面答案）';
    if (type === 'cloze') return clozeText.replace(/\{\{([^}]+)\}\}/g, '$1') || '（完整原文）';
    if (type === 'compare') return compare.map((c) => `${c.label}：${c.content}`).join('；') || '（对比内容）';
    return `${trap.verdict}：${trap.explanation}`;
  }, [type, back, clozeText, compare, trap]);

  async function save() {
    const payload = {
      type,
      title,
      front,
      back,
      clozeText,
      compare,
      trap,
      knowledgePointIds: kpIds,
      questionIds: related.map((q) => q.id),
      sourceQuestionId,
      sourceAnnotationId,
      sourceKind,
      studyRequirement: studyRequirement || null,
      contentType: contentType || null,
    };
    setSaving(true);
    try {
      if (isNew) {
        const created = await api.post<Card>('/cards', payload);
        show('背诵卡已创建', 'success');
        window.location.assign(`/cards/${created.id}/edit`);
        return;
      } else {
        const updated = await api.patch<Card>(`/cards/${id}`, payload);
        setCard(updated);
        show('背诵卡已保存', 'success');
        setSuggestion(updated.needsUpdate ? suggestion : null);
      }
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await api.del(`/cards/${id}`);
      show('背诵卡已删除', 'success');
      navigate('/cards', { replace: true });
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  async function acknowledge() {
    if (!id) return;
    setAckBusy(true);
    try {
      const updated = await api.post<Card>(`/cards/${id}/acknowledge-source`);
      setCard(updated);
      setSuggestion({ needsUpdate: false, suggested: null });
      show('已标记为与当前解析同步', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setAckBusy(false);
    }
  }

  if (loading) {
    return (
      <PageShell>
        <Head title="编辑背诵卡" />
        <LoadingState lines={8} />
      </PageShell>
    );
  }
  if (error) {
    return (
      <PageShell>
        <Head title="编辑背诵卡" />
        <ErrorState error={error} onRetry={reload} />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Head title={isNew ? '新建背诵卡' : '编辑背诵卡'} subtitle={isNew ? '四种卡片类型' : card?.title} />

      <div className="mt-6 space-y-5">
        {draftNotice ? (
          <p className="rounded-lg border border-border bg-muted px-3 py-2 text-meta leading-5 text-muted-foreground">
            从解析生成：{draftNotice}
          </p>
        ) : null}

        {suggestion?.needsUpdate && suggestion.suggested ? (
          <div className="rounded-lg border border-border bg-muted px-3 py-2.5 text-meta leading-5 text-muted-foreground">
            <p className="font-medium text-foreground">来源解析已更新（版本 {suggestion.suggested.version}）</p>
            <p className="mt-1">不会自动覆盖你编辑过的卡片。可以查看新解析后手动修改，或标记为已同步。</p>
            <details className="mt-1.5">
              <summary className="cursor-pointer underline decoration-dotted">查看最新解析</summary>
              <p className="mt-1 whitespace-pre-wrap rounded-lg bg-card px-2 py-1.5">{suggestion.suggested.text}</p>
            </details>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void acknowledge()}
                loading={ackBusy}
                className="px-3"
              >
                标记为已同步
              </Button>
              <Button asChild size="sm" variant="secondary" className="px-3">
                <Link to={`/admin/questions/${card?.sourceQuestionId ?? ''}`}>查看题目解析</Link>
              </Button>
            </div>
          </div>
        ) : null}

        <section className="space-y-4">
          <div>
            <span className="text-label font-medium text-foreground">卡片类型</span>
            <div className="mt-2 flex gap-5 overflow-x-auto border-b border-border">
              {(['qa', 'cloze', 'compare', 'trap'] as CardType[]).map((value) => {
                const active = type === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setType(value)}
                    aria-pressed={active}
                    className={cn(
                      'relative -mb-px shrink-0 whitespace-nowrap pb-2.5 text-label transition-colors',
                      active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {CARD_TYPE_LABELS[value]}
                    {active ? <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" /> : null}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-meta text-muted-foreground">{TYPE_HINTS[type]}</p>
          </div>

          <CardField label="标题（可选）">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：物质与意识的辩证关系"
              className={INPUT_CLASS}
            />
          </CardField>

          {type === 'qa' ? (
            <>
              <CardField label="正面问题" required>
                <Textarea
                  rows={3}
                  value={front}
                  onChange={(e) => setFront(e.target.value)}
                  placeholder="写下需要回忆的问题"
                  className={TEXTAREA_CLASS}
                />
              </CardField>
              <CardField label="背面答案" required>
                <Textarea
                  rows={5}
                  value={back}
                  onChange={(e) => setBack(e.target.value)}
                  placeholder="先自己回答，再查看这里"
                  className={TEXTAREA_CLASS}
                />
              </CardField>
            </>
          ) : null}

          {type === 'cloze' ? (
            <CardField label="挖空原文" hint="使用 {{ }} 标出要遮住的关键内容，例如：物质的唯一特性是{{客观实在性}}。">
              <Textarea
                ref={clozeRef}
                rows={6}
                value={clozeText}
                onChange={(e) => setClozeText(e.target.value)}
                placeholder="输入原文，用 {{ }} 标出挖空内容"
                className={TEXTAREA_CLASS}
              />
              <Button size="sm" variant="secondary" className="mt-2 px-3" onClick={insertClozeMarker}>
                {'用 {{ }} 包裹选中文字'}
              </Button>
            </CardField>
          ) : null}

          {type === 'compare' ? (
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-label font-medium text-foreground">对比项</span>
                <button
                  type="button"
                  onClick={() => setCompare((prev) => [...prev, { label: '', content: '', basis: '' }])}
                  className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <IconPlus size={13} /> 添加对比项
                </button>
              </div>
              <div className="mt-2 space-y-3">
                {compare.map((item, index) => (
                  <div key={index} className="rounded-lg border border-border p-3">
                    <div className="flex gap-2">
                      <Input
                        value={item.label}
                        onChange={(e) => setCompareItem(index, { label: e.target.value })}
                        placeholder="概念 / 观点名称"
                        className={INPUT_CLASS}
                      />
                      {compare.length > 2 ? (
                        <button
                          type="button"
                          aria-label="删除对比项"
                          onClick={() => setCompare((prev) => prev.filter((_, i) => i !== index))}
                          className="shrink-0 rounded-lg px-2 text-muted-foreground transition-colors hover:text-destructive"
                        >
                          <IconTrash size={15} />
                        </button>
                      ) : null}
                    </div>
                    <Textarea
                      rows={2}
                      value={item.content}
                      onChange={(e) => setCompareItem(index, { content: e.target.value })}
                      placeholder="含义 / 内容"
                      className={cn(TEXTAREA_CLASS, 'mt-2')}
                    />
                    <Input
                      value={item.basis}
                      onChange={(e) => setCompareItem(index, { basis: e.target.value })}
                      placeholder="判断依据 / 区别点（可选）"
                      className={cn(INPUT_CLASS, 'mt-2')}
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {type === 'trap' ? (
            <>
              <CardField label="待判断的表述" required>
                <Textarea
                  rows={3}
                  value={trap.statement}
                  onChange={(e) => setTrap({ ...trap, statement: e.target.value })}
                  placeholder="例如：一种认识只要对我有用，它就是真理。"
                  className={TEXTAREA_CLASS}
                />
              </CardField>
              <CardField label="表述正确还是错误" required>
                <div className="flex gap-2">
                  {(['正确', '错误'] as const).map((verdict) => {
                    const active = trap.verdict === verdict;
                    return (
                      <button
                        key={verdict}
                        type="button"
                        onClick={() => setTrap({ ...trap, verdict })}
                        aria-pressed={active}
                        className={cn(
                          'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-label transition-colors',
                          active
                            ? 'border-border bg-muted font-medium text-foreground'
                            : 'border-border text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {active ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                        {verdict}
                      </button>
                    );
                  })}
                </div>
              </CardField>
              <CardField label="原因解释" required>
                <Textarea
                  rows={4}
                  value={trap.explanation}
                  onChange={(e) => setTrap({ ...trap, explanation: e.target.value })}
                  placeholder="说明为什么正确或错误"
                  className={TEXTAREA_CLASS}
                />
              </CardField>
              <CardField label="修正 / 记忆提示（可选）">
                <Textarea
                  rows={2}
                  value={trap.correction}
                  onChange={(e) => setTrap({ ...trap, correction: e.target.value })}
                  className={TEXTAREA_CLASS}
                />
              </CardField>
            </>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <CardField label="学习要求">
              <Select
                value={studyRequirement}
                onChange={(e) => setStudyRequirement(e.target.value)}
                className="rounded-lg"
              >
                <option value="">未设置</option>
                {Object.entries(STUDY_REQUIREMENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </CardField>
            <CardField label="内容类型">
              <Select
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                className="rounded-lg"
              >
                <option value="">未设置</option>
                {Object.entries(CONTENT_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </CardField>
          </div>
        </section>

        <section className="border-t border-border pt-5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-heading font-semibold text-foreground">关联考点</h2>
            <span className="text-meta tabular-nums text-muted-foreground">已选 {kpIds.length}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {(data?.kps ?? []).map((kp) => {
              const checked = kpIds.includes(kp.id);
              return (
                <button
                  key={kp.id}
                  type="button"
                  onClick={() => setKpIds((prev) => (checked ? prev.filter((id) => id !== kp.id) : [...prev, kp.id]))}
                  aria-pressed={checked}
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-meta transition-colors',
                    checked
                      ? 'border-primary/40 bg-muted font-medium text-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {checked ? <span className="size-1 rounded-full bg-primary" /> : null}
                  {kp.name}
                </button>
              );
            })}
            {(data?.kps ?? []).length === 0 ? (
              <p className="text-meta text-muted-foreground">还没有考点，可在题库管理中创建。</p>
            ) : null}
          </div>

          <div className="mt-6 flex items-baseline justify-between gap-3">
            <h2 className="text-heading font-semibold text-foreground">关联题目</h2>
            <span className="text-meta tabular-nums text-muted-foreground">已关联 {related.length}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {related.map((q) => (
              <span
                key={q.id}
                className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-meta text-muted-foreground"
              >
                {q.label}
                <button
                  type="button"
                  aria-label="移除关联题目"
                  onClick={() => setRelated((prev) => prev.filter((item) => item.id !== q.id))}
                  className="text-muted-foreground transition-colors hover:text-destructive"
                >
                  ×
                </button>
              </span>
            ))}
            {related.length === 0 ? <span className="text-meta text-muted-foreground">未关联题目</span> : null}
          </div>
          <div className="relative mt-2.5">
            <IconSearch size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={questionQuery}
              onChange={(event) => setQuestionQuery(event.target.value)}
              placeholder="搜索题干或试卷名，添加关联题目"
              className={cn(INPUT_CLASS, 'pl-8 text-meta')}
            />
          </div>
          {searching ? <p className="mt-1 text-meta text-muted-foreground">搜索中…</p> : null}
          {searchResults.filter((row) => !related.some((r) => r.id === row.id)).length > 0 ? (
            <div className="mt-2 max-h-44 overflow-y-auto scroll-thin border-y border-border">
              {searchResults
                .filter((row) => !related.some((r) => r.id === row.id))
                .map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => {
                      setRelated((prev) => [...prev, row]);
                      setQuestionQuery('');
                      setSearchResults([]);
                    }}
                    className="flex w-full items-center justify-between gap-2 border-b border-border py-2 text-left text-meta text-foreground transition-colors last:border-b-0 hover:text-primary"
                  >
                    <span className="truncate">{row.label}</span>
                    <IconPlus size={13} className="shrink-0 text-muted-foreground" />
                  </button>
                ))}
            </div>
          ) : null}
        </section>

        <section className="border-t border-border pt-5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-heading font-semibold text-foreground">效果预览</h2>
            <span className="text-meta text-muted-foreground">{CARD_TYPE_LABELS[type]}</span>
          </div>
          <div className="mt-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
            <div className="text-meta text-muted-foreground">正面</div>
            <p className="reading-sm mt-1 whitespace-pre-wrap">{previewFront}</p>
            <div className="mt-3 text-meta text-muted-foreground">背面</div>
            <p className="reading-sm mt-1 whitespace-pre-wrap">{previewBack}</p>
          </div>
          <p className="mt-2 text-meta leading-5 text-muted-foreground">
            保存后可在背诵页按套卷、知识点或错误记录浏览，并按不会 / 模糊 / 记住了记录复习。
          </p>
        </section>

        <div className="space-y-2 pt-1">
          <Button
            className="w-full font-semibold"
            onClick={() => void save()}
            loading={saving}
            disabled={!ready}
          >
            {isNew ? '保存卡片' : '保存修改'}
          </Button>
          <div className="flex gap-2">
            <Link
              to="/cards"
              className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-border bg-card text-label font-medium text-foreground transition-colors hover:bg-muted"
            >
              取消
            </Link>
            {!isNew ? (
              <Button variant="danger" className="flex-1" onClick={() => setConfirmDelete(true)}>
                <IconTrash size={15} /> 删除
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="删除背诵卡"
        message="删除后这张卡片及其复习记录会移除。关联的题目、解析和错题历史不受影响。"
        confirmLabel="删除"
        danger
        busy={deleting}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void remove()}
      />
    </PageShell>
  );
}
