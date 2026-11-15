import type { ReactNode } from 'react';

/**
 * 极简行内标记：`**文字**` 渲染成高亮块（比加粗更醒目），其余原样输出。
 * 只用在上卡片正反面这类纯文本位置，不引入完整 markdown 解析。
 */
export function richText(text: string | null | undefined): ReactNode {
  if (!text) return null;
  const parts: ReactNode[] = [];
  const regex = /\*\*([\s\S]+?)\*\*/g;
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <mark key={`hl-${index++}`} className="hl">
        {match[1]}
      </mark>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length ? <>{parts}</> : text;
}

/** 去掉标记后的纯文本（用于导出、搜索等高亮不生效的地方） */
export function plainText(text: string | null | undefined): string {
  return (text ?? '').replace(/\*\*([\s\S]+?)\*\*/g, '$1');
}
