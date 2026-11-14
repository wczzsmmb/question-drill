import { useState } from 'react';
import { ChevronDown, ChevronRight, MoreHorizontal, PencilLine, Tag } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Annotation, PracticeQuestion } from '../types';
import {
  CONTENT_JUDGEMENT_LABELS,
  LEARN_MODE_LABELS,
  PROOFREAD_STATUS_LABELS,
  REASON_CODE_LABELS,
  SEMANTIC_ROLES,
  SEMANTIC_ROLE_LABELS,
  STUDY_REQUIREMENT_LABELS,
} from '../types';
import { AnalysisText, roleOf } from './AnalysisText';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Modal,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from './ui';
import { cn } from '../lib/cn';
import { fmtDateTime } from '../lib/format';

const TAB_TRIGGER =
  'relative -mb-px flex-none rounded-none px-0 pb-2.5 text-title text-muted-foreground shadow-none ring-0 transition-colors hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:ring-0 after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-t-sm after:bg-transparent data-[state=active]:after:bg-primary';

const SEGMENT =
  'h-7 rounded px-2.5 text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';

function GuideText({ text }: { text: string }) {
  const blocks = text.split(/\n(?=## )/).map((raw) => {
    const [first, ...rest] = raw.split('\n');
    const heading = first.startsWith('## ') ? first.slice(3).trim() : '';
    return { heading, body: rest.join('\n').trim() };
  });
  return (
    <div className="space-y-3">
      {blocks.map((block, index) => (
        <div key={index}>
          {block.heading ? (
            <div className="mb-1 text-label font-semibold text-foreground">{block.heading}</div>
          ) : null}
          <p className="whitespace-pre-wrap text-body leading-7 text-muted-foreground">
            {block.body || block.heading}
          </p>
        </div>
      ))}
    </div>
  );
}

export function QuestionAnalysis({
  question,
  showEditLink = true,
  defaultSource,
}: {
  question: PracticeQuestion;
  showEditLink?: boolean;
  defaultSource?: 'default' | 'personal';
}) {
  const personal = question.analysis?.personal ?? null;
  const [displayMode] = useState<'core' | 'all' | 'none'>('core');
  if (!question.analysis) return null;
  const source = defaultSource ?? (personal ? 'personal' : 'default');
  const text = source === 'personal' ? personal?.text ?? '' : question.analysis.default.text;
  const annotations = (question.annotations ?? []).filter((a) => a.source === source);
  const activeAnnotations = annotations.filter((a) => a.status === 'active');
  const orphaned = annotations.filter((a) => a.status === 'orphan');
  const optionAnalysis = question.optionAnalysis ?? [];
  const sourceInfo = question.source;
  const roleCount = new Map<string, number>();
  for (const a of activeAnnotations) {
    const role = roleOf(a);
    roleCount.set(role, (roleCount.get(role) ?? 0) + 1);
  }
  const correctLabels = (question.correctOptionIds ?? [])
    .map((id) => question.options.find((option) => option.id === id)?.label ?? '')
    .filter(Boolean)
    .sort()
    .join('、');

  return (
    <section className="mt-4 border-t border-border pt-3">
      <h4 className="text-heading font-semibold text-foreground">知识点</h4>
      <div>
        {sourceInfo?.occluded ? (
          <div className="mt-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-label leading-6 text-muted-foreground">
            本页扫描件有水印或裁切遮挡，缺字处未做猜补。可在
            <Link className="mx-1 text-foreground underline underline-offset-2" to="/review">
              待核对清单
            </Link>
            查看定位。
          </div>
        ) : null}

        {text.trim() ? (
          <>
            <div className="mt-2">
              <AnalysisText
                text={text}
                source={source}
                annotations={annotations}
                onAnnotationClick={() => undefined}
                displayMode={displayMode}
              />
            </div>
          </>
        ) : (
          <p className="mt-3 text-label text-muted-foreground">暂无解析。</p>
        )}

        {optionAnalysis.length > 0 ? (
          <details className="mt-3 border-t border-border pt-2">
            <summary className="cursor-pointer text-label font-semibold text-foreground">
              逐项分析（{optionAnalysis.filter((option) => option.selected).length} 项入选）
            </summary>
            <div className="mt-1 divide-y divide-border">
              {optionAnalysis.map((item) => (
                <div key={item.label} className="py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta">
                    <span className="text-body font-semibold text-foreground">{item.label}</span>
                    <span
                      className={cn('font-medium', item.selected ? 'text-success' : 'text-muted-foreground')}
                    >
                      {item.selected ? '入选' : '未入选'}
                    </span>
                    <span className="text-muted-foreground">
                      {CONTENT_JUDGEMENT_LABELS[item.content_judgement ?? 'not_assessed'] ??
                        item.content_judgement}
                    </span>
                    <span className="text-muted-foreground">
                      · {REASON_CODE_LABELS[item.reason_code ?? 'unresolved'] ?? item.reason_code}
                    </span>
                  </div>
                  {item.evidence ? (
                    <p className="mt-1 text-body leading-7 text-muted-foreground">{item.evidence}</p>
                  ) : null}
                  {item.minimal_fix ? (
                    <p className="mt-0.5 text-meta leading-6 text-muted-foreground">
                      最小修正：{item.minimal_fix}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        ) : null}

        {question.knowledgePoints && question.knowledgePoints.length > 0 ? (
          <div className="mt-3 border-t border-border">
            <div className="pt-2 text-meta text-muted-foreground">关联考点</div>
            {question.knowledgePoints.map((point) => (
              <div key={point.id} className="flex items-center justify-between gap-3 border-b border-border py-2.5">
                <span className="min-w-0 text-body text-foreground">{point.name}</span>
                <span className="shrink-0 text-meta text-muted-foreground">{point.category}</span>
              </div>
            ))}
          </div>
        ) : null}

        {sourceInfo ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-2.5 text-meta text-muted-foreground">
            <span className="min-w-0 truncate">
              来源：原卷解析 · {sourceInfo.exam_year ?? 2026} 原题 · PDF 第 {sourceInfo.pdf_page_from ?? '?'} 页
              {sourceInfo.proofread_status ?
                ` · ${PROOFREAD_STATUS_LABELS[sourceInfo.proofread_status] ?? sourceInfo.proofread_status}` : ''}
            </span>
            <Link
              to={`/admin/source/${question.questionId}`}
              className="ml-auto inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground transition-colors hover:text-primary"
            >
              查看原文
              <ChevronRight className="size-3.5" strokeWidth={2} />
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}
