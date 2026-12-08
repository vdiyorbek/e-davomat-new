import { useState } from 'react';
import { Check, Copy, Stethoscope } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/date';
import { diagnoseFaceAi } from '@/lib/terminals-api';
import type { FaceAiDiagnosticItem, FaceAiDiagnostics, FaceAiProbeResult } from '@/lib/terminals-api';
import { cn } from '@/lib/utils';

type ProbeStateKey = 'ok' | 'okTotal' | 'rejected' | 'notJson' | 'notImage' | 'silent' | 'stream' | 'stable' | 'unstable' | 'noJson';

type ProbeState = { tone: StatusTone; key: ProbeStateKey; total: number | null };

/** So‘rov turi: oddiy JSON, ro‘yxat (`result` = jami son), rasm (kadr) yoki barqarorlik (ketma-ket so‘rovlar hisobi). */
type ProbeKind = 'json' | 'list' | 'image' | 'stability';

/** Ro‘yxat so‘rovlari: `result` — muvaffaqiyat kodi emas, kameradagi jami son (hujjat 1.5). */
const LIST_PROBES = new Set(['persons', 'records', 'recordsTime']);

/**
 * Ro‘yxat so‘rovi javobi: kamera `success: false` desa yoki ma’lumot massivi bo‘lmasa-yu `result` 1 dan boshqa bo‘lsa —
 * rad etilgan. Aks holda `result` jami son: 1024 — «kamerada 1024 ta», xato emas. `result` = 1 bo‘lsa, bu jami (1 ta)
 * ham, muvaffaqiyat kodi ham bo‘lishi mumkin: jami ko‘rsatilmaydi.
 */
function listState(probe: FaceAiProbeResult): ProbeState {
    const rejected = probe.success === false || (probe.rows === null && probe.result !== null && probe.result !== 1);
    if (rejected) return { tone: 'warning', key: 'rejected', total: null };
    const total =
        probe.result !== null && probe.result !== 1 && (probe.rows === null || probe.result >= probe.rows) ? probe.result : null;
    return { tone: 'success', key: total === null ? 'ok' : 'okTotal', total };
}

/** Barqarorlik qatori: `result` — JSON kelgan so‘rovlar soni, `rows` — yuborilgan so‘rovlar soni. */
function stabilityState(probe: FaceAiProbeResult): ProbeState {
    const sent = probe.rows ?? 0;
    const json = probe.result ?? 0;
    if (sent > 0 && json === sent) return { tone: 'success', key: 'stable', total: null };
    return json > 0 ? { tone: 'warning', key: 'unstable', total: null } : { tone: 'danger', key: 'noJson', total: null };
}

/** Bitta so‘rov natijasini odam tushunadigan holatga aylantiradi. */
function probeState(probe: FaceAiProbeResult, kind: ProbeKind): ProbeState {
    if (kind === 'stability') return stabilityState(probe);
    if (probe.replied) {
        if (kind === 'list') return listState(probe);
        return probe.result === null || probe.result === 1
            ? { tone: 'success', key: 'ok', total: null }
            : { tone: 'warning', key: 'rejected', total: null };
    }
    // Kamera JSON/rasm o‘rniga video oqimini yubordi (80-portda API bilan birga ishlaydi): «JSON emas»dan aniqroq.
    if (probe.stream) return { tone: 'warning', key: 'stream', total: null };
    return probe.bytes > 0
        ? { tone: 'warning', key: kind === 'image' ? 'notImage' : 'notJson', total: null }
        : { tone: 'danger', key: 'silent', total: null };
}

/** `kind`: `image` — rasm (kadr) so‘rovi (javob JPEG bo‘lishi kerak), `list` — ro‘yxat so‘rovi, `stability` — ketma-ket so‘rovlar hisobi. */
function ProbeBadge({ probe, kind = 'json' }: { probe: FaceAiProbeResult; kind?: ProbeKind }) {
    const { t } = useTranslation();
    const state = probeState(probe, kind);
    return (
        <StatusBadge tone={state.tone}>
            {t(`terminals.faceDialog.diagnose.state.${state.key}`, { result: probe.result ?? '—', total: state.total ?? '—', rows: probe.rows ?? '—' })}
        </StatusBadge>
    );
}

/** Kadr so‘rovi urinishlari («Urinishlar: oqim, oqim, rasm» qatori serverdan keladi): faqat qayta urinilgan bo‘lsa, tilga moslab ko‘rsatiladi. */
function Attempts({ preview }: { preview: string }) {
    const { t } = useTranslation();
    const tokens = /^Urinishlar: (.+)$/m.exec(preview)?.[1].split(', ') ?? [];
    if (tokens.length < 2) return null;
    const kinds: Record<string, string> = { oqim: 'stream', rasm: 'image', xato: 'error' };
    const list = tokens.map((token) => (kinds[token] ? t(`terminals.faceDialog.diagnose.attempt.${kinds[token]}`) : token)).join(', ');
    return <span className="basis-full text-xs text-muted-foreground">{t('terminals.faceDialog.diagnose.attempts', { list })}</span>;
}

/** Kamera qaysi portda API bilan javob berayotganini ko‘rsatuvchi xulosa. */
function Verdict({ report }: { report: FaceAiDiagnostics }) {
    const { t } = useTranslation();
    const stability = report.items.find((item) => item.key === 'stability')?.probe;

    if (report.apiPort === null) {
        // Sozlangan portdan faqat video oqimi keldi: bu API porti emas, kameraning video/veb porti bo‘lishi mumkin.
        const streamOnly = report.ports.find((entry) => entry.configured)?.probe.stream === true;
        return (
            <Alert variant="destructive">
                <AlertDescription>
                    {streamOnly
                        ? t('terminals.faceDialog.diagnose.verdict.streamOnly', { host: report.host, port: report.port })
                        : t('terminals.faceDialog.diagnose.verdict.none', { host: report.host })}
                </AlertDescription>
            </Alert>
        );
    }
    if (report.apiPort !== report.port) {
        return (
            <Alert>
                <AlertDescription className="text-warning">
                    {t('terminals.faceDialog.diagnose.verdict.otherPort', { port: report.port, apiPort: report.apiPort })}
                </AlertDescription>
            </Alert>
        );
    }
    return (
        <div className="space-y-2">
            <Alert>
                <AlertDescription className="text-success">{t('terminals.faceDialog.diagnose.verdict.ok', { port: report.port })}</AlertDescription>
            </Alert>
            {/* Port to‘g‘ri, lekin ketma-ket so‘rovlarning bir qismi JSON o‘rniga video oqimiga tushdi (80-portda ikki xizmat). */}
            {stability?.stream && stability.replied && (
                <Alert>
                    <AlertDescription className="text-warning">{t('terminals.faceDialog.diagnose.verdict.mixed')}</AlertDescription>
                </Alert>
            )}
        </div>
    );
}

/** So‘rov tafsiloti: yo‘l, xato matni va javob boshi (ochiladigan qismning ichi). */
function ItemDetails({ item }: { item: FaceAiDiagnosticItem }) {
    const { t } = useTranslation();
    return (
        <div className="mt-2 space-y-1.5">
            <p className="font-mono text-xs break-all text-muted-foreground">
                {item.method} {item.path}
                {item.body ? `  [${item.body}]` : ''}
            </p>
            {item.key === 'stability' && item.probe.stream && (
                <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.diagnose.stabilityHint')}</p>
            )}
            {item.probe.error && <p className="text-xs break-words text-destructive">{item.probe.error}</p>}
            {item.probe.preview && (
                <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/30 p-2 font-mono text-[11px] break-all whitespace-pre-wrap">
                    {item.probe.preview}
                </pre>
            )}
        </div>
    );
}

/**
 * Diagnostika: server kameraga faqat-o‘qish so‘rovlarini yuboradi (hech narsa o‘zgarmaydi) va qaysi port /
 * so‘rov turiga javob berishini ko‘rsatadi. Natijani nusxalab yuborish mumkin (shaxsiy ma’lumotlar yashirilgan).
 */
export function FaceAiDiagnosticsPanel({ terminalId }: { terminalId: number }) {
    const { t } = useTranslation();
    const [report, setReport] = useState<FaceAiDiagnostics | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);

    async function run() {
        if (busy) return;
        setBusy(true);
        setError('');
        setCopied(false);
        try {
            setReport(await diagnoseFaceAi(terminalId));
        } catch (caught: unknown) {
            setReport(null);
            setError(caught instanceof Error ? caught.message : t('terminals.faceai.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function copy() {
        if (!report) return;
        try {
            await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    }

    // Kadr (rasm) so‘rovi har bir portda alohida yuboriladi, JSON so‘rovlar esa faqat terminal portiga.
    const jsonItems = report?.items.filter((item) => item.key !== 'snapshot') ?? [];
    const snapshotItems = report?.items.filter((item) => item.key === 'snapshot') ?? [];

    return (
        <section className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 basis-56">
                    <h3 className="text-sm font-semibold">{t('terminals.faceDialog.diagnose.title')}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{t('terminals.faceDialog.diagnose.hint')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {report && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => void copy()}>
                            {copied ? <Check aria-hidden="true" className="text-success" /> : <Copy aria-hidden="true" />}
                            {t('terminals.faceDialog.diagnose.copy')}
                        </Button>
                    )}
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
                        <Stethoscope aria-hidden="true" className={busy ? 'animate-pulse' : undefined} />
                        {busy ? t('terminals.faceDialog.diagnose.running') : t('terminals.faceDialog.diagnose.run')}
                    </Button>
                </div>
            </div>

            {busy && <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.diagnose.wait')}</p>}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}

            {report && !busy && (
                <div className="space-y-3">
                    <Verdict report={report} />
                    <p className="text-xs text-muted-foreground">
                        {t('terminals.faceDialog.diagnose.meta', {
                            host: report.host,
                            port: report.port,
                            time: formatDateTime(report.startedAt),
                            seconds: (report.durationMs / 1000).toFixed(1),
                        })}
                    </p>

                    <div className="space-y-1.5">
                        <h4 className="text-xs font-semibold text-muted-foreground">{t('terminals.faceDialog.diagnose.portsTitle')}</h4>
                        <ul className="divide-y rounded-lg border">
                            {report.ports.map((entry) => (
                                <li key={entry.port} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                                    <span className="font-mono font-semibold tabular-nums">{entry.port}</span>
                                    {entry.configured && (
                                        <StatusBadge tone="primary" dot={false}>
                                            {t('terminals.faceDialog.diagnose.configured')}
                                        </StatusBadge>
                                    )}
                                    <ProbeBadge probe={entry.probe} />
                                    <span className="text-xs tabular-nums text-muted-foreground">{entry.probe.ms} ms</span>
                                    {entry.probe.error && <span className="min-w-0 flex-1 text-xs break-words text-muted-foreground">{entry.probe.error}</span>}
                                </li>
                            ))}
                        </ul>
                    </div>

                    {jsonItems.length > 0 && (
                        <div className="space-y-1.5">
                            <h4 className="text-xs font-semibold text-muted-foreground">
                                {t('terminals.faceDialog.diagnose.itemsTitle', { port: report.port })}
                            </h4>
                            <ul className="divide-y rounded-lg border">
                                {jsonItems.map((item) => (
                                    <li key={item.key} className="px-3 py-2 text-sm">
                                        <details>
                                            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                                                <span className="font-medium">{t(`terminals.faceDialog.diagnose.items.${item.key}`, { defaultValue: item.key })}</span>
                                                <ProbeBadge probe={item.probe} kind={item.key === 'stability' ? 'stability' : LIST_PROBES.has(item.key) ? 'list' : 'json'} />
                                                <span className="text-xs tabular-nums text-muted-foreground">
                                                    {item.probe.ms} ms · {item.probe.bytes} B
                                                </span>
                                            </summary>
                                            <ItemDetails item={item} />
                                        </details>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {snapshotItems.length > 0 && (
                        <div className="space-y-1.5">
                            <h4 className="text-xs font-semibold text-muted-foreground">{t('terminals.faceDialog.diagnose.snapshotTitle')}</h4>
                            <p className={cn('text-xs', report.snapshotPort === null ? 'text-warning' : 'text-success')}>
                                {report.snapshotPort === null
                                    ? t('terminals.faceDialog.diagnose.verdict.snapshotNone')
                                    : t('terminals.faceDialog.diagnose.verdict.snapshotOk', { port: report.snapshotPort })}
                            </p>
                            <ul className="divide-y rounded-lg border">
                                {snapshotItems.map((item) => (
                                    <li key={item.port} className="px-3 py-2 text-sm">
                                        <details className="group">
                                            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                                                <span className="font-mono font-semibold tabular-nums">{item.port}</span>
                                                {item.port === report.port && (
                                                    <StatusBadge tone="primary" dot={false}>
                                                        {t('terminals.faceDialog.diagnose.configured')}
                                                    </StatusBadge>
                                                )}
                                                <ProbeBadge probe={item.probe} kind="image" />
                                                <span className="text-xs tabular-nums text-muted-foreground">
                                                    {item.probe.ms} ms · {item.probe.bytes} B
                                                </span>
                                                <Attempts preview={item.probe.preview} />
                                                {/* Kadr kelmagan bo‘lsa, sabab (HTTP sarlavhalari bilan) qatorni ochmasdan ham ko‘rinadi. */}
                                                {!item.probe.replied && item.probe.error && (
                                                    <span className="line-clamp-2 basis-full text-xs break-words text-muted-foreground group-open:hidden">{item.probe.error}</span>
                                                )}
                                            </summary>
                                            <ItemDetails item={item} />
                                        </details>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
