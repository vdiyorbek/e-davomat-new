/** Xarita va jadval rang bosqichlari: davomat foizi chegaralari. */
export const RATE_BREAKS = [70, 80, 90, 95] as const;

export function rateBin(rate: number | null | undefined): number | null {
    if (rate === null || rate === undefined) return null;
    const index = RATE_BREAKS.findIndex((limit) => rate < limit);
    return index === -1 ? RATE_BREAKS.length : index;
}

/**
 * Sinf katakchalari: davomat foiziga qarab silliq gradient (qizil → sariq → yashil).
 * Ranglar dizayner tanlagan gradient bekatlari: qizil #D71919, sariq #DCE147, yashil #1FE066.
 * 56% va undan past — to‘liq qizil, 86% va undan yuqori — to‘liq yashil, o‘rtasi (71%) — sariq.
 */
export const CLASS_GRADIENT = {
    redAt: 56,
    greenAt: 86,
    red: [0xd7, 0x19, 0x19],
    yellow: [0xdc, 0xe1, 0x47],
    green: [0x1f, 0xe0, 0x66],
} as const;

type Rgb = readonly [number, number, number];

const mix = (from: Rgb, to: Rgb, t: number): [number, number, number] => [
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
];

function luminance([r, g, b]: Rgb): number {
    const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Foizga mos gradient rangi va unga o‘qiladigan yozuv rangi (kontrast yuqori bo‘lganini tanlaydi). */
export function classGradientColor(rate: number | null | undefined): { background: string; color: string } | null {
    if (rate === null || rate === undefined || Number.isNaN(rate)) return null;
    const { redAt, greenAt, red, yellow, green } = CLASS_GRADIENT;
    const t = Math.min(1, Math.max(0, (rate - redAt) / (greenAt - redAt)));
    const rgb = t < 0.5 ? mix(red, yellow, t * 2) : mix(yellow, green, (t - 0.5) * 2);
    const light = mix(rgb, [255, 255, 255], 0.14);
    const lum = luminance(rgb);
    const whiteContrast = 1.05 / (lum + 0.05);
    const darkContrast = (lum + 0.05) / (luminance([20, 24, 12]) + 0.05);
    return {
        // Yengil diagonal gradient: katak «yassi» ko‘rinmasin, lekin asosiy rang aniq bo‘lsin.
        background: `linear-gradient(135deg, rgb(${rgb.join(',')}), rgb(${light.join(',')}))`,
        color: whiteContrast >= darkContrast ? '#ffffff' : '#14180c',
    };
}

/** Gradient yo‘lagi (izoh uchun): chapdan o‘ngga qizil → sariq → yashil. */
export const CLASS_GRADIENT_CSS = `linear-gradient(90deg, rgb(${CLASS_GRADIENT.red.join(',')}), rgb(${CLASS_GRADIENT.yellow.join(',')}), rgb(${CLASS_GRADIENT.green.join(',')}))`;

export function binFill(bin: number | null): string {
    return bin === null ? 'var(--viz-nodata)' : `var(--viz-seq-${bin + 1})`;
}

/** Rang ustidagi matn: och bosqichlarda qora, to‘qlarida oq. */
export function binInk(bin: number | null, dark: boolean): string {
    if (bin === null) return 'var(--foreground)';
    const light = dark ? bin >= 3 : bin <= 1;
    return light ? '#0b0b0b' : '#ffffff';
}

export function formatRate(rate: number | null | undefined): string {
    return rate === null || rate === undefined ? '—' : `${rate.toLocaleString('uz-UZ', { maximumFractionDigits: 1 })}%`;
}

export function formatCount(value: number): string {
    return value.toLocaleString('uz-UZ').replace(/\u00a0/g, ' ');
}
