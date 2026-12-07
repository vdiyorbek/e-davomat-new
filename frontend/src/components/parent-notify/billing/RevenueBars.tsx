import { formatNumber } from '@/lib/date';

interface Bar {
    label: string;
    value: number;
    /** Sichqoncha ustiga olib borilganda ko‘rinadigan matn. */
    title: string;
}

/** Oddiy ustunli grafik (SVG). Rang — mavzu rangi, qiymatlar `title` va umumiy ta’rifda ham beriladi. */
export function RevenueBars({ bars, ariaLabel, height = 150 }: { bars: Bar[]; ariaLabel: string; height?: number }) {
    const max = Math.max(1, ...bars.map((bar) => bar.value));
    const width = 100;
    const gap = bars.length > 12 ? 0.8 : 3;
    const barWidth = (width - gap * (bars.length - 1)) / bars.length;
    return (
        <figure className="space-y-1">
            <p className="text-right text-[11px] text-muted-foreground tabular-nums">max: {formatNumber(max)}</p>
            <svg viewBox={`0 0 ${width} ${height / 4}`} preserveAspectRatio="none" role="img" aria-label={ariaLabel} className="h-40 w-full text-primary">
                <line x1="0" x2={width} y1={height / 4 - 0.25} y2={height / 4 - 0.25} stroke="currentColor" strokeOpacity="0.25" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
                {bars.map((bar, index) => {
                    const h = bar.value === 0 ? 0 : Math.max(1.2, (bar.value / max) * (height / 4 - 3));
                    return (
                        <rect key={bar.label} x={index * (barWidth + gap)} y={height / 4 - 0.5 - h} width={barWidth} height={h} rx="0.8" fill="currentColor" fillOpacity={bar.value === 0 ? 0.18 : 0.9}>
                            <title>{bar.title}</title>
                        </rect>
                    );
                })}
            </svg>
            <figcaption className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>{bars[0]?.label}</span>
                <span>{bars.at(-1)?.label}</span>
            </figcaption>
        </figure>
    );
}
