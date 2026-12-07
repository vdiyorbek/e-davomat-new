import { useId, useState } from 'react';
import { Loader2, ScanSearch, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/date';
import { deleteFaceAiPersons, scanFaceAiPersons } from '@/lib/terminals-api';
import type { FaceAiCameraScan, FaceAiCleanupSample, FaceAiDeleteInput, FaceAiDeleteResult } from '@/lib/terminals-api';

import { Stat } from './FaceAiStat';

interface Props {
    terminalId: number;
    /** Shu terminalga yuklash topshirig‘i ketayotgan bo‘lsa, o‘chirish taqiqlanadi (server ham rad etadi). */
    blocked: boolean;
    /** O‘chirishdan keyin tashqi ko‘rsatkichlarni (kameradagi sonni) yangilash uchun. */
    onChanged: () => void;
}

const SAMPLE_SHOWN = 8;

function SampleList({ items, total }: { items: FaceAiCleanupSample[]; total: number }) {
    const { t } = useTranslation();
    if (items.length === 0) return null;
    return (
        <ul className="divide-y rounded-lg border bg-background text-xs">
            {items.slice(0, SAMPLE_SHOWN).map((item) => (
                <li key={item.faceId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
                    <span className="font-mono">{item.pnfl ?? item.faceId}</span>
                    <span className="min-w-0 flex-1 break-words text-muted-foreground">{item.name ?? '—'}</span>
                </li>
            ))}
            {total > SAMPLE_SHOWN && (
                <li className="px-3 py-1.5 text-muted-foreground">{t('terminals.faceDialog.cleanup.more', { count: total - SAMPLE_SHOWN })}</li>
            )}
        </ul>
    );
}

/**
 * Kameradagi shaxslarni maktab ro‘yxati bilan solishtirish va keraksizlarini o‘chirish.
 * Maktab ro‘yxatidagilarga faqat «hammasini o‘chirish» tegadi (alohida so‘z bilan tasdiqlanadi).
 */
export function FaceAiCameraPersonsPanel({ terminalId, blocked, onChanged }: Props) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const allInputId = useId();
    const pnflInputId = useId();

    const [scan, setScan] = useState<FaceAiCameraScan | null>(null);
    const [scanning, setScanning] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<FaceAiDeleteResult | null>(null);
    const [allOpen, setAllOpen] = useState(false);
    const [typed, setTyped] = useState('');
    const [pnfl, setPnfl] = useState('');

    const busy = scanning || deleting;
    const word = t('terminals.faceDialog.cleanup.all.word');

    async function runScan() {
        if (busy) return;
        setScanning(true);
        setError('');
        try {
            setScan(await scanFaceAiPersons(terminalId));
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.cleanup.failed'));
        } finally {
            setScanning(false);
        }
    }

    /** O‘chirishni bajaradi, natijani ko‘rsatadi va kamerani qayta o‘qiydi (sonlar yangilansin). */
    async function remove(input: FaceAiDeleteInput) {
        if (busy) return;
        setDeleting(true);
        setError('');
        setResult(null);
        let refresh = true;
        try {
            setResult(await deleteFaceAiPersons(terminalId, input));
            setAllOpen(false);
            setTyped('');
            setPnfl('');
            onChanged();
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.cleanup.failed'));
            // Ko‘rsatilgan son eskirgan bo‘lsa, yangi sonlar bilan qayta ko‘rsatamiz.
            refresh = caught instanceof ApiError && caught.code === 'PREVIEW_STALE';
        } finally {
            setDeleting(false);
        }
        if (refresh) {
            try {
                setScan(await scanFaceAiPersons(terminalId));
            } catch {
                // Natija allaqachon ko‘rsatilgan: qayta o‘qish ixtiyoriy.
            }
        }
    }

    async function removeCategory(scope: 'STALE' | 'UNKNOWN') {
        if (!scan) return;
        const count = scope === 'STALE' ? scan.stale : scan.unknown;
        const ok = await confirm({
            title: t(`terminals.faceDialog.cleanup.confirm.${scope}.title`, { count }),
            description: t(`terminals.faceDialog.cleanup.confirm.${scope}.description`),
            confirmLabel: t('terminals.faceDialog.cleanup.confirm.button'),
            destructive: true,
        });
        if (ok) await remove({ scope, expectedCount: count });
    }

    async function removeOne() {
        const ok = await confirm({
            title: t('terminals.faceDialog.cleanup.one.confirmTitle', { pnfl }),
            description: t('terminals.faceDialog.cleanup.one.confirmDescription'),
            confirmLabel: t('terminals.faceDialog.cleanup.confirm.button'),
            destructive: true,
        });
        if (ok) await remove({ scope: 'ONE', pnfl });
    }

    const typedOk = scan !== null && typed.trim().toUpperCase() === word.toUpperCase();
    const pnflOk = /^\d{14}$/.test(pnfl);
    const removed = result ? Math.max(0, result.removed ?? result.deleted) : 0;

    return (
        <section className="space-y-4 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold">{t('terminals.faceDialog.cleanup.title')}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{t('terminals.faceDialog.cleanup.hint')}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void runScan()}>
                    {scanning ? <Loader2 aria-hidden="true" className="animate-spin" /> : <ScanSearch aria-hidden="true" />}
                    {scanning ? t('terminals.faceDialog.cleanup.scanning') : t('terminals.faceDialog.cleanup.scan')}
                </Button>
            </div>

            {scanning && <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.cleanup.scanWait')}</p>}
            {blocked && (
                <Alert>
                    <AlertDescription>{t('terminals.faceDialog.cleanup.blocked')}</AlertDescription>
                </Alert>
            )}
            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {result && (
                <Alert>
                    <AlertDescription className={result.failed > 0 || removed < result.requested ? 'text-warning' : 'text-success'}>
                        {result.scope === 'ONE' && removed === 0
                            ? t('terminals.faceDialog.cleanup.result.notFound')
                            : t('terminals.faceDialog.cleanup.result.summary', {
                                  removed: formatNumber(removed),
                                  requested: formatNumber(result.requested),
                                  before: result.before === null ? '—' : formatNumber(result.before),
                                  after: result.after === null ? '—' : formatNumber(result.after),
                              })}
                        {result.failed > 0 && (
                            <span className="mt-1 block text-xs">
                                {t('terminals.faceDialog.cleanup.result.failures', { count: result.failed })}{' '}
                                {result.failures
                                    .slice(0, 3)
                                    .map((failure) => `${failure.faceId}: ${failure.message}`)
                                    .join('; ')}
                            </span>
                        )}
                    </AlertDescription>
                </Alert>
            )}

            {scan && (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Stat label={t('terminals.faceDialog.cleanup.stats.onCamera')} value={formatNumber(scan.cameraTotal)} />
                        <Stat label={t('terminals.faceDialog.cleanup.stats.matched')} value={formatNumber(scan.matched)} />
                        <Stat label={t('terminals.faceDialog.cleanup.stats.stale')} value={formatNumber(scan.stale)} />
                        <Stat label={t('terminals.faceDialog.cleanup.stats.unknown')} value={formatNumber(scan.unknown)} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                        {t('terminals.faceDialog.cleanup.scannedAt', { time: formatDateTime(scan.scannedAt), school: formatNumber(scan.schoolPersons) })}
                    </p>
                    {!scan.complete && (
                        <Alert>
                            <AlertDescription className="text-warning">
                                {t('terminals.faceDialog.cleanup.incomplete', { listed: formatNumber(scan.listed), total: formatNumber(scan.cameraTotal) })}
                            </AlertDescription>
                        </Alert>
                    )}

                    <div className="space-y-2 rounded-lg border p-3">
                        <div>
                            <h4 className="text-sm font-medium">{t('terminals.faceDialog.cleanup.staleTitle')}</h4>
                            <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.cleanup.staleHint')}</p>
                        </div>
                        <SampleList items={scan.staleSample} total={scan.stale} />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="text-destructive"
                            disabled={busy || blocked || scan.stale === 0}
                            onClick={() => void removeCategory('STALE')}
                        >
                            <Trash2 aria-hidden="true" />
                            {t('terminals.faceDialog.cleanup.deleteStale', { count: scan.stale })}
                        </Button>
                    </div>

                    <div className="space-y-2 rounded-lg border p-3">
                        <div>
                            <h4 className="text-sm font-medium">{t('terminals.faceDialog.cleanup.unknownTitle')}</h4>
                            <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.cleanup.unknownHint')}</p>
                        </div>
                        <SampleList items={scan.unknownSample} total={scan.unknown} />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="text-destructive"
                            disabled={busy || blocked || scan.unknown === 0}
                            onClick={() => void removeCategory('UNKNOWN')}
                        >
                            <Trash2 aria-hidden="true" />
                            {t('terminals.faceDialog.cleanup.deleteUnknown', { count: scan.unknown })}
                        </Button>
                    </div>

                    <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                        <div>
                            <h4 className="text-sm font-medium text-destructive">{t('terminals.faceDialog.cleanup.all.title')}</h4>
                            <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.cleanup.all.hint', { count: scan.cameraTotal })}</p>
                        </div>
                        {allOpen ? (
                            <div className="space-y-1.5">
                                <Label htmlFor={allInputId}>{t('terminals.faceDialog.cleanup.all.label', { word })}</Label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <Input
                                        id={allInputId}
                                        value={typed}
                                        autoComplete="off"
                                        disabled={busy}
                                        placeholder={word}
                                        onChange={(event) => setTyped(event.target.value)}
                                        className="sm:max-w-56"
                                    />
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        disabled={busy || blocked || !typedOk || scan.cameraTotal === 0}
                                        onClick={() => void remove({ scope: 'ALL', expectedCount: scan.cameraTotal })}
                                    >
                                        {deleting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Trash2 aria-hidden="true" />}
                                        {deleting ? t('terminals.faceDialog.cleanup.deleting') : t('terminals.faceDialog.cleanup.all.submit', { count: scan.cameraTotal })}
                                    </Button>
                                    <Button type="button" variant="ghost" disabled={busy} onClick={() => { setAllOpen(false); setTyped(''); }}>
                                        {t('common.cancel')}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="text-destructive"
                                disabled={busy || blocked || scan.cameraTotal === 0}
                                onClick={() => setAllOpen(true)}
                            >
                                <Trash2 aria-hidden="true" />
                                {t('terminals.faceDialog.cleanup.all.open')}
                            </Button>
                        )}
                    </div>
                </div>
            )}

            <div className="space-y-1.5 border-t pt-4">
                <Label htmlFor={pnflInputId}>{t('terminals.faceDialog.cleanup.one.label')}</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                        id={pnflInputId}
                        value={pnfl}
                        inputMode="numeric"
                        maxLength={14}
                        autoComplete="off"
                        disabled={busy}
                        placeholder="12345678901234"
                        onChange={(event) => setPnfl(event.target.value.replace(/\D/g, ''))}
                        className="font-mono sm:max-w-56"
                    />
                    <Button type="button" variant="outline" disabled={busy || blocked || !pnflOk} onClick={() => void removeOne()}>
                        <Trash2 aria-hidden="true" />
                        {t('terminals.faceDialog.cleanup.one.submit')}
                    </Button>
                </div>
            </div>
            {dialog}
        </section>
    );
}
