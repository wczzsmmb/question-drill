import { useState } from 'react';
import type { PracticeQuestion } from '../types';
import { AnalysisText, roleOf } from './AnalysisText';

export function QuestionAnalysis({
  question,
  defaultSource,
}: {
  question: PracticeQuestion;
  defaultSource?: 'default' | 'personal';
}) {
  const personal = question.analysis?.personal ?? null;
  const [displayMode] = useState<'core' | 'all' | 'none'>('core');
  if (!question.analysis) return null;
  const source = defaultSource ?? (personal ? 'personal' : 'default');
  const text = source === 'personal' ? personal?.text ?? '' : question.analysis.default.text;
  const annotations = (question.annotations ?? []).filter((a) => a.source === source);
  const activeAnnotations = annotations.filter((a) => a.status === 'active');
  const sourceInfo = question.source;
  const roleCount = new Map<string, number>();
  for (const a of activeAnnotations) {
    const role = roleOf(a);
    roleCount.set(role, (roleCount.get(role) ?? 0) + 1);
  }
  return (
    <section className="mt-4 border-t border-border pt-3">
      <h4 className="text-heading font-semibold text-foreground">知识点</h4>
      <div>
        {sourceInfo?.occluded ? (
          <div className="mt-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-label leading-6 text-muted-foreground">
            本页扫描件有水印或裁切遮挡，缺字处未做猜补。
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

        {question.knowledgePoints && question.knowledgePoints.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {question.knowledgePoints.map((point) => (
              <span key={point.id} className="inline-flex items-center gap-1">
                {point.category ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-meta text-muted-foreground">
                    #{point.category}
                  </span>
                ) : null}
                <span className="rounded-full border border-border px-2 py-0.5 text-meta text-foreground">
                  {point.name}
                </span>
              </span>
            ))}
          </div>
        ) : null}

      </div>
    </section>
  );
}
