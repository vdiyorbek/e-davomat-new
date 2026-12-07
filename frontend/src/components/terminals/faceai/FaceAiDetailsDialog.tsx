import { useState } from 'react';
import { Archive, ArchiveRestore, Check, Copy, ExternalLink, Info, KeyRound, Loader2, Pencil, RefreshCw, ScanFace, Send, Users, Waypoints } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/date';
import { applyFaceAiSettings, generatePushToken } from '@/lib/terminals-api';
import type { FaceAiSettingsResult, PushTokenResponse } from '@/lib/terminals-api';
import type { Terminal } from '@/types/terminal';

import { BulkPersonSyncPanel } from '../BulkPersonSyncPanel';
import { CancelBatchButton } from '../CancelBatchButton';
import { TerminalStatusTimeline } from '../TerminalStatusTimeline';
import { isArchived } from '../terminal-status';
import { FaceAiBackfillPanel } from './FaceAiBackfillPanel';
import { FaceAiCameraPersonsPanel } from './FaceAiCameraPersonsPanel';
import { FaceAiClockPanel } from './FaceAiClockPanel';
import { FaceAiDiagnosticsPanel } from './FaceAiDiagnosticsPanel';
import { FaceAiSettingsPanel, SettingSteps } from './FaceAiSettingsPanel';
import { Stat } from './FaceAiStat';

/** Server tavsiyasi bilan bir xil (`FACEAI_RECOMMENDED.heartbeatSeconds`): standart 5 s yuzlab kamerada ortiqcha. */
const RECOMMENDED_HEARTBEAT_SECONDS = 30;

interface Props {
    terminal: Terminal;
    canManage: boolean;
    now: number;
    onClose: () => void;
    onChanged: () => void;
    onEdit: (terminal: Terminal) => void;
    onArchiveAction: (terminal: Terminal) => void;
}

interface FaceAiStatus {
    reachable: boolean;
    personsOnCamera: number | null;
    /** Kamera MAC manzili (`GET /device/info/mac`); API javob bermasa — null. */
    mac?: string | null;
    /** Qaysi so‘rov javob berdi: yengil MAC yoki shaxslar soni (zaxira). */
    via?: 'mac' | 'count' | null;
    /** Serverga kameradan oxirgi push/heartbeat kelgan vaqt. */
    lastReceivedAt?: string | null;
    lastEventAt?: string | null;
    error?: string;
}

interface FaceAiOverview {
    schoolPersons: number;
    withPhoto: number;
}

interface FaceAiEvents {
    todayCount: number;
    events: Array<{ id: string; eventAt: string; direction: string; pnfl: string; name: string | null }>;
}

interface BatchRow {
    id: string;
    status: string;
    totalItems: number;
    createdAt: string;
    counts: Record<string, number>;
}

function CopyValue({ label, value }: { label: string; value: string }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    }

    return (
        <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{label}</p>
            <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 font-mono text-xs break-all">{value}</code>
                <Button type="button" variant="outline" size="icon" aria-label={t('terminals.push.copy', { label })} onClick={() => void copy()}>
                    {copied ? <Check aria-hidden="true" className="text-success" /> : <Copy aria-hidden="true" />}
                </Button>
            </div>
        </div>
    );
}

/** Kamera holati: ulanish va kameradagi shaxslar soni (maktab shaxslari bilan yonma-yon). */
function CameraCard({ terminal }: { terminal: Terminal }) {
    const { t } = useTranslation();
    const status = useApiQuery<FaceAiStatus>(`/terminals/${terminal.id}/faceai/status`, { timeoutMs: 30_000 });

    return (
        <section className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="text-sm font-semibold">{t('terminals.faceDialog.camera.title')}</h3>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {terminal.protocol.toLowerCase()}://{terminal.host}:{terminal.port}
                    </p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={status.loading || status.refreshing} onClick={status.retry}>
                    <RefreshCw aria-hidden="true" className={status.loading || status.refreshing ? 'animate-spin' : undefined} />
                    {t('terminals.faceDialog.camera.check')}
                </Button>
            </div>
            {status.loading ? (
                <LoadingState rows={1} />
            ) : status.error || !status.data ? (
                <ErrorState message={status.error || t('terminals.faceai.failed')} onRetry={status.retry} />
            ) : status.data.reachable ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label={t('terminals.faceDialog.camera.state')} value={<StatusBadge tone="success">{t('terminals.faceDialog.camera.online')}</StatusBadge>} />
                    <Stat
                        label={t('terminals.faceDialog.camera.personsOnCamera')}
                        value={status.data.personsOnCamera === null ? '—' : formatNumber(status.data.personsOnCamera)}
                    />
                    <Stat label={t('terminals.faceDialog.camera.mac')} value={<span className="font-mono text-sm break-all">{status.data.mac ?? '—'}</span>} />
                    <Stat
                        label={t('terminals.faceDialog.camera.lastSignal')}
                        value={<span className="text-sm">{formatDateTime(status.data.lastReceivedAt)}</span>}
                        hint={t('terminals.faceDialog.camera.lastSignalHint')}
                    />
                </div>
            ) : (
                <div className="space-y-2">
                    <Alert variant="destructive">
                        <AlertDescription>
                            {t('terminals.faceDialog.camera.offline')}
                            {status.data.error ? ` — ${status.data.error}` : ''}
                        </AlertDescription>
                    </Alert>
                    <p className="text-xs text-muted-foreground">
                        {status.data.lastReceivedAt
                            ? t('terminals.faceDialog.camera.offlineSignal', { time: formatDateTime(status.data.lastReceivedAt) })
                            : t('terminals.faceDialog.camera.offlineNoSignal')}
                    </p>
                </div>
            )}
        </section>
    );
}

/** Kameraga push manzilini ulash: kalit, tayyor URL va tekshiruv ro‘yxati. */
function SetupCard({ terminal, canManage, onChanged }: { terminal: Terminal; canManage: boolean; onChanged: () => void }) {
    const { t } = useTranslation();
    const [issued, setIssued] = useState<PushTokenResponse | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [enabled, setEnabled] = useState(terminal.pushEnabled);
    const [writing, setWriting] = useState(false);
    const [written, setWritten] = useState<FaceAiSettingsResult | null>(null);
    const [writeError, setWriteError] = useState('');

    async function issue() {
        if (busy) return;
        setBusy(true);
        setError('');
        setWritten(null);
        setWriteError('');
        try {
            setIssued(await generatePushToken(terminal.id));
            setEnabled(true);
            onChanged();
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.push.failed'));
        } finally {
            setBusy(false);
        }
    }

    /** Yangi kalitli manzilni (va heartbeat’ni) kameraga o‘zimiz yozamiz: qo‘lda kiritish xatosi bo‘lmasin. */
    async function writeToCamera() {
        const pushTokenUrl = issued?.faceAiUrl;
        if (!pushTokenUrl || writing) return;
        setWriting(true);
        setWriteError('');
        setWritten(null);
        try {
            setWritten(await applyFaceAiSettings(terminal.id, { pushTokenUrl, heartbeatSeconds: RECOMMENDED_HEARTBEAT_SECONDS }));
        } catch (caught: unknown) {
            setWriteError(
                caught instanceof ApiError && caught.code === 'PUSH_TOKEN_MISMATCH'
                    ? t('terminals.faceDialog.setup.auto.tokenMismatch')
                    : caught instanceof Error
                      ? caught.message
                      : t('terminals.faceDialog.setup.auto.failed'),
            );
        } finally {
            setWriting(false);
        }
    }

    const received = terminal.pushLastReceivedAt !== null;
    const url = issued ? (issued.faceAiUrl ?? issued.faceAiPath) : null;
    const checks = [
        { ok: enabled, label: t('terminals.faceDialog.setup.checkToken') },
        { ok: received, label: t('terminals.faceDialog.setup.checkPush') },
    ];

    return (
        <section className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="text-sm font-semibold">{t('terminals.faceDialog.setup.title')}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{t('terminals.faceDialog.setup.hint')}</p>
                </div>
                <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 text-xs">
                    <dt className="text-muted-foreground">{t('terminals.push.lastReceived')}</dt>
                    <dd className="tabular-nums">{formatDateTime(terminal.pushLastReceivedAt)}</dd>
                    <dt className="text-muted-foreground">{t('terminals.push.lastEvent')}</dt>
                    <dd className="tabular-nums">{formatDateTime(terminal.pushLastEventAt)}</dd>
                </dl>
            </div>

            <ul className="space-y-1 text-sm">
                {checks.map((item) => (
                    <li key={item.label} className="flex items-center gap-2">
                        <span className={item.ok ? 'text-success' : 'text-muted-foreground'} aria-hidden="true">
                            {item.ok ? '✓' : '○'}
                        </span>
                        <span className={item.ok ? undefined : 'text-muted-foreground'}>{item.label}</span>
                    </li>
                ))}
            </ul>

            {url && (
                <div className="space-y-3 rounded-lg border bg-card p-3">
                    <p className="text-sm font-medium text-warning">{t('terminals.push.onceWarning')}</p>
                    <CopyValue label={t('terminals.faceDialog.setup.url')} value={url} />
                    {issued?.faceAiUrl && (
                        <div className="space-y-2 border-t pt-3">
                            <p className="text-sm font-medium">{t('terminals.faceDialog.setup.auto.title')}</p>
                            <p className="text-xs text-muted-foreground">
                                {t('terminals.faceDialog.setup.auto.hint', { seconds: RECOMMENDED_HEARTBEAT_SECONDS })}
                            </p>
                            <Button type="button" size="sm" variant="secondary" disabled={writing || busy} onClick={() => void writeToCamera()}>
                                {writing ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Send aria-hidden="true" />}
                                {writing ? t('terminals.faceDialog.setup.auto.writing') : t('terminals.faceDialog.setup.auto.write')}
                            </Button>
                            {written && <SettingSteps steps={written.steps} />}
                            {writeError && (
                                <p role="alert" className="text-sm text-destructive">
                                    {writeError}
                                </p>
                            )}
                        </div>
                    )}
                    {!issued?.faceAiUrl && <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.setup.auto.noPublicUrl')}</p>}
                </div>
            )}

            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                <li>{t('terminals.faceDialog.setup.step1')}</li>
                <li>{t('terminals.faceDialog.setup.step2')}</li>
                <li>{t('terminals.faceDialog.setup.step3')}</li>
                <li>{t('terminals.faceDialog.setup.step4')}</li>
            </ol>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

            {canManage && terminal.isActive && (
                <Button type="button" size="sm" disabled={busy} onClick={() => void issue()}>
                    <KeyRound aria-hidden="true" />
                    {enabled ? t('terminals.push.regenerate') : t('terminals.push.generate')}
                </Button>
            )}
        </section>
    );
}

/** Shaxslar: maktabdagi va kameradagi sonlar, yuklash va shu terminal bo‘yicha oxirgi topshiriqlar. */
function PersonsTab({ terminal }: { terminal: Terminal }) {
    const { t } = useTranslation();
    const cameraQuery = useApiQuery<FaceAiStatus>(`/terminals/${terminal.id}/faceai/status`, { timeoutMs: 30_000 });
    const camera = cameraQuery.data;
    const overview = useApiQuery<FaceAiOverview>(`/terminals/${terminal.id}/faceai/overview`);
    const batches = useApiQuery<{ batches: BatchRow[] }>(`/person-sync-queue/history?terminalId=${terminal.id}&limit=5`);
    const active = batches.data?.batches.some((batch) => batch.status === 'QUEUED' || batch.status === 'RUNNING') ?? false;
    useInterval(batches.retry, active ? 10_000 : 30_000);

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Stat label={t('terminals.faceDialog.persons.school')} value={overview.data ? formatNumber(overview.data.schoolPersons) : '…'} />
                <Stat
                    label={t('terminals.faceDialog.persons.withPhoto')}
                    value={overview.data ? formatNumber(overview.data.withPhoto) : '…'}
                    hint={t('terminals.faceDialog.persons.withPhotoHint')}
                />
                <Stat
                    label={t('terminals.faceDialog.persons.onCamera')}
                    value={camera?.reachable && camera.personsOnCamera !== null ? formatNumber(camera.personsOnCamera) : '—'}
                />
            </div>

            <section className="rounded-xl border p-4">
                <BulkPersonSyncPanel terminalIds={[terminal.id]} onSubmitted={batches.retry} />
            </section>

            <FaceAiCameraPersonsPanel terminalId={terminal.id} blocked={active} onChanged={cameraQuery.retry} />

            <section className="space-y-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{t('terminals.faceDialog.persons.recent')}</h3>
                    <Button asChild size="sm" variant="ghost">
                        <Link to="/terminals/sync-history?tab=persons">
                            <ExternalLink aria-hidden="true" />
                            {t('terminals.personSync.openHistory')}
                        </Link>
                    </Button>
                </div>
                {batches.loading ? (
                    <LoadingState rows={2} />
                ) : !batches.data || batches.data.batches.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.persons.noBatches')}</p>
                ) : (
                    <ul className="divide-y rounded-lg border">
                        {batches.data.batches.map((batch) => {
                            const done =
                                (batch.counts.SUCCESS ?? 0) + (batch.counts.SKIPPED ?? 0) + (batch.counts.FAILED ?? 0) + (batch.counts.UNCERTAIN ?? 0) + (batch.counts.CANCELLED ?? 0);
                            const percent = batch.totalItems > 0 ? Math.round((done / batch.totalItems) * 100) : 0;
                            return (
                                <li key={batch.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                                    <Link to={`/terminals/sync-history?tab=persons&batch=${batch.id}`} className="font-mono font-semibold hover:underline">
                                        #{batch.id}
                                    </Link>
                                    <span className="text-xs text-muted-foreground">{formatDateTime(batch.createdAt)}</span>
                                    <StatusBadge tone={batch.status === 'COMPLETED' ? 'success' : batch.status === 'FAILED' ? 'danger' : batch.status === 'PARTIAL' ? 'warning' : batch.status === 'CANCELLED' ? 'neutral' : 'info'}>
                                        {t(`syncHistory.batches.statuses.${batch.status}`, { defaultValue: batch.status })}
                                    </StatusBadge>
                                    <div className="flex min-w-24 flex-1 items-center gap-2">
                                        <Progress value={percent} className="h-1.5" />
                                        <span className="text-xs tabular-nums text-muted-foreground">
                                            {formatNumber(done)} / {formatNumber(batch.totalItems)}
                                        </span>
                                    </div>
                                    {(batch.status === 'QUEUED' || batch.status === 'RUNNING') && <CancelBatchButton batchId={batch.id} onDone={batches.retry} />}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>
        </div>
    );
}

/** Hodisalar: shu kameradan kelgan bugungi o‘tishlar va oxirgi yozuvlar; kamera xotirasidan tiklash. */
function EventsTab({ terminal, canManage }: { terminal: Terminal; canManage: boolean }) {
    const { t } = useTranslation();
    const events = useApiQuery<FaceAiEvents>(`/terminals/${terminal.id}/faceai/events`);
    useInterval(events.retry, 15_000);

    return (
        <div className="space-y-4">
            {events.loading ? (
                <LoadingState rows={4} />
            ) : events.error || !events.data ? (
                <ErrorState message={events.error || t('terminals.faceai.failed')} onRetry={events.retry} />
            ) : (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        <Stat label={t('terminals.faceDialog.events.today')} value={formatNumber(events.data.todayCount)} />
                        <Stat label={t('terminals.push.lastReceived')} value={<span className="text-sm">{formatDateTime(terminal.pushLastReceivedAt)}</span>} />
                        <Stat label={t('terminals.push.lastEvent')} value={<span className="text-sm">{formatDateTime(terminal.pushLastEventAt)}</span>} />
                    </div>

                    {events.data.events.length === 0 ? (
                        <EmptyState title={t('terminals.faceDialog.events.emptyTitle')} description={t('terminals.faceDialog.events.emptyHint')} />
                    ) : (
                        <ul className="divide-y rounded-xl border">
                            {events.data.events.map((event) => (
                                <li key={event.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
                                    <span className="tabular-nums text-muted-foreground">{formatDateTime(event.eventAt)}</span>
                                    <span className="min-w-0 flex-1 font-medium break-words">{event.name ?? t('terminals.faceDialog.events.unknown')}</span>
                                    <span className="font-mono text-xs text-muted-foreground">{event.pnfl}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}

            {canManage && <FaceAiBackfillPanel terminalId={terminal.id} onChanged={events.retry} />}
        </div>
    );
}

/** FaceAI yuz kamerasi uchun alohida oyna: kamera, ulash qo‘llanmasi, shaxslar va hodisalar. */
export function FaceAiDetailsDialog({ terminal, canManage, onClose, onChanged, onEdit, onArchiveAction }: Props) {
    const { t } = useTranslation();
    const archived = isArchived(terminal);

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
                <DialogHeader className="shrink-0 border-b px-5 pt-5 pb-4 text-left sm:px-6">
                    <div className="flex items-start gap-3 pr-8">
                        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-gradient text-white shadow-md shadow-gradient-to/25">
                            <ScanFace className="size-5" />
                        </span>
                        <div className="min-w-0">
                            <DialogTitle className="flex flex-wrap items-baseline gap-x-2 text-lg leading-tight">
                                <span className="break-words">{terminal.name}</span>
                                <span className="font-mono text-sm font-normal text-muted-foreground">#{terminal.id}</span>
                            </DialogTitle>
                            <DialogDescription className="mt-1 break-words">
                                {terminal.school.region.name} / {terminal.school.district.name} / {terminal.school.name}
                            </DialogDescription>
                        </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                        <StatusBadge tone="primary" dot={false}>{t('terminals.brand.FACEAI')}</StatusBadge>
                        <StatusBadge tone={terminal.direction === 'IN' ? 'success' : 'primary'} dot={false}>
                            {t(`terminals.directions.${terminal.direction}`)}
                        </StatusBadge>
                        <StatusBadge tone={terminal.isActive ? 'info' : 'neutral'} dot={false}>
                            {terminal.isActive ? t('terminals.faceDialog.active') : t('terminals.faceDialog.inactive')}
                        </StatusBadge>
                    </div>
                </DialogHeader>

                <Tabs defaultValue="overview" className="min-h-0 flex-1 gap-0">
                    <div className="shrink-0 border-b px-5 py-3 sm:px-6">
                        <TabsList className="w-full sm:w-fit">
                            <TabsTrigger value="overview">
                                <Info aria-hidden="true" />
                                {t('terminals.faceDialog.tabs.overview')}
                            </TabsTrigger>
                            {!archived && (
                                <TabsTrigger value="persons">
                                    <Users aria-hidden="true" />
                                    {t('terminals.faceDialog.tabs.persons')}
                                </TabsTrigger>
                            )}
                            {!archived && (
                                <TabsTrigger value="events">
                                    <Waypoints aria-hidden="true" />
                                    {t('terminals.faceDialog.tabs.events')}
                                </TabsTrigger>
                            )}
                        </TabsList>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
                        <TabsContent value="overview" className="space-y-4">
                            {archived ? (
                                <Alert>
                                    <Archive aria-hidden="true" />
                                    <AlertDescription>{t('terminals.details.archivedNote')}</AlertDescription>
                                </Alert>
                            ) : (
                                <>
                                    <CameraCard terminal={terminal} />
                                    <FaceAiClockPanel terminal={terminal} canManage={canManage} />
                                    <FaceAiSettingsPanel terminal={terminal} canManage={canManage} />
                                    <FaceAiDiagnosticsPanel terminalId={terminal.id} />
                                    <SetupCard terminal={terminal} canManage={canManage} onChanged={onChanged} />
                                    <TerminalStatusTimeline terminalId={terminal.id} />
                                </>
                            )}
                        </TabsContent>
                        {!archived && (
                            <TabsContent value="persons">
                                <PersonsTab terminal={terminal} />
                            </TabsContent>
                        )}
                        {!archived && (
                            <TabsContent value="events">
                                <EventsTab terminal={terminal} canManage={canManage} />
                            </TabsContent>
                        )}
                    </div>
                </Tabs>

                <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t px-5 py-3 sm:justify-between sm:px-6">
                    <div className="flex flex-wrap gap-2">
                        {canManage && !archived && (
                            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(terminal)}>
                                <Pencil aria-hidden="true" />
                                {t('terminals.actions.edit')}
                            </Button>
                        )}
                        {canManage && (
                            <Button type="button" variant={archived ? 'outline' : 'destructive'} size="sm" onClick={() => onArchiveAction(terminal)}>
                                {archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
                                {archived ? t('terminals.actions.restore') : t('terminals.actions.archive')}
                            </Button>
                        )}
                    </div>
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                        {t('common.close')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
