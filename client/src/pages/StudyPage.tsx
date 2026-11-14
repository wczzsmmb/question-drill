import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Check, ChevronRight, MoreHorizontal } from 'lucide-react';
import { api, qs } from '../api/client';
import { useAsync } from '../api/hooks';
import { FontSizeControl, PageHeader } from '../components/Layout';
import { Button } from '../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';
import { useToast } from '../context/ToastContext';
import { cn } from '../lib/cn';
import { clozeSegments } from '../lib/cards';
import { fmtDue, fmtInterval } from '../lib/format';
import { CARD_TYPE_LABELS, STUDY_REQUIREMENT_LABELS, type Card, type CardRating } from '../types';

const RATINGS: { value: CardRating; label: string; variant: 'secondary' | 'default' }[] = [
  { value: 'again', label: '忘记', variant: 'secondary' },
  { value: 'hard', label: '模糊', variant: 'secondary' },
  { value: 'good', label: '记住', variant: 'default' },
];

const REQUIREMENT_SHORT: Record<string, string> = {
  memorize: '背诵',
  understand_memorize: '理解',
  understand: '理解',
  direct_memory: '记忆',
  direct: '理解',
};

function cardTag(card: Card): string {
  if (card.studyRequirement) {
    return REQUIREMENT_SHORT[card.studyRequirement] ?? STUDY_REQUIREMENT_LABELS[card.studyRequirement] ?? '背诵';
  }
  return CARD_TYPE_LABELS[card.type];
}

function cardKpLine(card: Card): string {
  const kp = card.knowledgePoints[0];
  if (kp) return [kp.category, kp.name].filter(Boolean).join(' · ');
  return CARD_TYPE_LABELS[card.type];
}

/** 出处：「肖四 · 第一套 · 第 13 题」 */
function sourceLabel(question: { paperName: string; number: number }): string {
  const set = /八套卷/.test(question.paperName) ? '肖八' : '肖四';
  const part = question.paperName.replace(/^.*?(?:四|八)套卷/, '');
  return `${set} · ${part || '套卷'} · 第 ${question.number} 题`;
}

/** 答案首句作高亮句，其余为正文 */
function splitAnswer(text: string): [string, string] {
  const trimmed = text.trim();
  const idx = trimmed.indexOf('。');
  if (idx < 0 || idx > 80 || idx === trimmed.length - 1) return [trimmed, ''];
  return [trimmed.slice(0, idx + 1), trimmed.slice(idx + 1).trim()];
}

export default function StudyPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { show } = useToast();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tally, setTally] = useState<Record<CardRating, number>>({ again: 0, hard: 0, good: 0 });
  const [done, setDone] = useState(false);

  const scope = searchParams.get('scope') ?? 'all';
  const filters = useMemo(
    () => ({
      type: searchParams.get('type') ?? undefined,
      studyRequirement: searchParams.get('studyRequirement') ?? undefined,
      collectionId: searchParams.get('collectionId') ?? undefined,
      paperId: searchParams.get('paperId') ?? undefined,
      knowledgePointId: searchParams.get('knowledgePointId') ?? undefined,
      source: scope === 'due' ? 'due' : searchParams.get('source') ?? undefined,
    }),
    [searchParams, scope],
  );
  const depsKey = `${id ?? ''}|${searchParams.toString()}`;

  const { data, loading, error, reload } = useAsync<{ cards: Card[] }>(async () => {
    if (id) {
      const card = await api.get<Card>(`/cards/${id}`);
      return { cards: [card] };
    }
    const list = await api.get<{ items: Card[] }>(`/cards${qs({ ...filters, pageSize: 100, page: 1 })}`);
    return { cards: list.items };
  }, [depsKey]);

  useEffect(() => {
    setIndex(0);
    setRevealed(false);
    setDone(false);
    setTally({ again: 0, hard: 0, good: 0 });
  }, [depsKey]);

  const cards = data?.cards ?? [];
  const card = cards[index] ?? null;

  async function rate(rating: CardRating) {
    if (!card) return;
    setBusy(true);
    try {
      const result = await api.post<{ intervalDays: number; nextDueAt: string }>(`/cards/${card.id}/review`, { rating });
      setTally((prev) => ({ ...prev, [rating]: prev[rating] + 1 }));
      if (index + 1 >= cards.length) setDone(true);
      else {
        setIndex((prev) => prev + 1);
        setRevealed(false);
      }
      show(`${fmtInterval(result.intervalDays)}后复习`, 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setIndex(0);
    setRevealed(false);
    setDone(false);
    setTally({ again: 0, hard: 0, good: 0 });
    void reload();
  }

  function next() {
    setRevealed(false);
    if (index + 1 < cards.length) setIndex((value) => value + 1);
    else setDone(true);
  }

  if (loading) {
    return (
      <div className="mx-auto min-h-dvh w-full max-w-reading bg-card px-4 pt-2 sm:border-x sm:border-border sm:px-6">
        <PageHeader title="背诵" back="/cards" />
        <LoadingState lines={7} />
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto min-h-dvh w-full max-w-reading bg-card px-4 pt-2 sm:border-x sm:border-border sm:px-6">
        <PageHeader title="背诵" back="/cards" />
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (cards.length === 0) {
    return (
      <div className="mx-auto min-h-dvh w-full max-w-reading bg-card px-4 pt-2 sm:border-x sm:border-border sm:px-6">
        <PageHeader title="背诵" back="/cards" />
        <EmptyState
          title={scope === 'due' ? '没有到期卡片' : '当前范围没有卡片'}
          action={
            <Button asChild size="sm" variant="secondary">
              <Link to="/cards">返回</Link>
            </Button>
          }
        />
      </div>
    );
  }
  if (done) {
    const reviewed = tally.again + tally.hard + tally.good;
    return (
      <div className="mx-auto min-h-dvh w-full max-w-reading bg-card px-4 pt-2 sm:border-x sm:border-border sm:px-6">
        <PageHeader title="背诵" back="/cards" />
        <div className="flex flex-col items-center py-16 text-center">
          <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Check className="size-5" strokeWidth={2} />
          </div>
          <h2 className="text-heading font-semibold text-foreground">复习完成</h2>
          <p className="mt-1 text-label tabular-nums text-muted-foreground">
            忘记 {tally.again} · 模糊 {tally.hard} · 记住 {tally.good}
          </p>
          <p className="mt-0.5 text-meta tabular-nums text-muted-foreground">{reviewed} 张</p>
          <div className="mt-5 flex gap-2">
            <Button asChild variant="secondary"><Link to="/cards">返回</Link></Button>
            <Button onClick={restart}>再复习一轮</Button>
          </div>
        </div>
      </div>
    );
  }
  if (!card) return null;

  const cloze = card.type === 'cloze' ? clozeSegments(card.clozeText) : [];
  const [answerLead, answerRest] = card.type === 'qa' ? splitAnswer(card.back) : ['', ''];
  const question = card.type === 'qa' || card.type === 'compare' ? card.front || card.title : '';

  return (
    <div className="mx-auto min-h-dvh w-full max-w-reading bg-card px-4 pb-10 pt-1 sm:border-x sm:border-border sm:px-6">
      <PageHeader
        title="背诵"
        back="/cards"
        right={
          <>
            <span className="text-body tabular-nums text-muted-foreground">
              {index + 1} / {cards.length}
            </span>
            <FontSizeControl compact />
          </>
        }
      />

      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-meta text-muted-foreground">
          {cardKpLine(card)}
          <span className="mx-1.5">·</span>
          <span className={card.review.due ? 'text-primary' : undefined}>
            {card.review.due ? '待复习' : fmtDue(card.review.nextDueAt)}
          </span>
        </p>
        <span className="shrink-0 rounded border border-border px-1.5 text-meta text-muted-foreground">
          {cardTag(card)}
        </span>
      </div>

      <div className="mt-4">
        {card.title ? <p className="text-meta text-muted-foreground">{card.title}</p> : null}
        <h2 className="mt-1 whitespace-pre-wrap text-[20px] font-semibold leading-8 text-foreground">
          {question ? <span>{question}</span> : null}
          {card.type === 'cloze' ? (
            <span>
              {cloze.map((segment, i) =>
                segment.hidden && !revealed ? (
                  <span
                    key={i}
                    className="mx-0.5 inline-block min-w-[2.5em] border-b border-primary/60 px-1 text-center align-baseline text-[0.85em] text-primary"
                  >
                    ＿＿
                  </span>
                ) : (
                  <span key={i} className={cn(segment.hidden && revealed && 'border-b border-primary/40')}>
                    {segment.text}
                  </span>
                ),
              )}
            </span>
          ) : null}
          {card.type === 'trap' && card.trap ? <span>“{card.trap.statement}”</span> : null}
        </h2>
      </div>

      <div className="mt-5 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-label font-semibold text-foreground">答案</h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="更多操作"
                className="-mr-1 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                <MoreHorizontal className="size-[18px]" strokeWidth={1.8} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem asChild>
                <Link to={`/cards/${card.id}/edit`}>编辑卡片</Link>
              </DropdownMenuItem>
              {revealed ? (
                <DropdownMenuItem onSelect={() => setRevealed(false)}>收起答案</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setRevealed(true)}>显示答案</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={next}>下一张</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {!revealed ? (
          <Button
            variant="secondary"
            className="mt-3 h-11 w-full text-body font-semibold"
            onClick={() => setRevealed(true)}
          >
            显示答案
          </Button>
        ) : (
          <div className="mt-3 space-y-3">
            {card.type === 'qa' && answerRest ? (
              <>
                <p className="text-[18px] font-semibold leading-7 text-foreground">{answerLead}</p>
                <p className="reading whitespace-pre-wrap text-foreground">{answerRest}</p>
              </>
            ) : null}
            {card.type === 'qa' && !answerRest ? (
              <p className="reading whitespace-pre-wrap text-foreground">{answerLead}</p>
            ) : null}
            {card.type === 'cloze' ? (
              <p className="reading whitespace-pre-wrap text-foreground">
                {card.clozeText.replace(/\{\{([^}]+)\}\}/g, '$1')}
              </p>
            ) : null}
            {card.type === 'compare' ? (
              <div className="divide-y divide-border">
                {card.compare.map((item, i) => (
                  <div key={i} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="text-[18px] font-semibold leading-7 text-foreground">{item.label}</div>
                    <p className="reading-sm mt-0.5 whitespace-pre-wrap text-foreground">{item.content}</p>
                    {item.basis ? (
                      <p className="mt-0.5 text-meta text-muted-foreground">{item.basis}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {card.type === 'trap' && card.trap ? (
              <div className="space-y-2">
                <p className="text-[18px] font-semibold leading-7 text-foreground">{card.trap.verdict}</p>
                <p className="reading-sm whitespace-pre-wrap text-foreground">{card.trap.explanation}</p>
                {card.trap.correction ? (
                  <p className="text-label leading-6 text-muted-foreground">{card.trap.correction}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="mt-5 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {card.questions.slice(0, 2).map((question_) => (
            <Link
              key={question_.id}
              to={`/admin/questions/${question_.id}`}
              className="inline-flex items-center gap-0.5 text-body font-medium text-primary transition-opacity hover:opacity-80"
            >
              {sourceLabel(question_)}
              <ChevronRight className="size-3.5" strokeWidth={2} />
            </Link>
          ))}
          {card.questions.length === 0 ? (
            <span className="text-meta text-muted-foreground">未关联原题</span>
          ) : null}
        </div>
      </div>

      {revealed ? (
        <div className="mt-4 grid grid-cols-3 gap-2">
          {RATINGS.map((rating) => (
            <Button
              key={rating.value}
              variant={rating.variant}
              disabled={busy}
              onClick={() => void rate(rating.value)}
              className="h-11 w-full text-body font-semibold"
            >
              {rating.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
