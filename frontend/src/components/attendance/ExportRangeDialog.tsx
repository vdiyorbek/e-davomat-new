import { useState } from 'react';
import { AlertTriangle, Download, History, Loader2, Rows3, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DatePicker } from '@/components/common/DatePicker';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { createExportJob, downloadExportJob, listExportJobs } from '@/lib/export-jobs';
import { todayInTashkent } from '@/lib/date';
import { cn } from '@/lib/utils';

import { ExportHistory } from './ExportHistory';

const MAX_DAYS = 31;

export type ExportFormat = 'rows' | 'summary';

function daysBetween(from: string, to: string): number {
    return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000) + 1;
}

function shift(iso: string, days: number): string {
    const value = new Date(`${iso}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

type PresetKey = 'oneDay' | 'week' | 'month' | 'thisMonth' | 'lastMonth';

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Ro‘yxatda tanlangan kun — davrning boshlang‘ich qiymati. */
    date: string;
    /** Ro‘yxatda davr tanlangan bo‘lsa — uning oxiri. */
    dateTo?: string;
    /** Eksportga qo‘llanadigan faol filtrlar (yorliqlar). */
    filters: string[];
    /** Holat filtri tanlanganmi (jamlamada qo‘llanmaydi). */
    statusFilter: boolean;
    mode: 'students' | 'teachers';
    /** So‘rov filtrlari (sana va sahifalashsiz). */
    filterQuery: Record<string, string>;
    /** Dialog tarix bo‘limi bilan ochilsinmi. */
    initialTab?: 'new' | 'history';
}

const SAMPLE: Record<ExportFormat, string[][]> = {
    rows: [
        ['Sana', 'F.I.Sh.', 'Kirish', 'Holat'],
        ['16.11', 'Karimov A.', '08:10', 'Kelgan'],
    ],
    summary: [
        ['F.I.Sh.', '16.11', '17.11', '…', 'Jami'],
        ['Karimov A.', '08:10', 'Kelmagan', '…', '1 / 1'],
    ],
};

/** Excelga yuklash: fayl turi, davr (≤31 kun) va nima yuklanishi. */
export function ExportRangeDialog({ open, onOpenChange, date, dateTo, filters, statusFilter, mode, filterQuery, initialTab = 'new' }: Props) {
    const { t } = useTranslation();
    const today = todayInTashkent();
    const [from, setFrom] = useState(date);
    const [to, setTo] = useState(dateTo ?? date);
    // Ro‘yxatda davr ochiq bo‘lsa — jamlama, aks holda kunma-kun qatorlar.
    const [format, setFormat] = useState<ExportFormat>(dateTo ? 'summary' : 'rows');

    const [tab, setTab] = useState<'new' | 'history'>(initialTab);
    const [exporting, setExporting] = useState(false);
    const [message, setMessage] = useState('');
    const [failure, setFailure] = useState('');

    async function submit() {
        setExporting(true);
        setFailure('');
        setMessage('');
        try {
            const query: Record<string, string | number> = { ...filterQuery, date: from };
            if (format === 'summary' || to !== from) query.dateTo = to;
            if (format === 'summary') delete query.attendanceStatus;
            const created = await createExportJob({
                kind: format === 'summary' ? 'SUMMARY' : 'ROWS',
                membershipType: mode === 'teachers' ? 'TEACHER' : 'STUDENT',
                query,
            });
            let job = created.job;
            // Kichik hajm: tayyor bo‘lguncha kutamiz va faylni o‘zi yuklaymiz.
            if (created.quick || job.status === 'DONE') {
                for (let attempt = 0; attempt < 40 && job.status !== 'DONE' && (job.status === 'QUEUED' || job.status === 'RUNNING'); attempt++) {
                    await new Promise((resolve) => window.setTimeout(resolve, 1000));
                    const list = await listExportJobs();
                    job = list.items.find((item) => item.id === job.id) ?? job;
                }
                if (job.status === 'DONE') {
                    await downloadExportJob(job);
                    onOpenChange(false);
                    return;
                }
                if (job.status === 'FAILED') {
                    setFailure(job.error ?? t('attendance.exportFailed'));
                    return;
                }
            }
            setMessage(created.reused ? t('attendance.exportRange.reused') : t('attendance.exportRange.started'));
            setTab('history');
        } catch (cause: unknown) {
            setFailure(cause instanceof Error ? cause.message : t('attendance.exportFailed'));
        } finally {
            setExporting(false);
        }
    }

    const days = from && to ? daysBetween(from, to) : 0;
    const error = !from || !to ? t('attendance.exportRange.required') : days < 1 ? t('attendance.exportRange.order') : days > MAX_DAYS ? t('attendance.exportRange.tooLong', { max: MAX_DAYS }) : '';

    const anchor = date > today ? today : date;
    const monthStart = `${today.slice(0, 8)}01`;
    const lastMonthEnd = shift(monthStart, -1);
    const presets: { key: PresetKey; from: string; to: string }[] = [
        { key: 'oneDay', from: anchor, to: anchor },
        { key: 'week', from: shift(anchor, -6), to: anchor },
        { key: 'month', from: shift(anchor, -29), to: anchor },
        { key: 'thisMonth', from: monthStart, to: today },
        { key: 'lastMonth', from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
    ];

    const formats: { value: ExportFormat; icon: typeof Rows3 }[] = [
        { value: 'rows', icon: Rows3 },
        { value: 'summary', icon: Table2 },
    ];

    return (
        <Dialog open={open} onOpenChange={(next) => !exporting && onOpenChange(next)}>
            <DialogContent className="max-h-[92dvh] gap-5 overflow-y-auto sm:max-w-lg" onOpenAutoFocus={(event) => event.preventDefault()}>
                <DialogHeader>
                    <DialogTitle>{t('attendance.exportRange.title')}</DialogTitle>
                    <DialogDescription>{tab === 'new' ? t('attendance.exportRange.description') : t('attendance.exportRange.historyEmptyHint')}</DialogDescription>
                </DialogHeader>

                <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
                    {(['new', 'history'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            role="tab"
                            aria-selected={tab === value}
                            onClick={() => setTab(value)}
                            className={cn(
                                'flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors',
                                tab === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                            )}
                        >
                            {value === 'history' && <History aria-hidden="true" className="size-4" />}
                            {t(value === 'new' ? 'attendance.exportRange.tabNew' : 'attendance.exportRange.tabHistory')}
                        </button>
                    ))}
                </div>

                {message && tab === 'history' && (
                    <p role="status" className="rounded-lg bg-primary/10 px-3 py-2 text-sm">
                        {message}
                    </p>
                )}

                {tab === 'history' && <ExportHistory visible={open} />}

                <div className={cn('space-y-5', tab !== 'new' && 'hidden')}>
                {/* 1. Fayl turi */}
                <fieldset className="grid gap-2 sm:grid-cols-2">
                    <legend className="mb-2 text-sm font-semibold">{t('attendance.exportRange.format')}</legend>
                    {formats.map(({ value, icon: Icon }) => {
                        const active = format === value;
                        return (
                            <label
                                key={value}
                                className={cn(
                                    'flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/50',
                                    active ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
                                )}
                            >
                                <input type="radio" name="export-format" value={value} checked={active} onChange={() => setFormat(value)} className="sr-only" />
                                <span className="flex items-center gap-2 text-sm font-semibold">
                                    <Icon aria-hidden="true" className={cn('size-4', active ? 'text-primary' : 'text-muted-foreground')} />
                                    {t(`attendance.exportRange.format_${value}`)}
                                </span>
                                <span className="text-xs text-muted-foreground">{t(`attendance.exportRange.format_${value}_hint`)}</span>
                                <span aria-hidden="true" className="overflow-hidden rounded-md border bg-card text-[10px] leading-4 text-muted-foreground">
                                    {SAMPLE[value].map((row, index) => (
                                        <span key={index} className={cn('grid grid-flow-col auto-cols-fr gap-1 px-1.5 py-0.5', index === 0 && 'bg-muted font-semibold text-foreground')}>
                                            {row.map((cell, i) => (
                                                <span key={i} className="truncate">{cell}</span>
                                            ))}
                                        </span>
                                    ))}
                                </span>
                            </label>
                        );
                    })}
                </fieldset>

                {/* 2. Davr */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold">{t('attendance.exportRange.period')}</p>
                    <div className="flex flex-wrap gap-2">
                        {presets.map((preset) => {
                            const active = from === preset.from && to === preset.to;
                            return (
                                <Button
                                    key={preset.key}
                                    type="button"
                                    size="sm"
                                    variant={active ? 'default' : 'outline'}
                                    aria-pressed={active}
                                    onClick={() => {
                                        setFrom(preset.from);
                                        setTo(preset.to);
                                    }}
                                >
                                    {t(`attendance.exportRange.${preset.key}`)}
                                </Button>
                            );
                        })}
                    </div>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2 max-sm:grid-cols-1">
                        <Field label={t('attendance.exportRange.from')}>
                            <DatePicker value={from} max={today} onChange={(event) => setFrom(event.target.value)} />
                        </Field>
                        <span
                            className={cn(
                                'mb-2.5 hidden h-6 items-center rounded-full px-2 text-xs font-semibold tabular-nums sm:inline-flex',
                                error ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground',
                            )}
                        >
                            {days > 0 ? t('attendance.exportRange.days', { count: days }) : '—'}
                        </span>
                        <Field label={t('attendance.exportRange.to')}>
                            <DatePicker value={to} max={today} onChange={(event) => setTo(event.target.value)} />
                        </Field>
                    </div>
                    {error ? (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    ) : (
                        <p className="text-xs text-muted-foreground sm:hidden">{t('attendance.exportRange.days', { count: days })}</p>
                    )}
                </div>

                {/* 3. Nima yuklanadi */}
                <div className="space-y-2 rounded-xl bg-muted/40 p-3">
                    <p className="text-sm font-semibold">{t('attendance.exportRange.scope')}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {filters.length > 0 ? (
                            filters.map((label) => (
                                <span key={label} className="rounded-md border bg-card px-2 py-0.5 text-xs font-medium">
                                    {label}
                                </span>
                            ))
                        ) : (
                            <span className="text-xs text-muted-foreground">{t('attendance.exportRange.scopeAll')}</span>
                        )}
                    </div>
                    {format === 'summary' && statusFilter && (
                        <p className="flex items-start gap-1.5 text-xs text-foreground">
                            <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
                            {t('attendance.exportRange.statusIgnored')}
                        </p>
                    )}
                    {days > 7 && <p className="text-xs text-muted-foreground">{t('attendance.exportRange.slow')}</p>}
                </div>

                {failure && (
                    <p role="alert" className="text-sm text-destructive">
                        {failure}
                    </p>
                )}

                <DialogFooter className="max-sm:flex-col-reverse">
                    <Button type="button" variant="outline" disabled={exporting} onClick={() => onOpenChange(false)}>
                        {t('common.cancel')}
                    </Button>
                    <Button type="button" disabled={Boolean(error) || exporting} onClick={() => void submit()}>
                        {exporting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" />}
                        {exporting ? t('attendance.exportRange.preparing') : t('attendance.exportRange.download')}
                    </Button>
                </DialogFooter>
                </div>
            </DialogContent>
        </Dialog>
    );
}
