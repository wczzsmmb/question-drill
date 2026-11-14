import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Check, ChevronLeft, ExternalLink, FileImage, Save, X } from 'lucide-react';
import { api } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageShell } from '../components/Layout';
import { Button } from '../components/ui/button';
import { Field, Select } from '../components/ui/form-controls';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { ErrorState, LoadingState } from '../components/ui/states';
import { cn } from '../lib/cn';
import {
  CONTENT_JUDGEMENT_LABELS,
  LEARN_MODE_LABELS,
  REASON_CODE_LABELS as REASON_LABELS,
  PROOFREAD_STATUS_LABELS,
  SEMANTIC_ROLE_LABELS,
} from '../types';
import type {
  AnswerEvidence,
  ContentRevision,
  GuideRow,
  KnowledgeUnit,
  OptionAnalysisRow,
  QualityIssue,
  QuestionSource,
} from '../types';

interface Detail {
  question: {
    id: number;
    number: number;
    type: 'single' | 'multi';
    stem: string;
    default_analysis: string;
    paper_name: string;
    paper_sequence: number;
    proofread_status: string;
    exam_year: number | null;
  };
  source: QuestionSource | null;
  evidence: AnswerEvidence | null;
  fragments: {
    id: number;
    role: string;
    pdf_page: number;
    raw_ocr: string;
    corrected_text: string;
    status: string;
    occluded: number;
  }[];
  options: {
    id: number;
    label: string;
    content: string;
    is_correct: number;
    content_judgement?: string;
    reason_code?: string;
    evidence?: string;
    minimal_fix?: string;
    scope_note?: string;
  }[];
  issues: QualityIssue[];
  units: KnowledgeUnit[];
  guides: GuideRow[];
  corrections: ContentRevision[];
}

const STATUS_OPTIONS = ['ocr_draft', 'auto_checked', 'cross_checked', 'key_table_only', 'proofread', 'needs_review'];

function pageUrl(prefix: 'q' | 'a', page?: number | null) {
  if (!page) return null;
  return `/api/attachments/source-pages/${prefix}-${String(page).padStart(2, '0')}.jpg`;
}

function StatusTag({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap rounded border px-1.5 text-meta',
        danger ? 'border-destructive/25 text-destructive' : 'border-border text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

export default function SourceQuestionPage() {
  const { id } = useParams();
  const questionId = Number(id);
  const { data, loading, error, reload } = useAsync<Detail>(
    () => api.get(`/source/questions/${questionId}`),
    [questionId],
  );
  const [draft, setDraft] = useState({
    stemStatus: '',
    optionsStatus: '',
    answerStatus: '',
    analysisStatus: '',
    guideStatus: '',
    processingType: '',
    learnMode: '',
    editorialNote: '',
    occluded: false,
  });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [issueDraft, setIssueDraft] = useState({ evidence: '', suggestion: '', severity: 'warning' });
  const [resolving, setResolving] = useState<{ id: number; resolution: string } | null>(null);
  const [optionEdits, setOptionEdits] = useState<
    Record<number, { judgement: string; reason: string; evidence: string; fix: string; scope: string }>
  >({});

  useEffect(() => {
    if (!data?.source) return;
    setDraft({
      stemStatus: data.source.stem_status,
      optionsStatus: data.source.options_status,
      answerStatus: data.source.answer_status,
      analysisStatus: data.source.analysis_status,
      guideStatus: data.source.guide_status,
      processingType: data.source.processing_type ?? '',
      learnMode: data.source.learn_mode ?? '',
      editorialNote: data.source.editorial_note,
      occluded: !!data.source.occluded,
    });
  }, [data]);

  useEffect(() => {
    if (!data) return;
    const next: typeof optionEdits = {};
    for (const option of data.options) {
      next[option.id] = {
        judgement: option.content_judgement ?? 'not_assessed',
        reason: option.reason_code ?? 'unresolved',
        evidence: option.evidence ?? '',
        fix: option.minimal_fix ?? '',
        scope: option.scope_note ?? '',
      };
    }
    setOptionEdits(next);
  }, [data]);

  async function saveOption(optionId: number) {
    const edit = optionEdits[optionId];
    if (!edit) return;
    await api.put(`/options/${optionId}/analysis`, {
      contentJudgement: edit.judgement,
      reasonCode: edit.reason,
      evidence: edit.evidence,
      minimalFix: edit.fix,
      scopeNote: edit.scope,
    });
    setNotice('选项分析已保存');
    await reload();
  }

  const analysisPage = useMemo(
    () => data?.fragments.find((f) => f.role === 'analysis')?.pdf_page ?? null,
    [data],
  );

  async function save() {
    setSaving(true);
    setNotice('');
    try {
      await api.patch(`/source/questions/${questionId}`, {
        stemStatus: draft.stemStatus,
        optionsStatus: draft.optionsStatus,
        answerStatus: draft.answerStatus,
        analysisStatus: draft.analysisStatus,
        guideStatus: draft.guideStatus,
        processingType: draft.processingType || undefined,
        learnMode: draft.learnMode || undefined,
        editorialNote: draft.editorialNote,
        occluded: draft.occluded,
      });
      setNotice('校对状态已保存');
      await reload();
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function addIssue() {
    if (!issueDraft.evidence.trim()) return;
    await api.post('/issues', {
      kind: 'manual',
      severity: issueDraft.severity,
      questionId,
      page: data?.source?.pdf_page_from ?? null,
      field: 'manual',
      evidence: issueDraft.evidence,
      suggestion: issueDraft.suggestion,
    });
    setIssueDraft({ evidence: '', suggestion: '', severity: 'warning' });
    await reload();
  }

  async function resolveIssue(issue: QualityIssue, status: 'resolved' | 'ignored') {
    await api.patch(`/issues/${issue.id}`, {
      status,
      resolution: resolving?.id === issue.id ? resolving.resolution : '',
    });
    setResolving(null);
    await reload();
  }

  const guide = data?.guides.find((g) => g.layer === 'assisted');

  return (
    <PageShell nav={false} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/admin/source"
            className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" strokeWidth={2} /> 题库校对台
          </Link>
          <h1 className="mt-0.5 break-words text-page font-bold tracking-tight text-foreground">
            {data ? `${data.question.paper_name} 第 ${data.question.number} 题` : '题目校对'}
          </h1>
          <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
            {data
              ? `${data.question.type === 'single' ? '单选' : '多选'} · ${data.question.exam_year ?? 2026} · ${PROOFREAD_STATUS_LABELS[data.question.proofread_status] ?? data.question.proofread_status}`
              : '来源、校对状态与问题登记'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          {data ? (
            <Button asChild variant="secondary" size="sm">
              <Link to={`/admin/questions/${data.question.id}`}>
                <ExternalLink /> 编辑题目
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {loading && !data ? <LoadingState lines={8} /> : null}
      {error ? <ErrorState error={error} onRetry={reload} /> : null}

      {data ? (
        <div className="pb-14">
          {data.issues.filter((i) => i.status === 'open').length > 0 ? (
            <div className="mt-4 border-l-2 border-destructive/40 pl-3">
              <div className="flex items-center gap-1.5 text-body font-semibold text-foreground">
                <AlertTriangle className="size-4 text-destructive" />
                {data.issues.filter((i) => i.status === 'open').length} 个待核对问题
              </div>
              {data.issues
                .filter((i) => i.status === 'open')
                .map((issue) => (
                  <p key={issue.id} className="mt-0.5 break-words text-meta leading-5 text-muted-foreground">
                    · {issue.evidence}
                    {issue.suggestion ? `（建议：${issue.suggestion}）` : ''}
                  </p>
                ))}
            </div>
          ) : null}

          <section className="mt-5 grid gap-3 sm:grid-cols-2">
            {[
              { label: '题目页', url: pageUrl('q', data.source?.pdf_page_from), page: data.source?.pdf_page_from },
              { label: '解析页', url: pageUrl('a', analysisPage), page: analysisPage },
            ].map((item) => (
              <div key={item.label} className="min-w-0">
                <div className="mb-1 flex items-center gap-1.5 text-meta tabular-nums text-muted-foreground">
                  <FileImage className="size-3.5" /> {item.label} · PDF p.{item.page ?? '?'}
                </div>
                {item.url ? (
                  <a href={item.url} target="_blank" rel="noreferrer" className="block">
                    <img
                      src={item.url}
                      alt={item.label}
                      className="h-64 w-full rounded-lg border border-border object-cover object-top"
                    />
                  </a>
                ) : (
                  <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-border text-meta text-muted-foreground">
                    无页面图
                  </div>
                )}
              </div>
            ))}
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-heading font-semibold text-foreground">校对状态</h2>
              <StatusTag danger={data.source?.stem_status === 'needs_review'}>
                题干 {PROOFREAD_STATUS_LABELS[data.source?.stem_status ?? ''] ?? '未记录'}
              </StatusTag>
              <StatusTag danger={data.source?.answer_status === 'needs_review'}>
                答案 {PROOFREAD_STATUS_LABELS[data.source?.answer_status ?? ''] ?? '未记录'}
              </StatusTag>
              {data.question.proofread_status === 'proofread' ? (
                <span className="text-meta text-success">四维已完成</span>
              ) : null}
            </div>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {(
                [
                  ['stemStatus', '题干'],
                  ['optionsStatus', '选项'],
                  ['answerStatus', '答案'],
                  ['analysisStatus', '解析'],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label}>
                  <Select value={draft[key]} onChange={(e) => setDraft((v) => ({ ...v, [key]: e.target.value }))}>
                    {[...STATUS_OPTIONS, ...(key === 'answerStatus' ? ['key_table_only'] : [])]
                      .filter((s, i, arr) => arr.indexOf(s) === i)
                      .map((s) => (
                        <option key={s} value={s}>
                          {PROOFREAD_STATUS_LABELS[s] ?? s}
                        </option>
                      ))}
                  </Select>
                </Field>
              ))}
              <Field label="加工类型">
                <Select
                  value={draft.processingType}
                  onChange={(e) => setDraft((v) => ({ ...v, processingType: e.target.value }))}
                >
                  <option value="">未标注</option>
                  {['C', 'P', 'H', 'S', 'L', 'E'].map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="学习要求">
                <Select value={draft.learnMode} onChange={(e) => setDraft((v) => ({ ...v, learnMode: e.target.value }))}>
                  <option value="">未标注</option>
                  {Object.entries(LEARN_MODE_LABELS)
                    .filter(([k]) => ['understand', 'understand_memorize', 'direct_memory'].includes(k))
                    .map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label="编辑重点" className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={draft.editorialNote}
                  onChange={(e) => setDraft((v) => ({ ...v, editorialNote: e.target.value }))}
                />
              </Field>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-meta text-muted-foreground">
                <input
                  type="checkbox"
                  checked={draft.occluded}
                  onChange={(e) => setDraft((v) => ({ ...v, occluded: e.target.checked }))}
                  className="size-4 accent-[hsl(var(--primary))]"
                />
                本页有水印/裁切遮挡
              </label>
              <Button size="sm" onClick={save} disabled={saving}>
                <Save /> {saving ? '保存中…' : '保存状态'}
              </Button>
              {notice ? <span className="text-meta text-muted-foreground">{notice}</span> : null}
            </div>
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">题干与选项</h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-body leading-7 text-foreground">{data.question.stem}</p>
            <div className="mt-2">
              {data.options.map((option) => (
                <div key={option.id} className="flex gap-2 border-b border-border py-1.5 text-label leading-6 last:border-b-0">
                  <span className="shrink-0 font-semibold text-foreground">{option.label}</span>
                  <span className="min-w-0 flex-1 break-words">{option.content}</span>
                  {option.is_correct ? <span className="shrink-0 text-meta text-success">入选</span> : null}
                </div>
              ))}
            </div>
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">答案证据</h2>
            {data.evidence ? (
              <div className="mt-2 space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="text-meta tabular-nums text-muted-foreground">
                      答案速查表（PDF p.{data.evidence.key_table_page}）
                    </div>
                    <div className="text-title font-semibold tracking-wide text-foreground">{data.evidence.key_table_value}</div>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="text-meta tabular-nums text-muted-foreground">
                      逐题答案框（PDF p.{data.evidence.box_page ?? '?'}）
                    </div>
                    <div className="text-title font-semibold tracking-wide text-foreground">{data.evidence.box_value || '未识别'}</div>
                    {data.evidence.box_raw ? (
                      <div className="break-words text-meta text-muted-foreground">OCR：{data.evidence.box_raw}</div>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-baseline gap-2 text-meta">
                  <StatusTag danger={data.evidence.status !== 'consistent'}>{data.evidence.status}</StatusTag>
                  <span className="min-w-0 break-words text-muted-foreground">{data.evidence.note}</span>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-meta text-muted-foreground">没有答案证据记录。</p>
            )}
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <div className="flex items-center gap-2">
              <h2 className="text-heading font-semibold text-foreground">原书解析</h2>
              {data.source?.occluded ? <StatusTag danger>有遮挡</StatusTag> : null}
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-body leading-7 text-foreground">
              {data.question.default_analysis}
            </p>
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">选项分析</h2>
            <p className="mb-2 mt-1 text-meta leading-5 text-muted-foreground">
              分开记录“内容对不对”和“本题选不选”。内容正确但不符题意时，理由用“范围不符 / 依据不足”，不要写成“本句错误”。
            </p>
            <div>
              {data.options.map((option) => {
                const edit = optionEdits[option.id];
                return (
                  <div key={option.id} className="border-b border-border py-2.5 text-meta leading-5 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{option.label}</span>
                      <StatusTag>{option.is_correct ? '入选' : '未入选'}</StatusTag>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{option.content}</span>
                    </div>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      <Select
                        value={edit?.judgement ?? 'not_assessed'}
                        onChange={(e) =>
                          setOptionEdits((v) => ({ ...v, [option.id]: { ...(v[option.id] ?? {}), judgement: e.target.value, reason: v[option.id]?.reason ?? 'unresolved', evidence: v[option.id]?.evidence ?? '', fix: v[option.id]?.fix ?? '', scope: v[option.id]?.scope ?? '' } }))
                        }
                      >
                        {Object.entries(CONTENT_JUDGEMENT_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                      <Select
                        value={edit?.reason ?? 'unresolved'}
                        onChange={(e) =>
                          setOptionEdits((v) => ({ ...v, [option.id]: { ...(v[option.id] ?? {}), judgement: v[option.id]?.judgement ?? 'not_assessed', reason: e.target.value, evidence: v[option.id]?.evidence ?? '', fix: v[option.id]?.fix ?? '', scope: v[option.id]?.scope ?? '' } }))
                        }
                      >
                        {Object.entries(REASON_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                    </div>
                    <Textarea
                      className="mt-1.5 min-h-9"
                      rows={2}
                      placeholder="依据：原解析或源文中的对应句"
                      value={edit?.evidence ?? ''}
                      onChange={(e) => setOptionEdits((v) => ({ ...v, [option.id]: { ...(v[option.id] ?? { judgement: 'not_assessed', reason: 'unresolved', evidence: '', fix: '', scope: '' }), evidence: e.target.value } }))}
                    />
                    <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
                      <Input
                        placeholder="最小修正（可选）"
                        value={edit?.fix ?? ''}
                        onChange={(e) => setOptionEdits((v) => ({ ...v, [option.id]: { ...(v[option.id] ?? { judgement: 'not_assessed', reason: 'unresolved', evidence: '', fix: '', scope: '' }), fix: e.target.value } }))}
                      />
                      <Input
                        placeholder="范围说明（可选）"
                        value={edit?.scope ?? ''}
                        onChange={(e) => setOptionEdits((v) => ({ ...v, [option.id]: { ...(v[option.id] ?? { judgement: 'not_assessed', reason: 'unresolved', evidence: '', fix: '', scope: '' }), scope: e.target.value } }))}
                      />
                    </div>
                    <Button size="sm" variant="secondary" className="mt-1.5" onClick={() => saveOption(option.id)}>
                      保存 {option.label} 的分析
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>

          {data.corrections.length > 0 ? (
            <section className="mt-6 border-t border-border pt-3">
              <h2 className="text-heading font-semibold text-foreground">修订记录（OCR → 校对）</h2>
              <div className="mt-1">
                {data.corrections.map((revision) => (
                  <div key={revision.id} className="border-b border-border py-2 text-meta leading-5 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums text-muted-foreground">
                      <StatusTag>{revision.field}</StatusTag>
                      <span>PDF p.{revision.page}</span>
                      <span>×{revision.count}</span>
                    </div>
                    <div className="mt-0.5 break-words">
                      <span className="text-destructive line-through">{revision.before}</span>
                      <span className="mx-1 text-muted-foreground">→</span>
                      <span className="text-success">{revision.after}</span>
                    </div>
                    <p className="break-words text-muted-foreground">{revision.reason}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">来源片段（原始 OCR 与校对稿分开）</h2>
            <div className="mt-1">
              {data.fragments.map((fragment) => (
                <details key={fragment.id} className="border-b border-border py-2 last:border-b-0">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-meta">
                    <span className="font-medium text-foreground">{fragment.role}</span>
                    <span className="tabular-nums text-muted-foreground">PDF p.{fragment.pdf_page}</span>
                    <StatusTag danger={fragment.status === 'needs_review'}>
                      {PROOFREAD_STATUS_LABELS[fragment.status] ?? fragment.status}
                    </StatusTag>
                    {fragment.occluded ? <StatusTag danger>遮挡</StatusTag> : null}
                  </summary>
                  <div className="mt-1.5 grid gap-2 text-meta leading-5 sm:grid-cols-2">
                    <div className="min-w-0 rounded-lg border border-border p-2">
                      <div className="mb-0.5 text-meta text-muted-foreground">OCR 初稿</div>
                      <p className="whitespace-pre-wrap break-words">{fragment.raw_ocr}</p>
                    </div>
                    <div className="min-w-0 rounded-lg border border-border p-2">
                      <div className="mb-0.5 text-meta text-success">当前入库文本</div>
                      <p className="whitespace-pre-wrap break-words">{fragment.corrected_text}</p>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">语义标注</h2>
            <div className="mt-1">
              {data.guides.length === 0 ? (
                <p className="text-meta text-muted-foreground">还没有辅助讲解。</p>
              ) : null}
              {data.guides.map((g) => (
                <div key={g.id} className="border-b border-border py-2 text-meta leading-5 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusTag>{g.layer === 'assisted' ? '辅助讲解' : '我的讲解'}</StatusTag>
                    <span className="tabular-nums text-muted-foreground">
                      v{g.version} · {g.status === 'reviewed' ? '已审阅' : '草稿'}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-foreground">{g.content}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-meta text-muted-foreground">
              标注在
              <Link className="mx-1 font-medium text-primary hover:underline" to={`/admin/questions/${data.question.id}`}>
                题目编辑页
              </Link>
              查看和修改；此处只展示校对状态与来源。
            </p>
          </section>

          <section className="mt-6 border-t border-border pt-3">
            <h2 className="text-heading font-semibold text-foreground">待核对问题</h2>
            {data.issues.length === 0 ? (
              <p className="mt-2 text-meta text-muted-foreground">本题没有登记问题。</p>
            ) : (
              <div className="mt-1">
                {data.issues.map((issue) => (
                  <div key={issue.id} className="border-b border-border py-2 text-meta leading-5 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusTag danger={issue.severity === 'error'}>
                        {issue.kind}
                      </StatusTag>
                      {issue.page ? <span className="tabular-nums text-muted-foreground">PDF p.{issue.page}</span> : null}
                      <span className="ml-auto text-muted-foreground">
                        {issue.status === 'open' ? '待核对' : issue.status === 'resolved' ? '已解决' : '已忽略'}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-foreground">{issue.evidence}</p>
                    {issue.suggestion ? <p className="break-words text-muted-foreground">建议：{issue.suggestion}</p> : null}
                    {issue.status === 'open' ? (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <input
                          className="h-9 min-w-40 flex-1 rounded-lg border border-border bg-card px-2 text-meta"
                          placeholder="解决说明（可选）"
                          value={resolving?.id === issue.id ? resolving.resolution : ''}
                          onChange={(e) =>
                            setResolving({ id: issue.id, resolution: e.target.value })
                          }
                        />
                        <Button size="sm" variant="secondary" onClick={() => resolveIssue(issue, 'resolved')}>
                          <Check /> 已解决
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => resolveIssue(issue, 'ignored')}>
                          <X /> 忽略
                        </Button>
                      </div>
                    ) : issue.resolution ? (
                      <p className="break-words text-meta text-muted-foreground">处理：{issue.resolution}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 space-y-1.5 border-t border-border pt-2.5">
              <div className="text-meta font-semibold text-foreground">登记新问题</div>
              <Textarea
                rows={2}
                placeholder="客观描述看到的现象与定位，例如：选项 C 的“不平衡性”被 OCR 成“不平術性”，源图 Q23。"
                value={issueDraft.evidence}
                onChange={(e) => setIssueDraft((v) => ({ ...v, evidence: e.target.value }))}
              />
              <Textarea
                rows={2}
                placeholder="建议怎么处理；不确定就写“待核对”，不要猜补。"
                value={issueDraft.suggestion}
                onChange={(e) => setIssueDraft((v) => ({ ...v, suggestion: e.target.value }))}
              />
              <div className="flex items-center gap-2">
                <Select
                  value={issueDraft.severity}
                  onChange={(e) => setIssueDraft((v) => ({ ...v, severity: e.target.value }))}
                  className="w-28"
                >
                  <option value="warning">提示</option>
                  <option value="error">严重</option>
                  <option value="info">记录</option>
                </Select>
                <Button size="sm" variant="secondary" onClick={addIssue} disabled={!issueDraft.evidence.trim()}>
                  登记
                </Button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </PageShell>
  );
}
