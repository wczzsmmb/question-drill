import { useRef, type MouseEvent } from 'react';
import { cn } from '../lib/cn';
import { MathText } from './MathText';
import type { Annotation, SemanticRole } from '../types';
import { SEMANTIC_ROLES, SEMANTIC_ROLE_LABELS } from '../types';

const ROLE_STYLE: Record<string, { bg: string; fg: string }> = Object.fromEntries(
  SEMANTIC_ROLES.map((r) => [r.code, { bg: r.bg, fg: r.fg }]),
);
// 默认阅读只显示蓝色核心高亮，其他语义颜色仍可在“完整标注”中查看。
ROLE_STYLE.core = { bg: '#EFF6FF', fg: '#1E3A8A' };

const COLOR_STYLE: Record<string, { bg: string; fg: string }> = {
  blue: { bg: '#EFF6FF', fg: '#1E3A8A' },
  green: { bg: '#ECFDF5', fg: '#047857' },
  rose: { bg: '#FFF1F2', fg: '#9F1239' },
  violet: { bg: '#F5F3FF', fg: '#5B21B6' },
  purple: { bg: '#F5F3FF', fg: '#5B21B6' },
  teal: { bg: '#F0FDFA', fg: '#115E59' },
  yellow: { bg: '#EFF6FF', fg: '#1E3A8A' },
};
// 展示时同一段文字只取一个背景色：条件范围 > 易混辨析 > 核心结论 > 事实对应 > 理解依据 > 背景补充
const ROLE_PRIORITY: SemanticRole[] = ['boundary', 'distinction', 'core', 'fact', 'reasoning', 'background'];

export function roleOf(annotation: Annotation): SemanticRole {
  if (annotation.role && ROLE_STYLE[annotation.role]) return annotation.role;
  const legacy: Record<string, SemanticRole> = {
    knowledge: 'core',
    confusion: 'distinction',
    wrong_option: 'distinction',
    supplement: 'background',
  };
  return legacy[annotation.content_type] ?? 'core';
}

export interface TextSelection {
  blockId: string;
  start: number;
  end: number;
  quote: string;
  rect: DOMRect;
}

export function blocksOf(text: string): string[] {
  return text.split('\n');
}

/** 围栏代码块（如 ```simplex-format）里的行：原样显示，不交给 KaTeX */
function fencedBlocks(text: string): Set<number> {
  const inside = new Set<number>();
  let open = false;
  text.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inside.add(index);
      open = !open;
      return;
    }
    if (open) inside.add(index);
  });
  return inside;
}

export function AnalysisText({
  text,
  source,
  annotations,
  onSelect,
  onAnnotationClick,
  className,
  displayMode = 'all',
}: {
  text: string;
  source: 'personal' | 'default' | 'stem';
  annotations: Annotation[];
  onSelect?: (selection: TextSelection) => void;
  onAnnotationClick?: (annotation: Annotation) => void;
  className?: string;
  displayMode?: 'core' | 'all' | 'none';
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const blocks = blocksOf(text);
  const fenced = fencedBlocks(text);

  function captureSelection() {
    if (!onSelect) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const container = containerRef.current;
    if (!container || !container.contains(range.commonAncestorContainer)) return;
    const startNode = range.startContainer;
    const endNode = range.endContainer;
    const startEl = (startNode.nodeType === Node.TEXT_NODE ? startNode.parentElement : (startNode as Element))?.closest(
      '[data-block-id]',
    );
    const endEl = (endNode.nodeType === Node.TEXT_NODE ? endNode.parentElement : (endNode as Element))?.closest(
      '[data-block-id]',
    );
    if (!startEl || !endEl || startEl !== endEl) return;
    const pre = range.cloneRange();
    pre.selectNodeContents(startEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const quote = range.toString();
    const end = start + quote.length;
    if (!quote.trim() || end <= start) return;
    const rect = range.getBoundingClientRect();
    selection.removeAllRanges();
    onSelect({ blockId: startEl.getAttribute('data-block-id') ?? '', start, end, quote, rect });
  }

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (!onAnnotationClick) return;
    const target = (event.target as HTMLElement).closest('[data-annotation-id]');
    if (!target) return;
    const id = Number(target.getAttribute('data-annotation-id'));
    const annotation = annotations.find((a) => a.id === id);
    if (annotation) onAnnotationClick(annotation);
  }

  return (
    <div
      ref={containerRef}
      className={cn('analysis-block text-foreground', className)}
      onMouseUp={captureSelection}
      onTouchEnd={captureSelection}
      onClick={handleClick}
    >
      {blocks.map((block, index) => {
        const blockId = `p${index}`;
        const rawBlock = fenced.has(index);
        const marks = annotations
          .filter((a) => a.status === 'active' && a.source === source && a.block_id === blockId)
          .filter((a) => displayMode !== 'none')
          .filter((a) => displayMode !== 'core' || roleOf(a) === 'core')
          .slice()
          .sort((a, b) => a.start_offset - b.start_offset);
        const boundaries = new Set<number>([0, block.length]);
        for (const mark of marks) {
          boundaries.add(Math.max(0, Math.min(block.length, mark.start_offset)));
          boundaries.add(Math.max(0, Math.min(block.length, mark.end_offset)));
        }
        const points = Array.from(boundaries).sort((a, b) => a - b);
        const segments: { text: string; mark?: Annotation }[] = [];
        for (let i = 0; i < points.length - 1; i++) {
          const start = points[i];
          const end = points[i + 1];
          if (end <= start) continue;
          const covering = marks
            .filter((m) => m.start_offset <= start && m.end_offset >= end)
            .sort((a, b) => ROLE_PRIORITY.indexOf(roleOf(a)) - ROLE_PRIORITY.indexOf(roleOf(b)))[0];
          segments.push({ text: block.slice(start, end), mark: covering });
        }
        return (
          <p key={blockId} data-block-id={blockId} className={cn('min-h-[1.1em]', block === '' && 'h-3')}>
            {segments.map((segment, segIndex) =>
              segment.mark ? (
                <mark
                  key={segIndex}
                  data-annotation-id={segment.mark.id}
                  data-role={roleOf(segment.mark)}
                  title={`${SEMANTIC_ROLE_LABELS[roleOf(segment.mark)] ?? ''}${segment.mark.reason ? '：' + segment.mark.reason : ''}${segment.mark.note ? '｜' + segment.mark.note : ''}`}
                  className={cn(
                    'annotation-mark rounded-[2px] px-[1px]',
                    segment.mark.note && 'decoration-dotted underline decoration-foreground/40 underline-offset-2',
                  )}
                  style={(() => {
                    if (segment.mark.color === 'bold') {
                      return { backgroundColor: 'transparent', fontWeight: 600 };
                    }
                    const style = displayMode === 'core' ? ROLE_STYLE.core : COLOR_STYLE[segment.mark.color] ?? ROLE_STYLE[roleOf(segment.mark)];
                    return {
                      backgroundColor: style?.bg,
                      color: style?.fg,
                      borderBottom: `1px solid ${style?.fg}40`,
                    };
                  })()}
                >
                  {rawBlock ? segment.text : <MathText text={segment.text} />}
                </mark>
              ) : (
                <span key={segIndex}>
                  {rawBlock ? segment.text : <MathText text={segment.text} />}
                </span>
              ),
            )}
            {block === '' ? '\u00A0' : null}
          </p>
        );
      })}
    </div>
  );
}
