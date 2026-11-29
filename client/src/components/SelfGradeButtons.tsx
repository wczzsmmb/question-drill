import { cn } from '../lib/cn';

export type SelfGradeResult = 'correct' | 'wrong';

/**
 * 填空题提交后的自评：我写对了 / 我写错了。
 * 只影响本题判定（correct / wrong），不新增作答历史；needsSelfGrade 为 false 后外层就不再渲染它。
 */
export function SelfGradeButtons({
  busy = false,
  onGrade,
  className,
}: {
  busy?: boolean;
  onGrade: (result: SelfGradeResult) => void;
  className?: string;
}) {
  return (
    <div className={cn('mt-2 flex gap-2', className)}>
      <button
        type="button"
        disabled={busy}
        onClick={() => onGrade('correct')}
        className="h-9 flex-1 rounded-lg border border-success/50 bg-success-soft text-label font-medium text-success transition-colors disabled:opacity-50"
      >
        我写对了
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => onGrade('wrong')}
        className="h-9 flex-1 rounded-lg border border-destructive/50 bg-destructive-soft text-label font-medium text-destructive transition-colors disabled:opacity-50"
      >
        我写错了
      </button>
    </div>
  );
}
