import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * 纯文本 + KaTeX 公式：`$$...$$` 走行间公式，`$...$` 走行内公式，其余原样输出。
 * 运筹题的 ```simplex-format 代码块不是公式，整块用 <pre> 原样显示，不交给 KaTeX。
 * KaTeX 输出是安全 HTML（不开 trust），渲染失败时回退成原文。
 *
 * KaTeX 体积约 250KB，这里改成按需 `import()`：只有真的出现公式的题目才会下载，
 * 纯文字题（肖四/肖八绝大多数）不再为它等待。
 * 渲染结果按「公式 + 行内/行间」缓存，并且组件 memo 化，避免计时器每秒刷新时重算。
 */

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'math'; value: string; display: boolean }
  | { kind: 'code'; value: string; lang: string };

const PATTERN = /```([A-Za-z0-9_-]*)[^\n]*\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

export function splitMathText(text: string): Segment[] {
  const segments: Segment[] = [];
  const regex = new RegExp(PATTERN.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    if (match.index > last) segments.push({ kind: 'text', value: text.slice(last, match.index) });
    if (match[2] !== undefined) {
      segments.push({ kind: 'code', value: match[2].replace(/\n$/, ''), lang: match[1] || '' });
    } else if (match[3] !== undefined) {
      segments.push({ kind: 'math', value: match[3], display: true });
    } else {
      segments.push({ kind: 'math', value: match[4], display: false });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ kind: 'text', value: text.slice(last) });
  return segments;
}

/** 文本里是否含公式/代码块（用于决定要不要走 MathText） */
export function hasMathText(text: string | null | undefined): boolean {
  if (!text) return false;
  return /\$[^$\n]+\$|\$\$[\s\S]+?\$\$|```/.test(text);
}

/** 已渲染的 KaTeX HTML 缓存：同一条公式在题干/选项/解析里只算一次 */
const mathHtmlCache = new Map<string, string>();
const mathFailed = new Set<string>();

function MathSegment({ value, display }: { value: string; display: boolean }) {
  const cacheKey = `${display ? 'D' : 'I'}:${value}`;
  const [html, setHtml] = useState<string | null>(() => mathHtmlCache.get(cacheKey) ?? null);

  useEffect(() => {
    if (html !== null || mathFailed.has(cacheKey)) return;
    let alive = true;
    import('katex')
      .then(({ default: katex }) => {
        let output: string | null = null;
        try {
          output = katex.renderToString(value, {
            displayMode: display,
            throwOnError: false,
            strict: false,
            output: 'html',
          });
        } catch {
          output = null;
        }
        if (!alive) return;
        if (output === null) {
          mathFailed.add(cacheKey);
          setHtml('');
        } else {
          mathHtmlCache.set(cacheKey, output);
          setHtml(output);
        }
      })
      .catch(() => {
        if (!alive) return;
        mathFailed.add(cacheKey);
        setHtml('');
      });
    return () => {
      alive = false;
    };
  }, [cacheKey, display, html, value]);

  if (html === null) {
    // KaTeX 还在加载：先按原文显示，避免布局跳动过大
    return <span className={display ? 'block overflow-x-auto py-1' : 'inline'}>{value}</span>;
  }
  if (html === '') {
    // 渲染失败回退原文（含定界符），保证内容不丢
    return (
      <span className={display ? 'block overflow-x-auto py-1' : 'inline'}>
        {display ? `$$${value}$$` : `$${value}$`}
      </span>
    );
  }
  return (
    <span
      className={display ? 'block overflow-x-auto py-1' : 'inline'}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** 文本段里的 `**强调**` 走原来的高亮样式（与 RichText 的 <mark class="hl"> 一致） */
function textNodes(value: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /\*\*([\s\S]+?)\*\*/g;
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(value))) {
    if (match.index > last) nodes.push(value.slice(last, match.index));
    nodes.push(
      <mark key={`${keyPrefix}-h${index++}`} className="hl">
        {match[1]}
      </mark>,
    );
    last = match.index + match[0].length;
  }
  if (last < value.length) nodes.push(value.slice(last));
  return nodes;
}

export const MathText = memo(function MathText({
  text,
  className,
  as: Tag = 'span',
  block = false,
}: {
  text: string | null | undefined;
  className?: string;
  /** 外层标签：题干用 div，行内用 span */
  as?: 'span' | 'div' | 'p';
  /** 是否强制按块级展示（代码块/行间公式） */
  block?: boolean;
}) {
  const raw = text ?? '';
  const segments = useMemo(() => splitMathText(raw), [raw]);

  if (!raw) return <Tag className={cn('whitespace-pre-wrap', block && 'block', className)} />;

  const nodes: ReactNode[] = [];
  segments.forEach((segment, index) => {
    if (segment.kind === 'text') {
      if (segment.value) nodes.push(<span key={`t${index}`}>{textNodes(segment.value, `t${index}`)}</span>);
      return;
    }
    if (segment.kind === 'code') {
      nodes.push(
        <pre
          key={`c${index}`}
          data-lang={segment.lang || undefined}
          className="my-2 overflow-x-auto whitespace-pre rounded-lg border border-border bg-muted/60 px-3 py-2 font-mono text-meta leading-5 text-foreground"
        >
          {segment.value}
        </pre>,
      );
      return;
    }
    nodes.push(<MathSegment key={`m${index}`} value={segment.value} display={segment.display} />);
  });

  return <Tag className={cn('whitespace-pre-wrap', block && 'block', className)}>{nodes}</Tag>;
});
