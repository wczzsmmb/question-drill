import type { PracticeQuestion } from '../types';
import { Button } from './ui/button';
import { Modal } from './ui/responsive-dialog';
import { AnswerSheet, AnswerSheetLegend, answerCounts } from './AnswerSheet';

export function AnswerCard({
  open,
  onClose,
  questions,
  cards,
  currentPosition,
  currentId,
  reveal,
  onJump,
  feedback,
  onRequestSubmitPaper,
  onRequestComplete,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  questions: PracticeQuestion[];
  /** 混在里面的知识点卡题号（漫游才有） */
  cards?: number[];
  currentPosition?: number;
  currentId: number;
  reveal: boolean;
  onJump: (position: number) => void;
  feedback: 'per_question' | 'whole_paper';
  onRequestSubmitPaper?: () => void;
  onRequestComplete?: () => void;
  busy?: boolean;
}) {
  const current = questions.find((question) => question.id === currentId) ?? questions[0] ?? null;
  const counts = answerCounts(questions, reveal);
  const footerAction =
    feedback === 'whole_paper' && onRequestSubmitPaper ? (
      <Button onClick={onRequestSubmitPaper} disabled={busy} className="font-semibold">
        提交试卷
      </Button>
    ) : feedback === 'per_question' && onRequestComplete ? (
      <Button onClick={onRequestComplete} disabled={busy} className="font-semibold">
        完成练习
      </Button>
    ) : (
      <Button variant="secondary" onClick={onClose}>
        关闭
      </Button>
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="答题卡"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-label tabular-nums text-muted-foreground">
            {counts.answered}/{questions.length}
          </span>
          {footerAction}
        </div>
      }
    >
      <div className="pb-1">
        <AnswerSheet
          questions={questions}
          cards={cards}
          currentPosition={currentPosition}
          currentId={current?.id ?? 0}
          reveal={reveal}
          onJump={(position) => {
            onJump(position);
            onClose();
          }}
        />
        <AnswerSheetLegend reveal={reveal} />
      </div>
    </Modal>
  );
}
