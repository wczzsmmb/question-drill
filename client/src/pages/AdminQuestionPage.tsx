import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useAsync } from '../api/hooks';
import { PageHeader, PageShell } from '../components/Layout';
import { AnalysisText, type TextSelection } from '../components/AnalysisText';
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  Select,
  Textarea,
} from '../components/ui';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { fmtDateTime } from '../lib/format';
import {
  CARD_TYPE_LABELS,
  CONTENT_TYPE_LABELS,
  LEARN_MODE_LABELS,
  PROCESSING_TYPE_LABELS,
  PROOFREAD_STATUS_LABELS,
  SEMANTIC_ROLES,
  SEMANTIC_ROLE_LABELS,
  STUDY_REQUIREMENT_LABELS,
  type AdminQuestion,
  type Annotation,
  type CardDraft,
  type CardType,
  type KnowledgePoint,
  type PaperDetail,
} from '../types';
import { IconEdit, IconPlus, IconTag, IconTrash } from '../components/icons';

interface OptionForm {
  id?: number;
  content: string;
  isCorrect: boolean;
}

interface QuestionData {
  kps: KnowledgePoint[];
  question: AdminQuestion | null;
  paper: PaperDetail['paper'] | null;
  collection: PaperDetail['collection'] | null;
}

const ROLE_COLOR: Record<string, string> = {
  core: 'yellow',
  reasoning: 'blue',
  boundary: 'teal',
  distinction: 'rose',
  fact: 'violet',
  background: 'gray',
};

function SrcTag({ children, ok }: { children: ReactNode; ok: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap rounded border px-1.5 text-meta',
        ok ? 'border-success/30 text-success' : 'border-border text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

const COLORS: { value: string; label: string; className: string }[] = [
  { value: 'blue', label: '蓝色', className: 'bg-blue-100' },
  { value: 'green', label: '绿色', className: 'bg-emerald-100' },
  { value: 'rose', label: '玫红', className: 'bg-rose-100' },
  { value: 'violet', label: '紫色', className: 'bg-violet-100' },
];

export default function AdminQuestionPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = id === 'new';
  const questionId = isNew ? null : Number(id);
  const paperId = Number(searchParams.get('paperId'));
  const navigate = useNavigate();
  const { show } = useToast();

  const { data, setData, loading, error, reload } = useAsync<QuestionData>(async () => {
    const kps = await api.get<KnowledgePoint[]>('/knowledge-points');
    if (isNew) {
      const paper = await api.get<PaperDetail>(`/papers/${paperId}`);
      return { kps, question: null, paper: paper.paper, collection: paper.collection };
    }
    const question = await api.get<AdminQuestion>(`/questions/${questionId}`);
    return { kps, question, paper: null, collection: null };
  }, [id, paperId]);

  const [number, setNumber] = useState('');
  const [type, setType] = useState<'single' | 'multi'>('single');
  const [stem, setStem] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [score, setScore] = useState(1);
  const [allowShuffle, setAllowShuffle] = useState(true);
  const [defaultAnalysis, setDefaultAnalysis] = useState('');
  const [studyRequirement, setStudyRequirement] = useState('');
  const [contentType, setContentType] = useState('');
  const [tags, setTags] = useState('');
  const [options, setOptions] = useState<OptionForm[]>([
    { content: '', isCorrect: true },
    { content: '', isCorrect: false },
    { content: '', isCorrect: false },
    { content: '', isCorrect: false },
  ]);
  const [kpIds, setKpIds] = useState<number[]>([]);
  const [personalContent, setPersonalContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [defaultOpen, setDefaultOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [personalSaving, setPersonalSaving] = useState(false);

  const [sourceTab, setSourceTab] = useState<'personal' | 'default' | 'stem'>('default');
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const [sentenceMode, setSentenceMode] = useState(false);
  const [annotationModal, setAnnotationModal] = useState<{ mode: 'create' | 'edit'; annotation?: Annotation } | null>(null);
  const [note, setNote] = useState('');
  const [color, setColor] = useState('blue');
  const [annotationType, setAnnotationType] = useState('knowledge');
  const [annotationRole, setAnnotationRole] = useState('core');
  const [annotationReason, setAnnotationReason] = useState('');
  const [annotationPriority, setAnnotationPriority] = useState('primary');
  const [annotationLearnMode, setAnnotationLearnMode] = useState('understand');
  const [annotationRequirement, setAnnotationRequirement] = useState('');
  const [annotationTags, setAnnotationTags] = useState('');
  const [annotationSaving, setAnnotationSaving] = useState(false);
  const [deleteAnnotationId, setDeleteAnnotationId] = useState<number | null>(null);
  const [cardType, setCardType] = useState<CardType>('qa');
  const [cardBusy, setCardBusy] = useState(false);
  const [guideDraft, setGuideDraft] = useState('');
  const [guideSaving, setGuideSaving] = useState(false);
  const initRef = useRef('');

  const question = data?.question ?? null;
  const annotations = question?.annotations ?? [];
  const currentText =
    sourceTab === 'personal'
      ? question?.personalAnalysis?.content ?? ''
      : sourceTab === 'default'
        ? question?.default_analysis ?? ''
        : question?.stem ?? '';
  const currentAnnotations = annotations.filter((a) => a.source === sourceTab);

  useEffect(() => {
    if (!data) return;
    const key = data.question ? `q${data.question.id}` : `p${paperId}`;
    if (initRef.current === key) return;
    initRef.current = key;
    if (data.question) {
      const q = data.question;
      setNumber(String(q.number));
      setType(q.type);
      setStem(q.stem);
      setImageUrl(q.image_url ?? '');
      setScore(q.score);
      setAllowShuffle(q.allow_option_shuffle);
      setDefaultAnalysis(q.default_analysis);
      setStudyRequirement(q.study_requirement ?? '');
      setContentType(q.content_type ?? '');
      setTags(q.tags.join(', '));
      setOptions(
        q.options.map((o) => ({ id: o.id, content: o.content, isCorrect: o.is_correct })),
      );
      setKpIds(q.knowledgePoints.map((k) => k.id));
      setPersonalContent(q.personalAnalysis?.content ?? '');
      setSourceTab(q.personalAnalysis ? 'personal' : 'default');
      const personalGuide = q.guides?.find((g) => g.layer === 'personal');
      const assistedGuide = q.guides?.find((g) => g.layer === 'assisted');
      setGuideDraft(personalGuide?.content ?? assistedGuide?.content ?? '');
    }
  }, [data, paperId]);

  useEffect(() => {
    setSelection(null);
  }, [sourceTab]);

  function updateQuestion(next: AdminQuestion) {
    setData((prev) => (prev ? { ...prev, question: next } : prev));
  }

  function updateAnnotations(fn: (list: Annotation[]) => Annotation[]) {
    setData((prev) => {
      if (!prev?.question) return prev;
      return { ...prev, question: { ...prev.question, annotations: fn(prev.question.annotations) } };
    });
  }

  function patchOption(index: number, patch: Partial<OptionForm>) {
    setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function toggleCorrect(index: number, checked: boolean) {
    setOptions((prev) =>
      prev.map((item, i) => {
        if (type === 'single') return { ...item, isCorrect: i === index ? checked : false };
        return i === index ? { ...item, isCorrect: checked } : item;
      }),
    );
  }

  function changeType(next: 'single' | 'multi') {
    setType(next);
    if (next === 'single') {
      let found = false;
      setOptions((prev) =>
        prev.map((item) => {
          if (item.isCorrect && !found) {
            found = true;
            return item;
          }
          return { ...item, isCorrect: false };
        }),
      );
      if (question === null) setScore(1);
    } else if (question === null) {
      setScore(2);
    }
  }

  async function uploadImage(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      const result = await api.upload(file);
      setImageUrl(result.url);
      show('图片已上传，保存题目后生效', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  }

  async function saveQuestion() {
    setSaving(true);
    try {
      const payload = {
        number: number ? Number(number) : undefined,
        type,
        stem,
        imageUrl: imageUrl || null,
        score: Number(score),
        allowOptionShuffle: allowShuffle,
        defaultAnalysis,
        studyRequirement: studyRequirement || null,
        contentType: contentType || null,
        tags: tags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        options: options.map((o) => ({ id: o.id, content: o.content, isCorrect: o.isCorrect })),
        knowledgePointIds: kpIds,
      };
      if (isNew) {
        const created = await api.post<AdminQuestion>(`/papers/${paperId}/questions`, payload);
        show('题目已创建', 'success');
        navigate(`/admin/questions/${created.id}`, { replace: true });
      } else {
        const result = await api.patch<{ version: number; question: AdminQuestion }>(
          `/questions/${questionId}`,
          payload,
        );
        updateQuestion(result.question);
        show(`已保存，题目版本 v${result.version}`, 'success');
      }
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function savePersonal() {
    if (!question) return;
    setPersonalSaving(true);
    try {
      const result = await api.post<{ question: AdminQuestion }>(`/questions/${question.id}/analysis`, {
        content: personalContent,
      });
      updateQuestion(result.question);
      show('个人解析已保存，默认解析未被覆盖', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setPersonalSaving(false);
    }
  }

  async function restoreDefault() {
    if (!question) return;
    try {
      const result = await api.post<{ question: AdminQuestion }>(`/questions/${question.id}/analysis/restore`);
      updateQuestion(result.question);
      setPersonalContent('');
      setSourceTab('default');
      setRestoreOpen(false);
      show('已恢复默认解析，个人修改历史仍保留', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function deleteQuestion() {
    if (!question) return;
    try {
      await api.del(`/questions/${question.id}`);
      show('题目已删除', 'success');
      navigate(`/admin/papers/${question.paper.id}`, { replace: true });
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setDeleteOpen(false);
    }
  }

  function openAnnotationFromSelection() {
    if (!selection) return;
    setNote('');
    setColor('blue');
    setAnnotationType('knowledge');
    setAnnotationRequirement('');
    setAnnotationTags('');
    setAnnotationModal({ mode: 'create' });
  }

  function openAnnotationEdit(annotation: Annotation) {
    setSelection(null);
    setNote(annotation.note);
    setColor(annotation.color);
    setAnnotationType(annotation.content_type);
    setAnnotationRole(annotation.role ?? 'core');
    setAnnotationReason(annotation.reason ?? '');
    setAnnotationPriority(annotation.priority ?? 'primary');
    setAnnotationLearnMode(annotation.learn_mode ?? 'understand');
    setAnnotationRequirement(annotation.study_requirement ?? '');
    setAnnotationTags(annotation.tags.join(', '));
    setAnnotationModal({ mode: 'edit', annotation });
  }

  async function quickAnnotate(style: 'blue' | 'bold') {
    if (!question || !selection) return;
    try {
      const created = await api.post<Annotation>(`/questions/${question.id}/annotations`, {
        source: sourceTab,
        blockId: selection.blockId,
        startOffset: selection.start,
        endOffset: selection.end,
        quote: selection.quote,
        color: style,
        note: '',
        contentType: 'knowledge',
        studyRequirement: null,
        tags: [],
      });
      updateAnnotations((list) => [...list, created]);
      setSelection(null);
      show(style === 'bold' ? '已加粗' : '已高亮', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function saveAnnotation() {
    if (!question) return;
    setAnnotationSaving(true);
    try {
      if (annotationModal?.mode === 'edit' && annotationModal.annotation) {
        const updated = await api.patch<Annotation>(`/annotations/${annotationModal.annotation.id}`, {
          note,
          color,
          contentType: annotationType,
          role: annotationRole,
          reason: annotationReason,
          priority: annotationPriority,
          learnMode: annotationLearnMode,
          studyRequirement: annotationRequirement || null,
          tags: annotationTags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
        });
        updateAnnotations((list) => list.map((item) => (item.id === updated.id ? updated : item)));
        show('标注已更新', 'success');
      } else if (selection) {
        const created = await api.post<Annotation>(`/questions/${question.id}/annotations`, {
          source: sourceTab,
          blockId: selection.blockId,
          startOffset: selection.start,
          endOffset: selection.end,
          quote: selection.quote,
          note,
          color,
          contentType: annotationType,
          role: annotationRole,
          reason: annotationReason,
          priority: annotationPriority,
          learnMode: annotationLearnMode,
          studyRequirement: annotationRequirement || null,
          tags: annotationTags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
        });
        updateAnnotations((list) => [...list, created]);
        show('标注已添加', 'success');
        setSelection(null);
      }
      setAnnotationModal(null);
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setAnnotationSaving(false);
    }
  }

  async function refreshAnnotation(annotation: Annotation) {
    try {
      const updated = await api.post<Annotation>(`/annotations/${annotation.id}/refresh`);
      updateAnnotations((list) => list.map((item) => (item.id === updated.id ? updated : item)));
      show(updated.status === 'active' ? '已重新匹配到原文' : '仍未匹配，请检查原文后重新标注', updated.status === 'active' ? 'success' : 'error');
    } catch (err) {
      show((err as Error).message, 'error');
    }
  }

  async function removeAnnotation() {
    if (deleteAnnotationId === null) return;
    try {
      await api.del(`/annotations/${deleteAnnotationId}`);
      updateAnnotations((list) => list.filter((item) => item.id !== deleteAnnotationId));
      show('标注已删除', 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setDeleteAnnotationId(null);
    }
  }

  async function generateCard(quote: string, annotationId?: number) {
    if (!question) return;
    setCardBusy(true);
    try {
      const draft = await api.post<CardDraft>('/cards/draft', {
        questionId: question.id,
        quote,
        type: cardType,
        annotationId,
      });
      sessionStorage.setItem(
        'kaoyan.cardDraft',
        JSON.stringify({
          ...draft,
          quote,
          questionTitle: `${question.paper.fullName}·第${question.number}题`,
        }),
      );
      navigate('/cards/new');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setCardBusy(false);
    }
  }

  const sentenceOptions = useMemo(() => {
    if (!sentenceMode) return [];
    const blocks = currentText.split('\n');
    const result: { blockId: string; start: number; end: number; quote: string }[] = [];
    blocks.forEach((block, blockIndex) => {
      const regex = /[^。；！？\n]+[。；！？]?/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(block))) {
        const text = match[0];
        if (!text.trim()) continue;
        const start = match.index;
        result.push({ blockId: `p${blockIndex}`, start, end: start + text.length, quote: text });
      }
    });
    return result;
  }, [sentenceMode, currentText]);

  const backLink = question ? `/admin/papers/${question.paper.id}` : `/admin/papers/${paperId}`;
  const title = isNew ? '新建题目' : `编辑第 ${question?.number ?? ''} 题`;
  const paperTitle = question?.paper.fullName ?? data?.paper?.full_name;

  if (loading) {
    return (
      <PageShell nav={false}>
        <PageHeader title={title} back={backLink} />
        <LoadingState lines={8} />
      </PageShell>
    );
  }
  if (error) {
    return (
      <PageShell nav={false}>
        <PageHeader title={title} back={backLink} />
        <ErrorState error={error} onRetry={reload} />
      </PageShell>
    );
  }

  return (
    <PageShell nav={false} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={backLink}
            className="inline-flex items-center gap-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" strokeWidth={2} /> 题目列表
          </Link>
          <h1 className="mt-0.5 text-page font-bold tracking-tight text-foreground">{title}</h1>
          {paperTitle ? <p className="mt-0.5 break-words text-label text-muted-foreground">{paperTitle}</p> : null}
        </div>
        {question ? (
          <Button asChild variant="secondary" size="sm" className="mt-1 shrink-0">
            <Link to={`/papers/${question.paper.id}`}>试卷页</Link>
          </Button>
        ) : null}
      </div>

      <div className="pb-8">
        <section className="mt-5 border-t border-border pt-3">
          <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
            <h2 className="text-heading font-semibold text-foreground">题目信息</h2>
            <span className="text-meta tabular-nums text-muted-foreground">
              {isNew ? '新建' : `v${question?.current_version ?? ''}`}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <Field label="题号" hint={isNew ? '留空自动排到卷末' : undefined}>
              <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="自动" inputMode="numeric" />
            </Field>
            <Field label="题型">
              <Select value={type} onChange={(e) => changeType(e.target.value as 'single' | 'multi')}>
                <option value="single">单选</option>
                <option value="multi">多选</option>
              </Select>
            </Field>
            <Field label="分值">
              <Input type="number" min={0.5} step={0.5} value={score} onChange={(e) => setScore(Number(e.target.value))} />
            </Field>
          </div>

          <Field label="题干" required className="mt-3">
            <Textarea rows={4} value={stem} onChange={(e) => setStem(e.target.value)} placeholder="输入完整题干，可包含多段文字" />
          </Field>

          <div className="mt-3">
            <span className="block text-meta font-medium text-muted-foreground">配图（可选）</span>
            {imageUrl ? (
              <div className="mt-1 space-y-2">
                <img src={imageUrl} alt="题目配图" className="max-h-52 rounded-lg border border-border bg-card object-contain" />
                <div className="flex items-center gap-2">
                  <label className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-card px-3.5 text-label font-medium text-foreground transition-colors hover:bg-muted">
                    更换图片
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => void uploadImage(e.target.files?.[0] ?? null)} />
                  </label>
                  <Button size="sm" variant="ghost" onClick={() => setImageUrl('')}>
                    移除
                  </Button>
                </div>
              </div>
            ) : (
              <label className="mt-1 inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-card px-3.5 text-label font-medium text-foreground transition-colors hover:bg-muted">
                {uploading ? '上传中…' : '上传图片'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void uploadImage(e.target.files?.[0] ?? null)} />
              </label>
            )}
            <p className="mt-1 text-meta text-muted-foreground">图片会保存到数据目录附件区，备份时会一起打包。</p>
          </div>

          <div className="mt-3 flex items-start gap-2 border-t border-border pt-2.5">
            <input
              id="allow-shuffle"
              type="checkbox"
              checked={allowShuffle}
              onChange={(e) => setAllowShuffle(e.target.checked)}
              className="mt-0.5 size-4 accent-[hsl(var(--primary))]"
            />
            <label htmlFor="allow-shuffle" className="text-meta leading-5 text-foreground">
              允许随机选项顺序
              <span className="ml-1 text-muted-foreground">题干含“上述 A、B 两项”等位置依赖时应关闭</span>
            </label>
          </div>
        </section>

        <section className="mt-6 border-t border-border pt-3">
          <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
            <h2 className="text-heading font-semibold text-foreground">选项与答案</h2>
            <Button size="sm" variant="secondary" onClick={() => setOptions((prev) => [...prev, { content: '', isCorrect: false }])}>
              <IconPlus size={13} /> 添加选项
            </Button>
          </div>
          <p className="mt-2 text-meta leading-5 text-muted-foreground">
            单选必须且只能有一个正确选项；多选至少两个。判分按选项 ID 集合，完全一致才得分。
          </p>
          <div>
            {options.map((option, index) => (
              <div key={index} className="border-b border-border py-2.5 last:border-b-0">
                <div className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-meta font-semibold tabular-nums text-muted-foreground">
                    {String.fromCharCode(65 + index)}
                  </span>
                  <label className="flex items-center gap-1.5 text-meta text-muted-foreground">
                    <input
                      type={type === 'single' ? 'radio' : 'checkbox'}
                      name="correct-option"
                      checked={option.isCorrect}
                      onChange={(e) => toggleCorrect(index, e.target.checked)}
                      className="size-4 accent-[hsl(var(--primary))]"
                    />
                    正确答案
                  </label>
                  {options.length > 2 && (
                    <button
                      type="button"
                      aria-label="删除选项"
                      onClick={() => setOptions((prev) => prev.filter((_, i) => i !== index))}
                      className="ml-auto rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                    >
                      <IconTrash size={14} />
                    </button>
                  )}
                </div>
                <Textarea
                  rows={2}
                  value={option.content}
                  onChange={(e) => patchOption(index, { content: e.target.value })}
                  placeholder={`选项 ${String.fromCharCode(65 + index)} 的内容`}
                  className="mt-2 !py-2 !text-label"
                />
              </div>
            ))}
          </div>
        </section>

        <section className="mt-6 border-t border-border pt-3">
          <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
            <h2 className="text-heading font-semibold text-foreground">默认解析</h2>
            <span className="text-meta text-muted-foreground">题库原文</span>
          </div>
          <Textarea
            rows={7}
            className="mt-3"
            value={defaultAnalysis}
            onChange={(e) => setDefaultAnalysis(e.target.value)}
            placeholder="题库默认解析。个人编辑会在下方单独保存，不会覆盖这里。"
          />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Field label="学习要求">
              <Select value={studyRequirement} onChange={(e) => setStudyRequirement(e.target.value)}>
                <option value="">未设置</option>
                {Object.entries(STUDY_REQUIREMENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </Field>
            <Field label="内容类型">
              <Select value={contentType} onChange={(e) => setContentType(e.target.value)}>
                <option value="">未设置</option>
                {Object.entries(CONTENT_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="自定义标签" hint="用逗号分隔，例如：易混、高频、选择题" className="mt-3">
            <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="标签1, 标签2" />
          </Field>
          <div className="mt-3">
            <span className="text-meta font-medium text-muted-foreground">关联考点</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(data?.kps ?? []).map((kp) => {
                const checked = kpIds.includes(kp.id);
                return (
                  <button
                    key={kp.id}
                    type="button"
                    onClick={() => setKpIds((prev) => (checked ? prev.filter((x) => x !== kp.id) : [...prev, kp.id]))}
                    className={cn(
                      'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-meta transition-colors',
                      checked
                        ? 'border-foreground/25 bg-muted font-medium text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {checked && '✓ '}
                    {kp.name}
                  </button>
                );
              })}
              {(data?.kps ?? []).length === 0 && (
                <span className="text-meta text-muted-foreground">还没有考点，可先到题库管理新建。</span>
              )}
            </div>
          </div>
        </section>

        <div className="sticky bottom-0 z-10 -mx-1 flex gap-2 border-t border-border bg-background/95 px-1 py-2.5 backdrop-blur">
          <Link
            to={backLink}
            className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-border bg-card px-3.5 text-label font-medium text-foreground transition-colors hover:bg-muted"
          >
            取消
          </Link>
          <Button className="flex-[2]" onClick={() => void saveQuestion()} loading={saving}>
            {isNew ? '创建题目' : '保存题目'}
          </Button>
          {question && (
            <Button variant="danger" aria-label="删除题目" onClick={() => setDeleteOpen(true)}>
              <IconTrash size={14} />
            </Button>
          )}
        </div>

        {question && (
          <>
            <section className="mt-6 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-heading font-semibold text-foreground">个人解析与标注</h2>
                <span className="rounded border border-border px-1.5 text-meta text-muted-foreground">个人版</span>
                <span className="text-meta tabular-nums text-muted-foreground">
                  {question.personalAnalysis
                    ? `v${question.personalAnalysis.version} · ${fmtDateTime(question.personalAnalysis.updatedAt)}`
                    : '尚未创建，默认解析保持原样'}
                </span>
              </div>
              <p className="mt-1 text-meta leading-5 text-muted-foreground">
                个人解析独立保存，不会覆盖默认解析；修改默认答案或解析不会改变历史得分。
              </p>
              <Textarea
                rows={6}
                className="mt-2"
                value={personalContent}
                onChange={(e) => setPersonalContent(e.target.value)}
                placeholder="可以在默认解析基础上补充自己的理解。留空并保存会创建一个空的个人版本。"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void savePersonal()} loading={personalSaving} disabled={!personalContent.trim()}>
                  保存个人解析
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDefaultOpen(true)}>查看默认原文</Button>
                <Button size="sm" variant="secondary" onClick={() => setHistoryOpen(true)}>修改历史</Button>
                {question.personalAnalysis && (
                  <Button size="sm" variant="danger" onClick={() => setRestoreOpen(true)}>恢复默认解析</Button>
                )}
              </div>
            </section>

            <section className="mt-6 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-heading font-semibold text-foreground">高亮与批注</h2>
                <span className="ml-auto text-meta text-muted-foreground">选中文字后添加高亮、批注，或生成背诵卡</span>
              </div>

              <div className="mt-2 flex gap-5 border-b border-border">
                {(
                  [
                    ['stem', '题干'],
                    ['default', '默认解析'],
                    ['personal', '我的解析'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={value === 'personal' && !question.personalAnalysis}
                    onClick={() => {
                      setSourceTab(value);
                      setSelection(null);
                    }}
                    className={cn(
                      'relative -mb-px shrink-0 whitespace-nowrap pb-2 text-body transition-colors disabled:opacity-40',
                      sourceTab === value ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                    {sourceTab === value ? (
                      <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-sm bg-primary" />
                    ) : null}
                  </button>
                ))}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-meta text-muted-foreground">逐句选择对手机更友好。</span>
                <button
                  type="button"
                  onClick={() => setSentenceMode((v) => !v)}
                  className={cn(
                    'inline-flex h-8 items-center rounded-lg border px-2.5 text-meta transition-colors',
                    sentenceMode
                      ? 'border-foreground/25 bg-muted font-medium text-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  逐句选择
                </button>
              </div>

              {currentText.trim() ? (
                <>
                  {!sentenceMode && (
                    <div className="mt-2 rounded-lg border border-border bg-background px-3 py-2">
                      <AnalysisText
                        text={currentText}
                        source={sourceTab}
                        annotations={currentAnnotations}
                        onSelect={setSelection}
                        onAnnotationClick={openAnnotationEdit}
                      />
                    </div>
                  )}
                  {sentenceMode && (
                    <div className="mt-2 flex flex-wrap gap-1 rounded-lg border border-border bg-background p-2">
                      {sentenceOptions.map((sentence, index) => {
                        const active =
                          selection?.blockId === sentence.blockId &&
                          selection.start === sentence.start &&
                          selection.end === sentence.end;
                        return (
                          <button
                            key={`${sentence.blockId}-${index}`}
                            type="button"
                            data-sentence
                            onClick={() => setSelection({ ...sentence, rect: new DOMRect() })}
                            className={cn(
                              'max-w-full rounded border px-1.5 py-1 text-left text-meta leading-5',
                              active ? 'border-foreground/25 bg-muted text-foreground' : 'border-transparent hover:bg-muted',
                            )}
                          >
                            {sentence.quote.trim()}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {currentAnnotations.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {currentAnnotations.map((annotation) => (
                        <button
                          key={annotation.id}
                          type="button"
                          onClick={() => openAnnotationEdit(annotation)}
                          className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-left text-meta text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <span className={cn('size-2 rounded-full', `annotation-${annotation.color}`)} />
                          {annotation.status === 'orphan' ? '待处理：' : ''}
                          {annotation.quote.slice(0, 18)}
                          {annotation.quote.length > 18 ? '…' : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-2 border-l-2 border-border pl-3 text-meta text-muted-foreground">
                  {sourceTab === 'personal' ? '还没有个人解析，先在上方编辑并保存。' : '当前来源没有文字。'}
                </p>
              )}

              {selection && (
                <div className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card/97 px-3 py-2.5 backdrop-blur">
                  <div className="mx-auto max-w-reading">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-meta text-muted-foreground">“{selection.quote}”</span>
                      <button type="button" onClick={() => setSelection(null)} className="text-meta text-muted-foreground">
                        取消
                      </button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="secondary" onClick={() => void quickAnnotate('bold')}>
                        加粗
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void quickAnnotate('blue')}>
                        高亮
                      </Button>
                      <Button size="sm" onClick={openAnnotationFromSelection}>批注</Button>
                      <span className="mx-0.5 h-4 border-l border-border" />
                      <Select value={cardType} onChange={(e) => setCardType(e.target.value as CardType)} className="!h-8 !w-auto !py-1.5 !text-meta">
                        {Object.entries(CARD_TYPE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                      <Button size="sm" variant="secondary" onClick={() => void generateCard(selection.quote)} loading={cardBusy}>
                        制作卡片
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {question.source && (
              <section className="mt-6 border-t border-border pt-3">
                <h2 className="text-heading font-semibold text-foreground">来源与校对状态</h2>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <SrcTag ok={question.source.stem_status === 'proofread'}>
                    题干 {PROOFREAD_STATUS_LABELS[question.source.stem_status] ?? question.source.stem_status}
                  </SrcTag>
                  <SrcTag ok={question.source.options_status === 'proofread'}>
                    选项 {PROOFREAD_STATUS_LABELS[question.source.options_status] ?? question.source.options_status}
                  </SrcTag>
                  <SrcTag ok={question.source.answer_status === 'cross_checked'}>
                    答案 {PROOFREAD_STATUS_LABELS[question.source.answer_status] ?? question.source.answer_status}
                  </SrcTag>
                  <SrcTag ok={question.source.analysis_status === 'proofread'}>
                    解析 {PROOFREAD_STATUS_LABELS[question.source.analysis_status] ?? question.source.analysis_status}
                  </SrcTag>
                  {question.source.processing_type && (
                    <SrcTag ok={false}>
                      {question.source.processing_type} {PROCESSING_TYPE_LABELS[question.source.processing_type] ?? ''}
                    </SrcTag>
                  )}
                  {question.source.learn_mode && (
                    <SrcTag ok={false}>{LEARN_MODE_LABELS[question.source.learn_mode] ?? question.source.learn_mode}</SrcTag>
                  )}
                  {!!question.source.occluded && <SrcTag ok={false}>本页有遮挡</SrcTag>}
                </div>
                <p className="mt-1.5 text-meta leading-5 tabular-nums text-muted-foreground">
                  {question.exam_year ?? 2026} 原题 · PDF 第 {question.source.pdf_page_from ?? '?'}–{question.source.pdf_page_to ?? '?'} 页
                  {question.source.editorial_note ? ` · 编辑重点：${question.source.editorial_note}` : ''}
                </p>
                {question.answerEvidence && (
                  <p className="mt-1 break-words text-meta tabular-nums text-muted-foreground">
                    速查表 {question.answerEvidence.key_table_value}（p.{question.answerEvidence.key_table_page}）
                    {" · "}逐题答案框 {question.answerEvidence.box_value || '未识别'}
                    {" · "}{question.answerEvidence.note}
                  </p>
                )}
                {question.corrections.length > 0 && (
                  <details className="mt-2 border-t border-border pt-2">
                    <summary className="cursor-pointer text-meta text-muted-foreground">
                      OCR 修订记录 {question.corrections.length} 条
                    </summary>
                    <div className="mt-1 border-l border-border pl-3">
                      {question.corrections.map((revision) => (
                        <div key={revision.id} className="text-meta leading-5">
                          <span className="text-destructive line-through">{revision.before}</span>
                          <span className="mx-1 text-muted-foreground">→</span>
                          <span className="text-success">{revision.after}</span>
                          <span className="ml-1 tabular-nums text-muted-foreground">
                            （{revision.field} · p.{revision.page} · {revision.reason}）
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                <div className="mt-2 flex flex-wrap gap-4 text-meta">
                  <Link to={`/admin/source/${question.id}`} className="font-medium text-primary transition-opacity hover:opacity-80">
                    打开校对台页面
                  </Link>
                  <Link to="/review" className="font-medium text-primary transition-opacity hover:opacity-80">
                    待核对清单
                  </Link>
                </div>
              </section>
            )}

            <section className="mt-6 border-t border-border pt-3">
              <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
                <h2 className="text-heading font-semibold text-foreground">辅助讲解</h2>
                <span className="text-meta text-muted-foreground">
                  {question.guides?.find((g) => g.layer === 'assisted')?.status === 'draft' ? '辅助草稿：未审阅' : ''}
                </span>
              </div>
              <p className="mt-2 text-meta leading-5 text-muted-foreground">
                辅助讲解与“原书解析”分开保存。下面写入的是“我的讲解”层，不覆盖原书，也不覆盖已生成的辅助草稿。
              </p>
              <Textarea
                rows={8}
                className="mt-2"
                value={guideDraft}
                onChange={(e) => setGuideDraft(e.target.value)}
                placeholder={'## 考查点\n## 判断依据\n## 理解过程\n## 易混辨析\n## 记忆目标'}
              />
              <div className="mt-2 flex items-center gap-2">
                <Button
                  size="sm"
                  loading={guideSaving}
                  onClick={async () => {
                    if (!question) return;
                    if (!guideDraft.trim()) {
                      show('讲解内容不能为空', 'error');
                      return;
                    }
                    setGuideSaving(true);
                    try {
                      await api.put(`/questions/${question.id}/guides`, { layer: 'personal', content: guideDraft, status: 'draft' });
                      show('我的讲解已保存', 'success');
                      await reload();
                    } catch (err) {
                      show((err as Error).message, 'error');
                    } finally {
                      setGuideSaving(false);
                    }
                  }}
                >
                  保存我的讲解
                </Button>
              </div>
            </section>

            <section className="mt-6 border-t border-border pt-3">
              <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
                <h2 className="text-heading font-semibold text-foreground">个人标注与分类</h2>
                <span className="text-body tabular-nums text-muted-foreground">{annotations.length} 条</span>
              </div>
              {annotations.length === 0 && <p className="mt-2 text-meta text-muted-foreground">还没有标注。</p>}
              <div>
                {annotations.map((annotation) => (
                  <div key={annotation.id} className="border-b border-border py-2.5 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SrcTag ok={false}>
                        {annotation.source === 'personal' ? '我的解析' : annotation.source === 'default' ? '默认解析' : '题干'}
                      </SrcTag>
                      <SrcTag ok={false}>
                        {SEMANTIC_ROLE_LABELS[annotation.role] ?? CONTENT_TYPE_LABELS[annotation.content_type] ?? annotation.content_type}
                      </SrcTag>
                      {annotation.study_requirement && (
                        <SrcTag ok={false}>{STUDY_REQUIREMENT_LABELS[annotation.study_requirement]}</SrcTag>
                      )}
                      {annotation.status === 'orphan' && <SrcTag ok={false}>待处理</SrcTag>}
                      <span className="ml-auto text-meta tabular-nums text-muted-foreground">v{annotation.analysis_version}</span>
                    </div>
                    <p className="mt-1 break-words text-body leading-6 text-foreground">“{annotation.quote}”</p>
                    {annotation.note && (
                      <p className="mt-0.5 break-words text-meta leading-5 text-muted-foreground">{annotation.note}</p>
                    )}
                    {annotation.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {annotation.tags.map((tag) => (
                          <span key={tag} className="rounded border border-border px-1.5 text-meta text-muted-foreground">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-meta">
                      <button
                        type="button"
                        onClick={() => openAnnotationEdit(annotation)}
                        className="text-muted-foreground transition-colors hover:text-foreground"
                      >
                        编辑
                      </button>
                      {annotation.status === 'orphan' && (
                        <button
                          type="button"
                          onClick={() => void refreshAnnotation(annotation)}
                          className="font-medium text-primary transition-opacity hover:opacity-80"
                        >
                          重新匹配
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void generateCard(annotation.quote, annotation.id)}
                        className="text-muted-foreground transition-colors hover:text-foreground"
                      >
                        生成背诵卡
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteAnnotationId(annotation.id)}
                        className="ml-auto text-muted-foreground transition-colors hover:text-destructive"
                      >
                        删除
                      </button>
                    </div>
                    {annotation.status === 'orphan' && annotation.orphan_reason && (
                      <p className="mt-1 text-meta text-muted-foreground">{annotation.orphan_reason}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="mt-6 border-t border-border pt-3">
              <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
                <h2 className="text-heading font-semibold text-foreground">关联背诵卡</h2>
                <span className="text-body tabular-nums text-muted-foreground">{question.cards.length} 张</span>
              </div>
              {question.cards.length === 0 ? (
                <p className="mt-2 text-meta text-muted-foreground">还没有卡片。可以从上方选中文字生成。</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {question.cards.map((card) => (
                    <Link
                      key={card.id}
                      to={`/cards/${card.id}/edit`}
                      className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {CARD_TYPE_LABELS[card.type]} · {card.title || '未命名'}
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {question && (
          <section className="mt-6 border-t border-border pt-3">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-1.5">
              <h2 className="text-heading font-semibold text-foreground">版本与修改历史</h2>
              <span className="text-meta tabular-nums text-muted-foreground">当前 v{question.current_version}</span>
            </div>
            <div>
              {question.versions.slice(0, 6).map((version) => (
                <div key={version.id} className="flex items-center gap-2 border-b border-border py-1.5 text-meta last:border-b-0">
                  <span
                    className={cn(
                      'shrink-0 rounded border px-1.5 tabular-nums',
                      version.version === question.current_version
                        ? 'border-foreground/25 text-foreground'
                        : 'border-border text-muted-foreground',
                    )}
                  >
                    v{version.version}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {version.reason === 'create' ? '创建' : '编辑'} · {fmtDateTime(version.createdAt)}
                  </span>
                  <span className="ml-auto max-w-[45%] truncate text-muted-foreground">{version.snapshot?.stem.slice(0, 20) ?? ''}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-meta leading-5 text-muted-foreground">
              历史练习保存的是作答时的题目版本和判分依据，后续修改不会改变旧记录。
            </p>
          </section>
        )}
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="删除题目"
        message="已有作答记录的题目不能直接删除，以保护历史。如果只是内容有误，可以修改题目生成新版本。"
        confirmLabel="删除"
        danger
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void deleteQuestion()}
      />
      <ConfirmDialog
        open={restoreOpen}
        title="恢复默认解析"
        message="将删除个人解析并重新显示默认解析，个人修改历史仍保留。锚定在个人解析上的标注会尝试重新匹配，无法匹配的标为待处理。"
        confirmLabel="恢复默认"
        onCancel={() => setRestoreOpen(false)}
        onConfirm={() => void restoreDefault()}
      />
      <Modal open={defaultOpen} onClose={() => setDefaultOpen(false)} title="默认解析原文" wide>
        <p className="whitespace-pre-wrap text-body leading-7">{question?.default_analysis || '（空）'}</p>
      </Modal>
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="修改历史" wide>
        <div className="space-y-4">
          <div>
            <h3 className="mb-1.5 text-label font-semibold text-foreground">个人解析修改</h3>
            {question?.analysisEdits.length === 0 && <p className="text-meta text-muted-foreground">还没有个人修改。</p>}
            <div>
              {question?.analysisEdits.map((edit) => (
                <div key={edit.id} className="border-b border-border py-2 last:border-b-0">
                  <div className="flex items-center gap-2 text-meta text-muted-foreground">
                    <span className="rounded border border-border px-1.5 tabular-nums">v{edit.version}</span>
                    <span>{edit.action === 'restore_default' ? '恢复默认' : '编辑'}</span>
                    <span className="ml-auto tabular-nums">{fmtDateTime(edit.created_at)}</span>
                  </div>
                  {edit.content && (
                    <p className="mt-1 whitespace-pre-wrap text-meta leading-5 text-muted-foreground">{edit.content.slice(0, 300)}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div>
            <h3 className="mb-1.5 text-label font-semibold text-foreground">题目版本</h3>
            {question?.versions.map((version) => (
              <div key={version.id} className="border-b border-border py-2 last:border-b-0">
                <div className="flex items-center gap-2 text-meta text-muted-foreground">
                  <span className="rounded border border-border px-1.5 tabular-nums">v{version.version}</span>
                  <span className="tabular-nums">{fmtDateTime(version.createdAt)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-meta leading-5">{version.snapshot?.stem}</p>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={!!annotationModal}
        onClose={() => setAnnotationModal(null)}
        title={annotationModal?.mode === 'edit' ? '编辑标注' : '添加标注'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAnnotationModal(null)}>取消</Button>
            <Button onClick={() => void saveAnnotation()} loading={annotationSaving}>
              保存标注
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="border-l-2 border-border pl-3 text-meta leading-5 text-muted-foreground">
            “{annotationModal?.mode === 'edit' ? annotationModal.annotation?.quote : selection?.quote}”
          </div>
          {annotationModal?.mode === 'edit' && annotationModal.annotation && (
            <div className="grid grid-cols-2 gap-2 text-meta text-muted-foreground">
              <div className="rounded-lg border border-border px-2 py-1.5">
                来源：{annotationModal.annotation.source === 'personal' ? '我的解析' : annotationModal.annotation.source === 'default' ? '默认解析' : '题干'}
              </div>
              <div className="rounded-lg border border-border px-2 py-1.5">
                状态：{annotationModal.annotation.status === 'active' ? '正常' : '待处理'}
              </div>
            </div>
          )}
          <Field label="样式（可覆盖角色默认色）">
            <div className="flex gap-2">
              {COLORS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setColor(item.value)}
                  className={cn(
                    'flex items-center gap-1 rounded-lg border px-2 py-1.5 text-meta transition-colors',
                    color === item.value ? 'border-foreground/25 bg-muted text-foreground' : 'border-border text-muted-foreground',
                  )}
                >
                  <span className={cn('size-3 rounded-sm', item.className)} />
                  {item.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="批注（可选）">
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="记录易混点、错因或记忆提示" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="语义角色" hint="高亮依据是语义，颜色只是表现">
              <Select
                value={annotationRole}
                onChange={(e) => {
                  setAnnotationRole(e.target.value);
                  setColor(ROLE_COLOR[e.target.value] ?? 'yellow');
                }}
              >
                {SEMANTIC_ROLES.map((role) => (
                  <option key={role.code} value={role.code}>{role.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="优先级">
              <Select value={annotationPriority} onChange={(e) => setAnnotationPriority(e.target.value)}>
                <option value="primary">本题直接判断点</option>
                <option value="secondary">排除干扰所需</option>
                <option value="reference">扩展背景</option>
              </Select>
            </Field>
            <Field label="学习要求">
              <Select value={annotationLearnMode} onChange={(e) => setAnnotationLearnMode(e.target.value)}>
                <option value="understand">理解即可</option>
                <option value="understand_memorize">需要背诵</option>
                <option value="direct_memory">直接记忆</option>
              </Select>
            </Field>
            <Field label="兼容旧分类">
              <Select value={annotationType} onChange={(e) => setAnnotationType(e.target.value)}>
                {Object.entries(CONTENT_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="标注原因" hint="写清为什么标这段：它改变判断、易被替换，还是只作背景。">
            <Textarea rows={2} value={annotationReason} onChange={(e) => setAnnotationReason(e.target.value)} />
          </Field>
          <Field label="自定义标签" hint="用逗号分隔">
            <Input value={annotationTags} onChange={(e) => setAnnotationTags(e.target.value)} placeholder="易混, 高频" />
          </Field>
          <div className="border-t border-border pt-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-meta text-muted-foreground">
              <IconTag size={13} /> 从这段文字生成背诵卡（先进入编辑预览，不会直接保存）
            </div>
            <div className="flex gap-2">
              <Select value={cardType} onChange={(e) => setCardType(e.target.value as CardType)} className="!h-9 !py-1.5 !text-meta">
                {Object.entries(CARD_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
              <Button
                size="sm"
                onClick={() =>
                  void generateCard(
                    annotationModal?.mode === 'edit'
                      ? annotationModal.annotation?.quote ?? ''
                      : selection?.quote ?? '',
                    annotationModal?.mode === 'edit' ? annotationModal.annotation?.id : undefined,
                  )
                }
                loading={cardBusy}
              >
                生成预览
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteAnnotationId !== null}
        title="删除标注"
        message="删除后高亮、批注和分类会移除，已生成的背诵卡不会被自动删除。"
        confirmLabel="删除"
        danger
        onCancel={() => setDeleteAnnotationId(null)}
        onConfirm={() => void removeAnnotation()}
      />
    </PageShell>
  );
}
