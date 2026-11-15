export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function fmtShortDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDuration(ms: number | null | undefined): string {
  const total = Math.max(0, Math.floor((ms ?? 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function fmtMinutes(ms: number | null | undefined): string {
  const minutes = Math.max(0, Math.round((ms ?? 0) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export function fmtInterval(days: number | null | undefined): string {
  if (days === null || days === undefined) return '首次复习';
  if (days < 1) return `${Math.round(days * 24 * 60)} 分钟后`;
  return `${days} 天后`;
}

export function fmtDue(iso: string | null | undefined): string {
  if (!iso) return '现在可复习';
  const due = new Date(iso);
  const now = new Date();
  const diff = due.getTime() - now.getTime();
  if (diff <= 0) return '已到期';
  const days = Math.ceil(diff / 86400000);
  if (days <= 1) return '今天到期';
  if (days === 2) return '明天到期';
  return `${fmtShortDate(iso)} 到期`;
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return fmtShortDate(iso);
}

export function ordinal(n: number): string {
  return `第${n}次`;
}

export function percent(part: number, total: number): string {
  if (!total) return '—';
  return `${Math.round((part / total) * 100)}%`;
}

/** 题集名瘦身：去掉年份前缀和演示后缀，首页/页头用同一份 */
export function shortCollectionName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .replace(/（演示）\s*$/, '')
    .replace(/^肖秀荣\d{4}考研政治终极预测/, '肖秀荣')
    .replace(/4套卷/, '四套卷')
    .replace(/8套卷/, '八套卷');
}
