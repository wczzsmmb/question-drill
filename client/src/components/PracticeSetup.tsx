import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import type { FeedbackMode, SessionKind, SessionSummary } from '../types';
import { Button } from './ui/button';
import { Modal } from './ui/responsive-dialog';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';
import { Switch } from './ui/switch';
import { cn } from '../lib/cn';
import { usePersisted } from '../hooks/use-persisted';

const DURATION_PRESETS = [20, 25, 30, 40];

/** 上次用过的练习设置：时长、计时、题序、选项序、判分方式 */
const SETUP_KEY = 'kaoyan.practice.setup';
const SETUP_DEFAULTS = {
  duration: 0,
  timed: true,
  questionOrder: 'original' as 'original' | 'random',
  optionOrder: 'original' as 'original' | 'random',
  feedback: '' as '' | 'whole_paper' | 'per_question',
};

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
  const { settings } = useSettings();
  const { show } = useToast();
  const navigate = useNavigate();
  const [feedback, setFeedback] = useState<FeedbackMode>('whole_paper');
  const [questionOrder, setQuestionOrder] = useState<'original' | 'random'>('original');
  const [optionOrder, setOptionOrder] = useState<'original' | 'random'>('original');
  const [questionType, setQuestionType] = useState<'all' | 'single' | 'multi'>('all');
  const [duration, setDuration] = useState(props.defaultDuration ?? settings.timerMinutes);  const [timed, setTimed] = useState(true);
  const [includeLucky, setIncludeLucky] = useState(false);
  const [includeDontKnow, setIncludeDontKnow] = useState(false);
  const [includeUnanswered, setIncludeUnanswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionKind>(props.kind);
  const [saved, setSaved] = usePersisted(SETUP_KEY, SETUP_DEFAULTS);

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
    // 有上次的设置就沿用（时长按套卷默认值优先）
    if (saved.duration > 0) setDuration(saved.duration);
    setTimed(saved.timed);
    setQuestionOrder(saved.questionOrder);
    setOptionOrder(saved.optionOrder);
    if (saved.feedback) setFeedback(saved.feedback);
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
    setSaved({ duration, timed, questionOrder, optionOrder, feedback });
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
          <div className="text-[21px] font-semibold leading-8 tracking-tight text-foreground">{props.paperTitle ?? '当前范围'}</div>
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
            className="mt-2 grid grid-cols-2 gap-2"
          >
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-body text-foreground has-[[data-state=checked]]:border-foreground">
              <RadioGroupItem value="per_question" />
              逐题提交后
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-body text-foreground has-[[data-state=checked]]:border-foreground">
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
          <Row label="计时分钟" bordered>
            <div className="flex flex-wrap justify-end gap-1.5">
              {[...new Set([...DURATION_PRESETS, duration])].sort((a, b) => a - b).map((minutes) => {
                const active = duration === minutes;
                return (
                  <button
                    key={minutes}
                    type="button"
                    disabled={!timed}
                    aria-pressed={active}
                    onClick={() => setDuration(minutes)}
                    className={cn(
                      'h-8 min-w-[38px] rounded-lg border px-2 text-label tabular-nums transition-colors disabled:opacity-40',
                      active
                        ? 'border-foreground bg-foreground font-semibold text-background'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {minutes}
                  </button>
                );
              })}
              <span className="self-center text-meta text-muted-foreground">分钟</span>
            </div>
          </Row>
          <Row label="不计时" bordered>
            <Switch checked={!timed} onCheckedChange={(value) => setTimed(!value)} />
          </Row>
        </div>

        {mode === 'mistakes' ? (
          <div className="border-t border-border pt-1">
            <Row label="题型">
              <div className="flex gap-1 rounded-md border border-border p-0.5">
                {[
                  { value: 'all', label: '全部' },
                  { value: 'single', label: '单选题' },
                  { value: 'multi', label: '多选题' },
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
            <Row label="模糊" bordered>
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
