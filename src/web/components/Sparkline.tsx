import { useId } from 'react';
import { formatFullNumber } from '../utils/format';

interface SparklineProps {
  data: { date: string; stars: number }[];
  width?: number;
  height?: number;
}

export function Sparkline({ data, width = 108, height = 32 }: SparklineProps) {
  const gid = useId().replace(/:/g, '');

  if (!data || data.length === 0) {
    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="opacity-60">
        <line x1={4} y1={height / 2} x2={width - 4} y2={height / 2} stroke="currentColor" className="text-muted" strokeWidth="1.2" strokeDasharray="3 3" />
        <title>Star 快照走势：暂无历史点，明日采集后开始绘制</title>
      </svg>
    );
  }

  const padX = 4;
  const padY = 5;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const values = data.map((d) => d.stars);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);

  const coords = data.map((d, i) => {
    const x = data.length === 1 ? width - padX - 3 : padX + (i / (data.length - 1)) * innerW;
    const y = padY + innerH - ((d.stars - min) / span) * innerH;
    return { x, y, ...d };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPoints = `${first.x.toFixed(1)},${height - padY} ${polylinePoints} ${last.x.toFixed(1)},${height - padY}`;

  const isDown = data.length > 1 && data[data.length - 1].stars < data[0].stars;
  const isFlat = data.length === 1 || max === min;
  const color = isDown ? '#f85149' : isFlat ? 'rgb(var(--color-accent))' : 'rgb(var(--color-gain))';

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible select-none" aria-label="近 N 日 Star 增长走势">
      <defs>
        <linearGradient id={`sg-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {data.length > 1 && (
        <>
          <polygon points={areaPoints} fill={`url(#sg-${gid})`} />
          <polyline points={polylinePoints} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      <circle cx={last.x} cy={last.y} r="2.6" fill={color} />
      {coords.map((c, idx) => (
        <circle key={`${c.date}-${idx}`} cx={c.x} cy={c.y} r="7" fill="transparent">
          <title>{`${c.date}\n总 Star：${formatFullNumber(c.stars)}`}</title>
        </circle>
      ))}
    </svg>
  );
}
