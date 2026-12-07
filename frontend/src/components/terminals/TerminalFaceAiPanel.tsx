import { useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { authorizedGet, authorizedPost } from '@/lib/auth-session';

interface FaceAiStatus {
    reachable: boolean;
    personsOnCamera: number | null;
    error?: string;
}

interface FaceAiSyncReport {
    processed: number;
    added: number;
    failed: number;
    skippedNoPhoto: number;
    totalCandidates: number;
    nextOffset: number | null;
    errors: Array<{ personId: number; pnfl: string; message: string }>;
}

interface Totals {
    processed: number;
    added: number;
    failed: number;
    skippedNoPhoto: number;
    total: number;
    errors: FaceAiSyncReport['errors'];
}

const BATCH = 50;

/**
 * FaceAI yuz kamerasi: ulanishni tekshirish va maktab shaxslarini kameraga yuklash
 * (faqat super administrator). Yuklash paketlab, ketma-ket amalga oshiriladi.
 */
export function TerminalFaceAiPanel({ terminalId }: { terminalId: number }) {
    const { t } = useTranslation();
    const [status, setStatus] = useState<FaceAiStatus | null>(null);
    const [checking, setChecking] = useState(false);
    const [running, setRunning] = useState(false);
    const [totals, setTotals] = useState<Totals | null>(null);
    const [error, setError] = useState('');

    async function check() {
        setChecking(true);
        setError('');
        try {
            setStatus(await authorizedGet<FaceAiStatus>(`/terminals/${terminalId}/faceai/status`));
        } catch (err) {
            setError(err instanceof Error ? err.message : t('terminals.faceai.failed'));
        } finally {
            setChecking(false);
        }
    }

    async function upload() {
        setRunning(true);
        setError('');
        const sum: Totals = { processed: 0, added: 0, failed: 0, skippedNoPhoto: 0, total: 0, errors: [] };
        setTotals(sum);
        try {
            let offset: number | null = 0;
            while (offset !== null) {
                const report: FaceAiSyncReport = await authorizedPost<FaceAiSyncReport>(
                    `/terminals/${terminalId}/faceai/sync`,
                    { offset, limit: BATCH },
                    180_000,
                );
                sum.processed += report.processed;
                sum.added += report.added;
                sum.failed += report.failed;
                sum.skippedNoPhoto += report.skippedNoPhoto;
                sum.total = report.totalCandidates;
                sum.errors = [...sum.errors, ...report.errors].slice(0, 30);
                setTotals({ ...sum });
                offset = report.nextOffset;
            }
            void check();
        } catch (err) {
            setError(err instanceof Error ? err.message : t('terminals.faceai.failed'));
        } finally {
            setRunning(false);
        }
    }

    return (
        <section className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
            <div>
                <h3 className="text-sm font-semibold">{t('terminals.faceai.title')}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t('terminals.faceai.hint')}</p>
            </div>

            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={checking || running} onClick={() => void check()}>
                    <RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} />
                    {t('terminals.faceai.check')}
                </Button>
                <Button type="button" size="sm" disabled={running} onClick={() => void upload()}>
                    <Upload aria-hidden="true" />
                    {running ? t('terminals.faceai.uploading') : t('terminals.faceai.upload')}
                </Button>
            </div>

            {status && (
                <p className="text-sm">
                    {status.reachable
                        ? t('terminals.faceai.reachable', { count: status.personsOnCamera ?? 0 })
                        : t('terminals.faceai.unreachable', { error: status.error ?? '' })}
                </p>
            )}

            {totals && (
                <div className="space-y-1 text-sm">
                    <p className="tabular-nums">
                        {t('terminals.faceai.progress', {
                            processed: totals.processed,
                            total: totals.total,
                            added: totals.added,
                            failed: totals.failed,
                            noPhoto: totals.skippedNoPhoto,
                        })}
                    </p>
                    {totals.errors.length > 0 && (
                        <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-destructive">
                            {totals.errors.map((item) => (
                                <li key={`${item.personId}-${item.message}`} className="[overflow-wrap:anywhere]">
                                    {item.pnfl}: {item.message}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </section>
    );
}
