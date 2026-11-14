import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import type { FeedbackMode, SessionKind, SessionSummary } from '../types';
import { Button } from './ui/button';
import { Input } from './ui/form-controls';
import { Modal } from './ui/responsive-dialog';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';
import { Switch } from './ui/switch';
import { cn } from '../lib/cn';

export interface PracticeSetupProps {
  open: boolean;
  onClose: () => void;
  paperId?: number;
  collectionId?: number;
  kind: SessionKind;
  paperTitle?: string;
  questionCount?: number;
  maxScore?: number;
  defaultDuration?: number;
  sourceSessionId?: number;
  scopeLabel?: string;
  questionIds?: number[];
  initialInclude?: { lucky?: boolean; dontKnow?: boolean; unanswered?: boolean };
  initialQuestionType?: 'all' | 'single' | 'multi';
  mistakeCount?: number;
}

export function PracticeSetupModal(props: PracticeSetupProps) {
  const { settings, setFontSize } = useSettings();
  const { show } = useToast();
  const navigate = useNavigate();
  const [feedback, setFeedback] = useState<FeedbackMode>('whole_paper');
  const [questionOrder, setQuestionOrder] = useState<'original' | 'random'>('original');
  const [optionOrder, setOptionOrder] = useState<'original' | 'random'>('original');
  const [questionType, setQuestionType] = useState<'all' | 'single' | 'multi'>('all');
  const [duration, setDuration] = useState(props.defaultDuration ?? settings.timerMinutes);
  const [timed, setTimed] = useState(true);
  const [includeLucky, setIncludeLucky] = useState(false);
  const [includeDontKnow, setIncludeDontKnow] = useState(false);
  const [includeUnanswered, setIncludeUnanswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionKind>(props.kind);

  useEffect(() => {
    if (!props.open) return;
    setDuration(props.defaultDuration ?? settings.timerMinutes);
    setTimed(true);
    setQuestionType(props.initialQuestionType ?? 'all');
    setIncludeLucky(props.initialInclude?.lucky ?? false);
    setIncludeDontKnow(props.initialInclude?.dontKnow ?? false);
    setIncludeUnanswered(props.initialInclude?.unanswered ?? false);
    setMode(props.kind);
    setFeedback(props.kind === 'full' ? 'whole_paper' : 'per_question');
    setQuestionOrder('original');
    setOptionOrder('original');
  }, [
    props.open,
    props.defaultDuration,
    settings.timerMinutes,
    props.kind,
    props.initialQuestionType,
    props.initialInclude?.lucky,
    props.initialInclude?.dontKnow,
    props.initialInclude?.unanswered,
  ]);

  async function start() {
    setBusy(true);
    try {
      const created = await api.post<{ id: number; sequenceNumber: number; session: SessionSummary }>(
        '/practice-sessions',
        {
          paperId: props.paperId,
          collectionId: props.paperId ? undefined : props.collectionId,
          kind: mode,
          feedback,
          questionOrder,
          optionOrder,
          questionType,
          durationMinutes: timed ? Math.max(1, Math.round(duration)) : null,
          scopeRef: props.sourceSessionId ? { sourceSessionId: props.sourceSessionId } : undefined,
          questionIds: props.questionIds,
          include: { lucky: includeLucky, dontKnow: includeDontKnow, unanswered: includeUnanswered },
        },
      );
      props.onClose();
      navigate(`/practice/${created.id}`);
    } catch (error) {
      show((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const kinds: { value: SessionKind; label: string }[] = [
    { value: 'full', label: '整套' },
    { value: 'mistakes', label: '错题' },
  ];
  const allowKindSwitch = props.paperId !== undefined && props.kind !== 'custom';
  const mistakesDisabled = (props.mistakeCount ?? 0) === 0;

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title="练习设置"
      footer={
        <Button onClick={start} loading={busy} className="w-full font-semibold">
          开始练习
        </Button>
      }
    >
      <div className="space-y-5 pb-1">
        <div>
          <div className="truncate text-title font-semibold text-foreground">{props.paperTitle ?? '当前范围'}</div>
          <div className="mt-0.5 text-label tabular-nums text-muted-foreground">
            {props.kind === 'full'
              ? `${props.questionCount ?? 0} 题 · ${props.maxScore ?? 0} 分`
              : `${props.scopeLabel ?? '按当前范围组卷'}${props.questionIds ? ` · ${props.questionIds.length} 题` : ''}`}
          </div>
        </div>

        {allowKindSwitch ? (
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-border p-1">
            {kinds.map((item) => {
              const active = mode === item.value;
              const disabled = item.value === 'mistakes' && mistakesDisabled;
              return (
                <button
                  key={item.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => setMode(item.value)}
                  className={cn(
                    'h-9 rounded-md text-body transition-colors disabled:opacity-40',
                    active ? 'btn-ink font-semibold' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div>
          <div className="text-label font-medium text-foreground">答案显示</div>
          <RadioGroup
            value={feedback}
            onValueChange={(value) => setFeedback(value as FeedbackMode)}
            className="mt-2.5 space-y-3"
          >
            <label className="flex cursor-pointer items-center gap-2.5 text-body text-foreground">
              <RadioGroupItem value="per_question" />
              逐题提交后
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-body text-foreground">
              <RadioGroupItem value="whole_paper" />
              整卷提交后
            </label>
          </RadioGroup>
        </div>

        <div className="border-t border-border">
          <Row label="题目乱序">
            <Switch
              checked={questionOrder === 'random'}
              onCheckedChange={(value) => setQuestionOrder(value ? 'random' : 'original')}
            />
          </Row>
          <Row label="选项乱序" bordered>
            <Switch
              checked={optionOrder === 'random'}
              onCheckedChange={(value) => setOptionOrder(value ? 'random' : 'original')}
            />
          </Row>
          <Row label="提醒时间" bordered>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min={1}
                max={600}
                value={duration}
                disabled={!timed}
                onChange={(event) => setDuration(Number(event.target.value))}
                className="h-8 w-16 px-2 text-right tabular-nums"
                aria-label="计时分钟数"
              />
              <span className="text-label text-muted-foreground">分钟</span>
            </div>
          </Row>
          <Row label="不计时" bordered>
            <Switch checked={!timed} onCheckedChange={(value) => setTimed(!value)} />
          </Row>
          <Row label="字体大小" bordered>
            <div className="flex items-center gap-2">
              <span className="text-meta text-muted-foreground">A</span>
              <input
                type="range"
                min={14}
                max={24}
                step={1}
                value={settings.readingFontSize}
                onChange={(event) => setFontSize(Number(event.target.value))}
                aria-label="阅读字号"
                className="h-1 w-28 cursor-pointer accent-[hsl(var(--primary))]"
              />
              <span className="text-heading text-muted-foreground">A</span>
              <span className="w-5 text-right text-label tabular-nums text-foreground">{settings.readingFontSize}</span>
            </div>
          </Row>
        </div>

        {mode === 'mistakes' ? (
          <div className="border-t border-border pt-1">
            <Row label="题型">
              <div className="flex gap-1 rounded-md border border-border p-0.5">
                {[
                  { value: 'all', label: '全部' },
                  { value: 'single', label: '单选' },
                  { value: 'multi', label: '多选' },
                ].map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setQuestionType(item.value as 'all' | 'single' | 'multi')}
                    className={cn(
                      'h-7 rounded px-2.5 text-meta transition-colors',
                      questionType === item.value ? 'btn-ink font-medium' : 'text-muted-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </Row>
            <Row label="叠加标记题" bordered>
              <span className="text-meta text-muted-foreground">可多选</span>
            </Row>
            <Row label="侥幸" bordered>
              <Switch checked={includeLucky} onCheckedChange={setIncludeLucky} />
            </Row>
            <Row label="不会" bordered>
              <Switch checked={includeDontKnow} onCheckedChange={setIncludeDontKnow} />
            </Row>
            <Row label="未作答" bordered>
              <Switch checked={includeUnanswered} onCheckedChange={setIncludeUnanswered} />
            </Row>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function Row({
  label,
  children,
  bordered = false,
}: {
  label: string;
  children: React.ReactNode;
  bordered?: boolean;
}) {
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-3 py-2', bordered && 'border-t border-border')}>
      <span className="text-body text-foreground">{label}</span>
      {children}
    </div>
  );
}
