import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorState, LoadingState } from '@/components/common/states';
import { useTheme } from '@/hooks/useTheme';
import { matchUnits, useUzbekistanGeo } from '@/lib/geo';
import type { DashboardChild, DashboardOverview } from '@/types/dashboard';
import { RATE_BREAKS, binFill, binInk, formatCount, formatRate, rateBin } from './viz';

/**
 * Viloyatlarning «plitkali» joylashuvi (kartogramma): hamma hudud bir xil kattalikda, lekin
 * joylashuvi haqiqiy xaritaga o‘xshash. Toshkent shahri kabi kichik hududlar ham aniq ko‘rinadi.
 * [ustun, qator] — 0 dan boshlanadi.
 */
const REGION_CELLS: Record<string, [number, number]> = {
    'UZ-QR': [0, 0],
    'UZ-NW': [1, 0],
    'UZ-JI': [2, 0],
    'UZ-SI': [3, 0],
    'UZ-TO': [4, 0],
    'UZ-NG': [5, 0],
    'UZ-XO': [0, 1],
    'UZ-BU': [1, 1],
    'UZ-SA': [2, 1],
    'UZ-TK': [3, 1],
    'UZ-FA': [5, 1],
    'UZ-AN': [6, 1],
    'UZ-QA': [2, 2],
    'UZ-SU': [3, 2],
};

interface Props {
    overview: DashboardOverview;
    onSelect: (child: DashboardChild) => void;
}

function Tile({ child, label, dark, cell, onSelect }: { child: DashboardChild; label: string; dark: boolean; cell?: [number, number]; onSelect: (child: DashboardChild) => void }) {
    const { t } = useTranslation();
    const rate = child.students.rate;
    const bin = rateBin(rate);
    const style = {
        background: bin === null ? undefined : binFill(bin),
        color: bin === null ? undefined : binInk(bin, dark),
        ...(cell ? { '--c': cell[0] + 1, '--r': cell[1] + 1 } : {}),
    } as React.CSSProperties;
    return (
        <button
            type="button"
            onClick={() => onSelect(child)}
            style={style}
            title={`${child.name}: ${formatRate(rate)}`}
            aria-label={t('dashboard.map.unitLabel', { name: child.name, rate: formatRate(rate) })}
            className={
                'group flex min-h-24 min-w-0 flex-col justify-between rounded-2xl border p-2.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ' +
                (bin === null ? 'text-foreground bg-muted/40 [background-image:repeating-linear-gradient(45deg,transparent,transparent_6px,color-mix(in_oklab,var(--viz-nodata-ink)_22%,transparent)_6px,color-mix(in_oklab,var(--viz-nodata-ink)_22%,transparent)_7px)] ' : 'border-transparent ') +
                (cell ? 'sm:[grid-column:var(--c)] sm:[grid-row:var(--r)]' : '')
            }
        >
            <span className="line-clamp-2 text-[11px] leading-4 font-semibold opacity-90">{label}</span>
            <span>
                <span className="block font-heading text-xl leading-none font-bold tabular-nums">{rate === null ? '—' : formatRate(rate)}</span>
                <span className="mt-1 block truncate text-[10px] leading-3 tabular-nums opacity-80">
                    {formatCount(child.students.present)} / {formatCount(child.students.expected)}
                </span>
            </span>
        </button>
    );
}

/** Xaritaning ikkinchi ko‘rinishi: bir xil kattalikdagi plitkalar, katta raqamlar bilan. */
export function RegionTileMap({ overview, onSelect }: Props) {
    const { t, i18n } = useTranslation();
    const { resolved } = useTheme();
    const { geo, error } = useUzbekistanGeo();
    const resolvedLanguage = i18n.resolvedLanguage ?? 'uz';
    const language = (['kk', 'ky', 'tg'].includes(resolvedLanguage) ? 'ru' : resolvedLanguage) as 'uz' | 'uz-Cyrl' | 'ru' | 'en';
    const country = overview.scope.level === 'COUNTRY';

    const layout = useMemo(() => {
        if (!country || !geo) return null;
        const shapes = geo.regions.map((r) => ({ id: r.id, names: [r.name.uz, r.name.en, r.name.ru, r.name['uz-Cyrl']] }));
        const match = matchUnits(overview.children, shapes);
        return { match, names: new Map(geo.regions.map((r) => [r.id, r.shortName[language] ?? r.shortName.uz])) };
    }, [country, geo, overview.children, language]);

    if (country && error) return <ErrorState message={t('dashboard.map.loadFailed')} />;
    if (country && !layout) return <LoadingState rows={4} />;

    // Respublika darajasida — geografik joylashuv; quyi darajalarda — nom bo‘yicha oddiy to‘r.
    const items = [...overview.children].sort((a, b) => a.name.localeCompare(b.name, language));
    const placed = new Set<number>();
    const tiles = items.map((child) => {
        const shapeId = layout?.match.get(child.id);
        const cell = shapeId ? REGION_CELLS[shapeId] : undefined;
        if (cell) placed.add(child.id);
        return { child, cell, label: (shapeId && layout?.names.get(shapeId)) || child.name };
    });
    const geographic = country && placed.size >= Math.ceil(overview.children.length * 0.6);

    return (
        <div className="space-y-3">
            <div
                className={
                    geographic
                        ? 'grid grid-cols-2 gap-2 sm:grid-cols-7 sm:[grid-template-rows:repeat(3,minmax(6rem,auto))]'
                        : 'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4'
                }
                role="group"
                aria-label={t('dashboard.map.tilesLabel')}
            >
                {tiles.map(({ child, cell, label }) => (
                    <Tile key={child.id} child={child} label={label} dark={resolved === 'dark'} cell={geographic ? cell : undefined} onSelect={onSelect} />
                ))}
            </div>
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label={t('dashboard.map.legend')}>
                {[...RATE_BREAKS, null].map((limit, index) => (
                    <li key={index} className="flex items-center gap-1.5">
                        <span aria-hidden="true" className="size-3 rounded-sm" style={{ background: binFill(index) }} />
                        {index === 0 ? `< ${RATE_BREAKS[0]}%` : limit === null ? `≥ ${RATE_BREAKS[RATE_BREAKS.length - 1]}%` : `${RATE_BREAKS[index - 1]}–${limit}%`}
                    </li>
                ))}
            </ul>
        </div>
    );
}
