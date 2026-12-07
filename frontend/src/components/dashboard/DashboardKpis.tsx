import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import type { DashboardKpi } from '@/types/dashboard';
import { formatCount, formatRate } from './viz';

/**
 * Solishtirilgan kunga nisbatan o‘zgarish. Foizda — «foiz bandi» (ikki foiz farqi), sonda — «N kishi ko‘proq/kamroq».
 * Yashil — yaxshilangan, qizil — yomonlashgan (kelmaganlar ko‘paysa yomon).
 */
function Delta({ current, previous, upIsGood = true, points = true, date }: { current: number | null; previous: number | null | undefined; upIsGood?: boolean; points?: boolean; date?: string | null }) {
    const { t } = useTranslation();
    if (current === null || previous === null || previous === undefined) return null;
    const diff = Math.round((current - previous) * 10) / 10;
    if (diff === 0) return <span className="text-xs text-muted-foreground">{t('dashboard.kpi.noChange')}</span>;
    const good = diff > 0 === upIsGood;
    const Icon = diff > 0 ? ArrowUp : ArrowDown;
    const amount = Math.abs(diff);
    const title = points
        ? t('dashboard.kpi.pointsHint', { from: formatRate(previous), to: formatRate(current), diff: amount.toLocaleString('uz-UZ') })
        : t('dashboard.kpi.moreHint', { date: date ?? '', n: formatCount(amount), dir: diff > 0 ? t('dashboard.kpi.more') : t('dashboard.kpi.less') });
    return (
        <span title={title} className={cn('inline-flex cursor-help items-center gap-0.5 text-xs font-medium tabular-nums', good ? 'text-success' : 'text-destructive')}>
            <Icon aria-hidden="true" className="size-3" />
            {points ? t(diff > 0 ? 'dashboard.kpi.rateUp' : 'dashboard.kpi.rateDown', { value: amount.toLocaleString('uz-UZ') }) : `${formatCount(amount)} ${diff > 0 ? t('dashboard.kpi.more') : t('dashboard.kpi.less')}`}
            <span className="sr-only">{good ? t('dashboard.kpi.better') : t('dashboard.kpi.worse')}</span>
        </span>
    );
}

function Tile({ label, value, hint, className }: { label: string; value: string; hint?: React.ReactNode; className?: string }) {
    return (
        <div className={cn('min-w-0 rounded-xl border bg-card p-3', className)}>
            <p className="truncate text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 font-heading text-xl font-bold">{value}</p>
            {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
        </div>
    );
}

/** Bitta guruh (o‘quvchilar yoki o‘qituvchilar) ko‘rsatkichlari: asosiy foiz + kartalar. */
export function KpiGroup({
    title,
    kpi,
    previous,
    previousLabel,
    hero,
    schoolsWithoutData = 0,
}: {
    title: string;
    kpi: DashboardKpi;
    previous: DashboardKpi | null;
    previousLabel: string | null;
    hero?: boolean;
    /** Bugun terminalidan ma’lumot kelmagan maktablar soni (izoh uchun). */
    schoolsWithoutData?: number;
}) {
    const { t } = useTranslation();
    const base = kpi.expected + kpi.noData;
    const strictRate = kpi.rate !== null && kpi.noData > 0 && base > 0 ? Math.round(((kpi.present + kpi.excused) / base) * 1000) / 10 : null;
    return (
        <section aria-label={title} className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                    <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
                    <p className={cn('font-heading font-bold', hero ? 'text-5xl' : 'text-3xl')}>{formatRate(kpi.rate)}</p>
                    {/* Ikkinchi foiz: terminali ishlamagan maktablardagi shaxslar «kelmagan» deb hisoblansa */}
                    {strictRate !== null && (
                        <p className="mt-1 text-xs text-muted-foreground" title={t('dashboard.kpi.strictHint')}>
                            {t('dashboard.kpi.strictRate', { value: formatRate(strictRate) })}
                        </p>
                    )}
                </div>
                <div className="text-right">
                    <Delta current={kpi.rate} previous={previous?.rate} date={previousLabel} />
                    {previousLabel && previous && (
                        <p className="text-xs text-muted-foreground">
                            {previous.rate !== null ? t('dashboard.kpi.vsValue', { date: previousLabel, value: formatRate(previous.rate) }) : t('dashboard.kpi.vs', { date: previousLabel })}
                        </p>
                    )}
                </div>
            </div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
                {/* Jami: hududdagi barcha shaxslar (dam olayotganlar ham) — «Kelgan / kutilgan» dan farqini tushuntirish uchun izoh bor */}
                <Tile
                    label={t('dashboard.kpi.total')}
                    value={formatCount(kpi.members)}
                    hint={kpi.dayOff > 0 ? t('dashboard.kpi.dayOffCount', { count: formatCount(kpi.dayOff) }) : undefined}
                    className="lg:col-span-3"
                />
                <Tile label={t('dashboard.kpi.present')} value={`${formatCount(kpi.present)} / ${formatCount(kpi.expected)}`} className="lg:col-span-3" />
                <Tile label={t('dashboard.kpi.absent')} value={formatCount(kpi.absent)} hint={<Delta current={kpi.absent} previous={previous?.absent} upIsGood={false} points={false} date={previousLabel} />} className="lg:col-span-2" />
                <Tile label={t('dashboard.kpi.excused')} value={formatCount(kpi.excused)} className="lg:col-span-2" />
                <Tile
                    className="col-span-2 lg:col-span-2"
                    label={t('dashboard.kpi.late')}
                    value={formatCount(kpi.late)}
                    hint={
                        <>
                            {kpi.lateRate !== null && <span className="block">{t('dashboard.kpi.lateShare', { value: formatRate(kpi.lateRate) })}</span>}
                            {/* Smenasi/dars vaqti belgilanmagan kishilar uchun kechikish hisoblanmaydi — shuni ochiq aytamiz */}
                            {kpi.present - kpi.lateEvaluated > 0 && (
                                <span className="block text-warning">{t('dashboard.kpi.lateNotEvaluated', { count: formatCount(kpi.present - kpi.lateEvaluated) })}</span>
                            )}
                        </>
                    }
                />
                {/* Terminali ishlamayotgan (ma’lumot kelmagan) maktablardagi shaxslar: «kelmagan» deb hisoblanmaydi, lekin ko‘rinib turadi — Jami shu bilan mos tushadi. */}
                {kpi.noData > 0 && (
                    <Tile
                        className="col-span-2 border-warning/40 bg-warning/5 lg:col-span-6"
                        label={t('dashboard.kpi.noDataTitle')}
                        value={formatCount(kpi.noData)}
                        hint={
                            schoolsWithoutData > 0
                                ? t('dashboard.kpi.noDataHintSchools', { schools: formatCount(schoolsWithoutData) })
                                : t('dashboard.kpi.noDataHint')
                        }
                    />
                )}
            </div>
            {kpi.unknown - kpi.noData > 0 ? (
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {kpi.unknown - kpi.noData > 0 && <span>{t('dashboard.kpi.unknown', { count: kpi.unknown - kpi.noData })}</span>}
                </p>
            ) : null}
        </section>
    );
}
