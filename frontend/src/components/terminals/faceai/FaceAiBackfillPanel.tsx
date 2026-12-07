import { useId, useState } from 'react';
import { History, Loader2, ScanSearch } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { DatePicker } from '@/components/common/DatePicker';
import { SelectField } from '@/components/common/SelectField';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { addDays, formatDateTime, formatNumber, todayInTashkent } from '@/lib/date';
import { applyFaceAiBackfill, previewFaceAiBackfill } from '@/lib/terminals-api';
import type { FaceAiBackfillDay, FaceAiBackfillReport } from '@/lib/terminals-api';

import { Stat } from './FaceAiStat';

interface Props {
    terminalId: number;
    /** Voqealar qo‘shilgandan keyin tashqi ro‘yxatni (bugungi hodisalar) yangilash uchun. */
    onChanged: () => void;
}

/** Server ham shu chegarani tekshiradi. */
const MAX_DAYS = 14;
const DEFAULT_OFFSET = 300;

/** `300` → `UTC+05:00`. */
function offsetLabel(minutes: number): string {
    const abs = Math.abs(minutes);
    return `UTC${minutes < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function daysInRange(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const DAY_TONE: Record<FaceAiBackfillDay['status'], StatusTone> = {
    complete: 'success',
    partial: 'warning',
    pending: 'neutral',
};

const SKIPPED_ORDER = ['notRecognized', 'notPnfl', 'badTime', 'future', 'outOfRange', 'duplicates'] as const;

/** Vaqt zonasi tekshiruvi natijasi: bazadagi (push orqali kelgan) voqealar bilan solishtirish. */
function CalibrationNotice({ report, busy, onUseSuggested }: { report: FaceAiBackfillReport; busy: boolean; onUseSuggested: (minutes: number) => void }) {
    const { t } = useTranslation();
    const { calibration } = report;
    const suggested = calibration.suggestedOffsetMinutes;
    const params = {
        count: formatNumber(calibration.status === 'verified' ? calibration.exactMatches : calibration.shiftMatches),
        current: offsetLabel(report.utcOffsetMinutes),
        suggested: suggested === null ? '' : offsetLabel(suggested),
    };

    return (
        <Alert variant={calibration.status === 'mismatch' ? 'destructive' : 'default'}>
            <AlertDescription className={calibration.status === 'verified' ? 'text-success' : calibration.status === 'unverified' ? 'text-warning' : undefined}>
                <span className="block">{t(`terminals.faceDialog.backfill.calibration.${calibration.status}`, params)}</span>
                {calibration.status === 'unverified' && suggested !== null && calibration.shiftMatches > 0 && (
                    <span className="mt-1 block text-xs">{t('terminals.faceDialog.backfill.calibration.weakHint', params)}</span>
                )}
                {calibration.status !== 'verified' && suggested !== null && (
                    <Button type="button" size="sm" variant="outline" className="mt-2 text-foreground" disabled={busy} onClick={() => onUseSuggested(suggested)}>
                        {t('terminals.faceDialog.backfill.calibration.useSuggested', params)}
                    </Button>
                )}
            </AlertDescription>
        </Alert>
    );
}

/**
 * Kamera xotirasidagi kirish-chiqish yozuvlaridan tizimga tushmay qolganlarini tiklash.
 * «Tekshirish» faqat o‘qiydi; «Qo‘shish» faqat bazada yo‘q voqealarni yozadi, kameradagi ma’lumot o‘zgarmaydi.
 */
export function FaceAiBackfillPanel({ terminalId, onChanged }: Props) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const fromId = useId();
    const toId = useId();
    const offsetId = useId();
    const today = todayInTashkent();

    const [from, setFrom] = useState(() => addDays(today, -1));
    const [to, setTo] = useState(today);
    const [offset, setOffset] = useState(String(DEFAULT_OFFSET));
    const [report, setReport] = useState<FaceAiBackfillReport | null>(null);
    /** Hisobot qaysi kirish bilan olingan (o‘zgarsa, eskirgan hisoblanadi). */
    const [reportKey, setReportKey] = useState('');
    const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
    const [error, setError] = useState('');

    const inputsKey = (f: string, o: string, tt: string) => `${f}|${tt}|${o}`;
    const stale = report !== null && reportKey !== inputsKey(from, offset, to);
    const rangeDays = daysInRange(from, to);
    const rangeError =
        !from || !to
            ? ''
            : from > to
              ? t('terminals.faceDialog.backfill.errors.order')
              : rangeDays > MAX_DAYS
                ? t('terminals.faceDialog.backfill.errors.tooLong', { count: MAX_DAYS })
                : '';

    const offsetMinutes = Number(offset);
    const offsetOptions = Array.from({ length: 27 }, (_, i) => (i - 12) * 60);
    if (Number.isInteger(offsetMinutes) && !offsetOptions.includes(offsetMinutes)) offsetOptions.push(offsetMinutes);
    offsetOptions.sort((a, b) => a - b);

    async function runPreview(next: { from?: string; to?: string; offset?: string } = {}) {
        if (busy) return;
        const f = next.from ?? from;
        const tt = next.to ?? to;
        const o = next.offset ?? offset;
        setBusy('preview');
        setError('');
        try {
            const result = await previewFaceAiBackfill(terminalId, { from: f, to: tt, utcOffsetMinutes: Number(o) });
            setReport(result);
            setReportKey(inputsKey(f, o, tt));
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.backfill.failed'));
        } finally {
            setBusy(null);
        }
    }

    function applySuggestedOffset(minutes: number) {
        const next = String(minutes);
        setOffset(next);
        void runPreview({ offset: next });
    }

    function continueFrom(date: string) {
        setFrom(date);
        void runPreview({ from: date });
    }

    async function runApply() {
        if (!report || busy || stale) return;
        const unverified = report.calibration.status === 'unverified';
        const ok = await confirm({
            title: t('terminals.faceDialog.backfill.confirm.title', { count: formatNumber(report.missing) }),
            description: unverified ? t('terminals.faceDialog.backfill.confirm.unverified') : t('terminals.faceDialog.backfill.confirm.description'),
            confirmLabel: t('terminals.faceDialog.backfill.confirm.button'),
            destructive: unverified,
        });
        if (!ok) return;

        setBusy('apply');
        setError('');
        try {
            const result = await applyFaceAiBackfill(terminalId, {
                from: report.from,
                to: report.to,
                utcOffsetMinutes: report.utcOffsetMinutes,
                acceptUnverified: unverified,
            });
            setReport(result);
            onChanged();
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.backfill.failed'));
        } finally {
            setBusy(null);
        }
    }

    const skipped = report ? SKIPPED_ORDER.filter((name) => report.skipped[name] > 0) : [];
    const skippedTotal = report ? SKIPPED_ORDER.reduce((sum, name) => sum + report.skipped[name], 0) : 0;
    const canApply =
        report !== null &&
        !stale &&
        report.applied === null &&
        report.missing > 0 &&
        report.skipped.future === 0 &&
        report.calibration.status !== 'mismatch';

    return (
        <section className="space-y-4 rounded-xl border p-4">
            <div className="min-w-0">
                <h3 className="text-sm font-semibold">{t('terminals.faceDialog.backfill.title')}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t('terminals.faceDialog.backfill.hint')}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                    <Label htmlFor={fromId}>{t('terminals.faceDialog.backfill.from')}</Label>
                    <DatePicker id={fromId} value={from} max={today} disabled={busy !== null} onChange={(event) => setFrom(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor={toId}>{t('terminals.faceDialog.backfill.to')}</Label>
                    <DatePicker id={toId} value={to} max={today} disabled={busy !== null} onChange={(event) => setTo(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor={offsetId}>{t('terminals.faceDialog.backfill.offset')}</Label>
                    <SelectField
                        id={offsetId}
                        value={offset}
                        searchable={false}
                        disabled={busy !== null}
                        onValueChange={setOffset}
                        options={offsetOptions.map((minutes) => ({
                            value: String(minutes),
                            label: minutes === DEFAULT_OFFSET ? `${offsetLabel(minutes)} (${t('terminals.faceDialog.backfill.tashkent')})` : offsetLabel(minutes),
                        }))}
                    />
                </div>
            </div>
            <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.backfill.offsetHint', { count: MAX_DAYS })}</p>
            {rangeError && <p role="alert" className="text-sm text-destructive">{rangeError}</p>}

            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy !== null || !from || !to || rangeError !== ''} onClick={() => void runPreview()}>
                    {busy === 'preview' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <ScanSearch aria-hidden="true" />}
                    {busy === 'preview' ? t('terminals.faceDialog.backfill.previewing') : t('terminals.faceDialog.backfill.preview')}
                </Button>
                {report && (
                    <Button type="button" size="sm" disabled={busy !== null || !canApply} onClick={() => void runApply()}>
                        {busy === 'apply' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <History aria-hidden="true" />}
                        {busy === 'apply'
                            ? t('terminals.faceDialog.backfill.applying')
                            : t('terminals.faceDialog.backfill.apply', { count: formatNumber(report.missing) })}
                    </Button>
                )}
            </div>
            {busy && <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.backfill.wait')}</p>}

            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {report && (
                <div className="space-y-4">
                    {stale && (
                        <Alert>
                            <AlertDescription className="text-warning">{t('terminals.faceDialog.backfill.stale')}</AlertDescription>
                        </Alert>
                    )}

                    {report.applied && (
                        <Alert>
                            <AlertDescription className={report.applied.failed > 0 || report.applied.rebuildErrors.length > 0 ? 'text-warning' : 'text-success'}>
                                <span className="block">
                                    {t('terminals.faceDialog.backfill.result.summary', {
                                        inserted: formatNumber(report.applied.inserted),
                                        days: report.applied.rebuiltDays.join(', ') || '—',
                                    })}
                                </span>
                                {report.applied.failed > 0 && (
                                    <span className="mt-1 block text-xs">{t('terminals.faceDialog.backfill.result.failed', { count: report.applied.failed })}</span>
                                )}
                                {report.applied.rebuildErrors.length > 0 && (
                                    <span className="mt-1 block text-xs">
                                        {t('terminals.faceDialog.backfill.result.rebuildErrors', {
                                            days: report.applied.rebuildErrors.map((item) => item.date).join(', '),
                                        })}
                                    </span>
                                )}
                            </AlertDescription>
                        </Alert>
                    )}

                    {report.skipped.future > 0 && (
                        <Alert variant="destructive">
                            <AlertDescription>{t('terminals.faceDialog.backfill.future', { count: formatNumber(report.skipped.future) })}</AlertDescription>
                        </Alert>
                    )}

                    <CalibrationNotice report={report} busy={busy !== null} onUseSuggested={applySuggestedOffset} />

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Stat label={t('terminals.faceDialog.backfill.stats.fetched')} value={formatNumber(report.fetched)} />
                        <Stat label={t('terminals.faceDialog.backfill.stats.have')} value={formatNumber(report.alreadyHave)} />
                        <Stat label={t('terminals.faceDialog.backfill.stats.missing')} value={formatNumber(report.missing)} />
                        <Stat label={t('terminals.faceDialog.backfill.stats.skipped')} value={formatNumber(skippedTotal)} />
                    </div>

                    {report.fetched === 0 && report.complete && <p className="text-sm text-muted-foreground">{t('terminals.faceDialog.backfill.empty')}</p>}

                    {(report.oldest || report.newest) && (
                        <ul className="space-y-1 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                            {(['oldest', 'newest'] as const).map((edge) => {
                                const value = report[edge];
                                if (!value) return null;
                                return (
                                    <li key={edge} className="flex flex-wrap gap-x-2">
                                        <span className="font-medium">{t(`terminals.faceDialog.backfill.edges.${edge}`)}:</span>
                                        <span className="font-mono tabular-nums">{value.camera}</span>
                                        <span className="text-muted-foreground">→ {t('terminals.faceDialog.backfill.edges.interpreted', { time: value.interpreted })}</span>
                                    </li>
                                );
                            })}
                            <li className="text-muted-foreground">{t('terminals.faceDialog.backfill.edges.now', { time: formatDateTime(report.generatedAt) })}</li>
                        </ul>
                    )}

                    <ul className="divide-y rounded-lg border text-sm">
                        {report.days.map((day) => (
                            <li key={day.date} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                                <span className="font-mono tabular-nums">{day.date}</span>
                                <StatusBadge tone={DAY_TONE[day.status]} dot={false}>
                                    {t(`terminals.faceDialog.backfill.days.status.${day.status}`)}
                                </StatusBadge>
                                <span className="ml-auto flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                                    <span>{t('terminals.faceDialog.backfill.days.records', { count: formatNumber(day.records) })}</span>
                                    <span>{t('terminals.faceDialog.backfill.days.have', { count: formatNumber(day.alreadyHave) })}</span>
                                    <span className={day.missing > 0 ? 'font-semibold text-foreground' : undefined}>
                                        {t('terminals.faceDialog.backfill.days.missing', { count: formatNumber(day.missing) })}
                                    </span>
                                </span>
                            </li>
                        ))}
                    </ul>

                    {!report.complete && report.nextFrom && (
                        <Alert>
                            <AlertDescription className="text-warning">
                                <span className="block">{t('terminals.faceDialog.backfill.incomplete', { date: report.nextFrom })}</span>
                                <Button type="button" size="sm" variant="outline" className="mt-2 text-foreground" disabled={busy !== null} onClick={() => continueFrom(report.nextFrom!)}>
                                    {t('terminals.faceDialog.backfill.continue', { date: report.nextFrom })}
                                </Button>
                            </AlertDescription>
                        </Alert>
                    )}

                    {skipped.length > 0 && (
                        <div className="space-y-1">
                            <h4 className="text-xs font-semibold text-muted-foreground">{t('terminals.faceDialog.backfill.skippedTitle')}</h4>
                            <ul className="space-y-0.5 text-xs text-muted-foreground">
                                {skipped.map((name) => (
                                    <li key={name}>
                                        <span className="font-semibold tabular-nums text-foreground">{formatNumber(report.skipped[name])}</span>{' '}
                                        {t(`terminals.faceDialog.backfill.skipped.${name}`, { types: report.skippedTypes.join(', ') || '—' })}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
            {dialog}
        </section>
    );
}
