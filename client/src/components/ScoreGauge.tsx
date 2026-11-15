import { cn } from '../lib/cn';

const START = 150;
const SWEEP = 240;
const CX = 110;
const CY = 104;
const RADIUS = 82;

function polar(radius: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
}

function arc(radius: number, fromDeg: number, toDeg: number) {
  const start = polar(radius, fromDeg);
  const end = polar(radius, toDeg);
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * 仪表盘式得分表：240° 圆弧 + 刻度 + 指针（浮在弧上，不穿过中间的数字）。
 * `value / max` 决定弧长和指针角度；颜色跟着比例走（低分红、中分主色、高分绿）。
 */
export function ScoreGauge({
  value,
  max,
  caption,
  className,
}: {
  value: number;
  max: number;
  caption?: string;
  className?: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const ratio = Math.min(1, Math.max(0, value / safeMax));
  const needleAngle = START + SWEEP * ratio;
  const tail = polar(RADIUS * 0.62, needleAngle);
  const tip = polar(RADIUS * 0.9, needleAngle);

  const tone =
    ratio >= 0.85
      ? { stroke: 'stroke-success', text: 'text-success' }
      : ratio >= 0.6
        ? { stroke: 'stroke-foreground', text: 'text-foreground' }
        : { stroke: 'stroke-destructive', text: 'text-destructive' };

  return (
    <div className={cn('relative mx-auto w-full max-w-[240px]', className)}>
      <svg viewBox="0 0 220 150" className="w-full" role="img" aria-label={`${value} / ${max}`}>
        <path
          d={arc(RADIUS, START, START + SWEEP)}
          fill="none"
          strokeWidth={10}
          strokeLinecap="butt"
          className="stroke-muted"
        />
        {ratio > 0 ? (
          <path
            d={arc(RADIUS, START, Math.max(START + 0.6, needleAngle))}
            fill="none"
            strokeWidth={10}
            strokeLinecap="butt"
            className={tone.stroke}
          />
        ) : null}
        {Array.from({ length: 13 }, (_, index) => {
          const deg = START + (SWEEP / 12) * index;
          const outer = polar(RADIUS - 11, deg);
          const inner = polar(RADIUS - (index % 3 === 0 ? 20 : 17), deg);
          const active = deg <= needleAngle + 0.01;
          return (
            <line
              key={index}
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              strokeWidth={index % 3 === 0 ? 2 : 1.1}
              strokeLinecap="round"
              className={active ? tone.stroke : 'stroke-border'}
              opacity={index % 3 === 0 ? 0.95 : 0.6}
            />
          );
        })}
        <line
          x1={tail.x}
          y1={tail.y}
          x2={tip.x}
          y2={tip.y}
          strokeWidth={3.4}
          strokeLinecap="round"
          className="stroke-foreground"
        />
        <circle cx={tip.x} cy={tip.y} r={2.2} className="fill-foreground" />
      </svg>
      <div className="pointer-events-none absolute inset-x-0 top-[44%] text-center">
        <div className="text-[34px] font-semibold leading-none tabular-nums text-foreground">{value}</div>
        {caption ? <div className="mt-1 text-meta tabular-nums text-muted-foreground">{caption}</div> : null}
      </div>
    </div>
  );
}
