import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Download, History, Image as ImageIcon, ImageOff, Loader2, RefreshCw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DatePicker } from '@/components/common/DatePicker';
import { Field } from '@/components/common/Field';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { duration, reasonKey } from '@/components/parent-notify/messageFormat';
import { ParentMessageExports } from '@/components/parent-notify/ParentMessageExports';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedGet } from '@/lib/auth-session';
import { createMessagesExport } from '@/lib/export-jobs';
import { APP_TIME_ZONE, formatDate, formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';

interface LogRow {
    id: number;
    kind: string;
    status: string;
    attempts: number;
    error: string | null;
    createdAt: string;
    scheduledAt: string;
    sentAt: string | null;
    student: string;
    place: string | null;
    phone: string | null;
    telegramId: string | null;
    language: string;
    parentBlocked: boolean;
    text: string | null;
    textSent: boolean;
    withPhoto: boolean | null;
    /** 'EVENT' — turniket olgan rasm, 'PROFILE' — o‘quvchining profil rasmi. */
    photoSource: 'EVENT' | 'PROFILE' | null;
    studentHasPhoto: boolean;
}

interface LogResponse {
    data: LogRow[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    summary: Record<string, number>;
}

interface SchoolOption {
    schoolId: number;
    name: string;
}

const STATUSES = ['SENT', 'PENDING', 'FAILED', 'SKIPPED'] as const;
const KINDS = ['ARRIVED', 'LEFT', 'ABSENT', 'EXCUSE', 'BROADCAST'] as const;
const TONE: Record<string, StatusTone> = { SENT: 'success', PENDING: 'info', FAILED: 'danger', SKIPPED: 'warning' };

/** Soat:daqiqa:soniya (Toshkent). */
function timeWithSeconds(value: string | null): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date);
}

function dayOf(value: string | null): string {
    return value ? formatDate(value) : '—';
}

/** Telegram HTML matnini (faqat <b>, <i>, <u>, <code>) xavfsiz tarzda ko‘rsatadi. */
function renderTelegramHtml(html: string): ReactNode[] {
    const decode = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const parts = html.split(/(<\/?(?:b|i|u|code)>)/g);
    const out: ReactNode[] = [];
    const open: string[] = [];
    parts.forEach((part, index) => {
        const tag = /^<(\/?)(b|i|u|code)>$/.exec(part);
        if (tag) {
            if (tag[1]) {
                const at = open.lastIndexOf(tag[2]);
                if (at >= 0) open.splice(at, 1);
            } else open.push(tag[2]);
            return;
        }
        if (!part) return;
        out.push(
            <span key={index} className={cn(open.includes('b') && 'font-semibold', open.includes('i') && 'italic', open.includes('u') && 'underline', open.includes('code') && 'font-mono')}>
                {decode(part)}
            </span>,
        );
    });
    return out;
}

/** Xabar bilan ketgan farzand rasmi (o‘quvchining joriy rasmi); yuklanmasa — oddiy belgi. */
function MessagePhoto({ id, source }: { id: number; source: 'EVENT' | 'PROFILE' | null }) {
    const { t } = useTranslation();
    const [state, setState] = useState<{ id: number; url: string; failed: boolean }>({ id: 0, url: '', failed: false });
    useEffect(() => {
        const controller = new AbortController();
        let objectUrl = '';
        authorizedGet<Blob>(`/parent-notify/messages/${id}/photo`, controller.signal, 'blob')
            .then((blob) => {
                if (controller.signal.aborted) return;
                objectUrl = URL.createObjectURL(blob);
                setState({ id, url: objectUrl, failed: false });
            })
            .catch(() => {
                if (!controller.signal.aborted) setState({ id, url: '', failed: true });
            });
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [id]);
    if (state.id === id && state.url) {
        return (
            <figure className="mb-2">
                <img src={state.url} alt={t('parentAdmin.messages.withPhoto')} className="max-h-64 w-full rounded-xl object-cover" />
                {source && <figcaption className="mt-1 text-[11px] text-muted-foreground">{t(source === 'EVENT' ? 'parentAdmin.messages.photoEvent' : 'parentAdmin.messages.photoProfile')}</figcaption>}
            </figure>
        );
    }
    return (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-background/70 px-2.5 py-2 text-xs text-muted-foreground">
            {state.id === id && state.failed ? <ImageOff aria-hidden="true" className="size-4" /> : state.id === id ? <ImageIcon aria-hidden="true" className="size-4" /> : <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
            {t('parentAdmin.messages.withPhoto')}
        </div>
    );
}

function Detail({ row, onClose }: { row: LogRow | null; onClose: () => void }) {
    const { t } = useTranslation();
    if (!row) return null;
    const created = new Date(row.createdAt).getTime();
    const scheduled = new Date(row.scheduledAt).getTime();
    const sent = row.sentAt ? new Date(row.sentAt).getTime() : null;
    const waited = scheduled - created > 2000;
    const steps: { label: string; value: string; note?: string; tone?: 'ok' | 'bad' }[] = [
        { label: t('parentAdmin.messages.created'), value: `${dayOf(row.createdAt)} ${timeWithSeconds(row.createdAt)}` },
    ];
    if (waited) steps.push({ label: t('parentAdmin.messages.scheduled'), value: `${dayOf(row.scheduledAt)} ${timeWithSeconds(row.scheduledAt)}`, note: t('parentAdmin.messages.scheduledHint') });
    if (sent !== null) {
        steps.push({ label: t('parentAdmin.messages.delivered'), value: `${dayOf(row.sentAt)} ${timeWithSeconds(row.sentAt)}`, note: t('parentAdmin.messages.after', { time: duration(sent - Math.max(created, waited ? scheduled : created), t) }), tone: 'ok' });
    }
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle className="flex flex-wrap items-center gap-2">
                        {t(`parentAdmin.messages.kinds.${row.kind}`, { defaultValue: row.kind })}
                        <StatusBadge tone={TONE[row.status] ?? 'neutral'}>{t(`parentAdmin.messages.statuses.${row.status}`, { defaultValue: row.status })}</StatusBadge>
                    </DialogTitle>
                    <DialogDescription>
                        {row.student || '—'}
                        {row.place ? ` · ${row.place}` : ''}
                    </DialogDescription>
                </DialogHeader>

                <section aria-label={t('parentAdmin.messages.preview')} className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">{row.textSent ? t('parentAdmin.messages.sentText') : t('parentAdmin.messages.previewUnsent')}</p>
                    <div className="max-w-[92%] rounded-2xl rounded-tl-sm bg-muted px-3.5 py-2.5 text-sm leading-6 shadow-sm">
                        {row.withPhoto && <MessagePhoto id={row.id} source={row.photoSource} />}
                        {!row.withPhoto && ['ARRIVED', 'LEFT', 'ABSENT'].includes(row.kind) && (
                            <div className="mb-2 flex items-center gap-2 rounded-lg bg-background/70 px-2.5 py-2 text-xs text-muted-foreground">
                                <ImageOff aria-hidden="true" className="size-4 shrink-0" />
                                {row.studentHasPhoto ? t('parentAdmin.messages.sentWithoutPhoto') : t('parentAdmin.messages.noStudentPhoto')}
                            </div>
                        )}
                        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{row.text ? renderTelegramHtml(row.text) : t('parentAdmin.messages.noText')}</p>
                        <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">{timeWithSeconds(row.sentAt ?? row.scheduledAt)}</p>
                    </div>
                </section>

                <section aria-label={t('parentAdmin.messages.timeline')} className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">{t('parentAdmin.messages.timeline')}</p>
                    <ol className="space-y-2 border-l pl-4">
                        {steps.map((step) => (
                            <li key={step.label} className="relative text-sm">
                                <span className={cn('absolute -left-[21px] top-1.5 size-2.5 rounded-full', step.tone === 'ok' ? 'bg-success' : 'bg-muted-foreground/50')} aria-hidden="true" />
                                <span className="font-medium">{step.label}</span>
                                <span className="ml-2 tabular-nums">{step.value}</span>
                                {step.note && <span className="block text-xs text-muted-foreground">{step.note}</span>}
                            </li>
                        ))}
                        {row.sentAt === null && (
                            <li className="relative text-sm">
                                <span className={cn('absolute -left-[21px] top-1.5 size-2.5 rounded-full', row.status === 'FAILED' ? 'bg-destructive' : 'bg-info')} aria-hidden="true" />
                                <span className="font-medium">{t(`parentAdmin.messages.statuses.${row.status}`, { defaultValue: row.status })}</span>
                            </li>
                        )}
                    </ol>
                </section>

                <dl className="grid gap-3 rounded-xl border p-3 text-sm sm:grid-cols-2">
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.recipient')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{row.phone ?? '—'}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.telegramId')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{row.telegramId ?? '—'}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.language')}</dt>
                        <dd className="mt-0.5 uppercase">{row.language}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.attempts')}</dt>
                        <dd className="mt-0.5 tabular-nums">{row.attempts}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.bot')}</dt>
                        <dd className="mt-0.5">{row.parentBlocked ? <StatusBadge tone="warning">{t('parentAdmin.messages.blocked')}</StatusBadge> : <StatusBadge tone="success">{t('parentAdmin.messages.active')}</StatusBadge>}</dd>
                    </div>
                </dl>

                {row.error && (
                    <div role="alert" className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive [overflow-wrap:anywhere]">
                        {reasonKey(row.error) && <p className="font-semibold">{t(`parentAdmin.messages.reasons.${reasonKey(row.error)}`)}</p>}
                        <p className="opacity-80">{row.error}</p>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}

/** Ota-onalarga yuborilgan xabarlar jurnali: filtr, sahifalash va har bir xabarning aniq ko‘rinishi. */
export function ParentMessageLog({ initial }: { initial?: { status?: string; kind?: string; from?: string; to?: string; reason?: string } }) {
    const { t } = useTranslation();
    const [status, setStatus] = useState(initial?.status ?? '');
    const [kind, setKind] = useState(initial?.kind ?? '');
    const [reason, setReason] = useState(initial?.reason ?? '');
    const [schoolId, setSchoolId] = useState('');
    const [from, setFrom] = useState(initial?.from ?? '');
    const [to, setTo] = useState(initial?.to ?? '');
    const [search, setSearch] = useState('');
    const [q, setQ] = useState('');
    const [page, setPage] = useState(1);
    const [opened, setOpened] = useState<LogRow | null>(null);
    const [showExports, setShowExports] = useState(false);
    const [exportKey, setExportKey] = useState(0);
    const [exporting, setExporting] = useState(false);
    const [exportNotice, setExportNotice] = useState('');
    const [exportError, setExportError] = useState('');

    const schools = useApiQuery<SchoolOption[]>('/parent-notify/schools');
    const url = useMemo(() => {
        const params = new URLSearchParams({ page: String(page), limit: '25' });
        if (status) params.set('status', status);
        if (kind) params.set('kind', kind);
        if (schoolId) params.set('schoolId', schoolId);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        if (q) params.set('q', q);
        if (reason) params.set('reason', reason);
        return `/parent-notify/messages?${params.toString()}`;
    }, [page, status, kind, schoolId, from, to, q, reason]);
    const query = useApiQuery<LogResponse>(url);
    const data = query.data;

    const reset = (apply: () => void) => {
        apply();
        setPage(1);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        reset(() => setQ(search.trim()));
    };
    async function startExport() {
        setExporting(true);
        setExportError('');
        setExportNotice('');
        try {
            const filters: Record<string, string> = {};
            if (status) filters.status = status;
            if (kind) filters.kind = kind;
            if (schoolId) filters.schoolId = schoolId;
            if (from) filters.from = from;
            if (to) filters.to = to;
            if (q) filters.q = q;
            if (reason) filters.reason = reason;
            const result = await createMessagesExport(filters);
            setExportNotice(t(result.reused ? 'parentAdmin.messages.exports.reused' : 'parentAdmin.messages.exports.started', { count: result.totalRows }));
            setShowExports(true);
            setExportKey((value) => value + 1);
        } catch (cause: unknown) {
            setExportError(cause instanceof Error ? cause.message : t('parentAdmin.messages.exports.failed'));
        } finally {
            setExporting(false);
        }
    }

    const totalAll = data ? STATUSES.reduce((sum, key) => sum + (data.summary[key] ?? 0), 0) : 0;

    return (
        <Card className="gap-4 p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h2 className="font-heading text-base font-bold">{t('parentAdmin.messages.title')}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{t('parentAdmin.messages.description')}</p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={exporting || !data || data.total === 0} onClick={() => void startExport()}>
                        {exporting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" />}
                        {t('parentAdmin.messages.exports.button')}
                    </Button>
                    <Button type="button" variant={showExports ? 'default' : 'outline'} size="sm" aria-pressed={showExports} onClick={() => setShowExports((value) => !value)}>
                        <History aria-hidden="true" />
                        {t('parentAdmin.messages.exports.history')}
                    </Button>
                    <Button type="button" variant="outline" size="icon" aria-label={t('parentAdmin.messages.refresh')} onClick={query.retry}>
                        <RefreshCw aria-hidden="true" />
                    </Button>
                </div>
            </div>
            {exportNotice && (
                <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
                    {exportNotice}
                </p>
            )}
            {exportError && (
                <p role="alert" className="text-xs text-destructive">
                    {exportError}
                </p>
            )}
            {showExports && (
                <section aria-label={t('parentAdmin.messages.exports.history')} className="rounded-xl border bg-muted/20 p-3">
                    <h3 className="mb-2 text-sm font-semibold">{t('parentAdmin.messages.exports.history')}</h3>
                    <ParentMessageExports refreshKey={exportKey} />
                </section>
            )}

            <div className="flex flex-wrap gap-2" role="group" aria-label={t('common.status')}>
                <Button type="button" size="sm" variant={status === '' ? 'default' : 'outline'} aria-pressed={status === ''} onClick={() => reset(() => setStatus(''))}>
                    {t('parentAdmin.messages.all')}
                    {data && <span className="ml-1.5 tabular-nums opacity-80">{formatNumber(totalAll)}</span>}
                </Button>
                {STATUSES.map((key) => (
                    <Button key={key} type="button" size="sm" variant={status === key ? 'default' : 'outline'} aria-pressed={status === key} onClick={() => reset(() => setStatus(status === key ? '' : key))}>
                        {t(`parentAdmin.messages.statuses.${key}`)}
                        {data && <span className="ml-1.5 tabular-nums opacity-80">{formatNumber(data.summary[key] ?? 0)}</span>}
                    </Button>
                ))}
            </div>

            {reason && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                    <span className="font-semibold">{t('parentAdmin.journal.reasonFilter')}:</span>
                    <span className="[overflow-wrap:anywhere]">{reasonKey(reason) ? t(`parentAdmin.messages.reasonsShort.${reasonKey(reason)}`) : reason}</span>
                    <Button type="button" size="sm" variant="ghost" className="ml-auto h-6 px-2" onClick={() => reset(() => setReason(''))}>
                        {t('parentAdmin.journal.clear')}
                    </Button>
                </div>
            )}

            <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_9rem_9rem_1.3fr_auto] xl:items-end">
                <Field label={t('parentAdmin.messages.kind')} htmlFor="log-kind">
                    <SelectField id="log-kind" value={kind} onValueChange={(value) => reset(() => setKind(value))} emptyOption={t('parentAdmin.messages.allKinds')} options={KINDS.map((key) => ({ value: key, label: t(`parentAdmin.messages.kinds.${key}`) }))} />
                </Field>
                <Field label={t('common.school')} htmlFor="log-school">
                    <SelectField
                        id="log-school"
                        value={schoolId}
                        onValueChange={(value) => reset(() => setSchoolId(value))}
                        emptyOption={t('parentAdmin.messages.allSchools')}
                        options={(schools.data ?? []).map((school) => ({ value: String(school.schoolId), label: school.name, keywords: school.name }))}
                    />
                </Field>
                <Field label={t('parentAdmin.messages.from')} htmlFor="log-from">
                    <DatePicker id="log-from" clearable max={to || undefined} value={from} onChange={(event) => reset(() => setFrom(event.target.value))} />
                </Field>
                <Field label={t('parentAdmin.messages.to')} htmlFor="log-to">
                    <DatePicker id="log-to" clearable min={from || undefined} value={to} onChange={(event) => reset(() => setTo(event.target.value))} />
                </Field>
                <Field label={t('parentAdmin.messages.search')} htmlFor="log-q">
                    <Input id="log-q" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('parentAdmin.messages.searchPlaceholder')} maxLength={60} />
                </Field>
                <Button type="submit">
                    <Search aria-hidden="true" />
                    {t('common.search')}
                </Button>
            </form>

            {query.loading && !data && <LoadingState rows={4} />}
            {query.error && !data && <ErrorState message={query.error} onRetry={query.retry} />}
            {data && data.data.length === 0 && <p className="text-sm text-muted-foreground">{t('parentAdmin.messages.empty')}</p>}
            {data && data.data.length > 0 && (
                <>
                    <div className="overflow-x-auto rounded-xl border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="pl-4">{t('parentAdmin.messages.time')}</TableHead>
                                    <TableHead>{t('parentAdmin.messages.student')}</TableHead>
                                    <TableHead>{t('parentAdmin.messages.parent')}</TableHead>
                                    <TableHead>{t('parentAdmin.messages.kind')}</TableHead>
                                    <TableHead>{t('parentAdmin.messages.status')}</TableHead>
                                    <TableHead className="pr-4" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.data.map((row) => (
                                    <TableRow key={row.id} className="cursor-pointer" onClick={() => setOpened(row)}>
                                        <TableCell className="pl-4 tabular-nums">
                                            <span className="font-medium">{timeWithSeconds(row.sentAt ?? row.createdAt)}</span>
                                            <span className="block text-xs text-muted-foreground">{dayOf(row.sentAt ?? row.createdAt)}</span>
                                        </TableCell>
                                        <TableCell className="whitespace-normal">
                                            {row.student || '—'}
                                            {row.place && <span className="block text-xs text-muted-foreground">{row.place}</span>}
                                        </TableCell>
                                        <TableCell className="whitespace-nowrap tabular-nums">
                                            {row.phone ?? '—'}
                                            <span className="block text-xs text-muted-foreground">
                                                {row.telegramId ? `ID ${row.telegramId}` : '—'} · <span className="uppercase">{row.language}</span>
                                            </span>
                                        </TableCell>
                                        <TableCell>
                                            {t(`parentAdmin.messages.kinds.${row.kind}`, { defaultValue: row.kind })}
                                            {row.withPhoto && <ImageIcon aria-label={t('parentAdmin.messages.withPhoto')} className="ml-1.5 inline size-3.5 text-muted-foreground" />}
                                        </TableCell>
                                        <TableCell className="whitespace-normal">
                                            <StatusBadge tone={TONE[row.status] ?? 'neutral'}>{t(`parentAdmin.messages.statuses.${row.status}`, { defaultValue: row.status })}</StatusBadge>
                                            {row.error && (
                                                <span title={row.error} className={cn('mt-1 block max-w-56 text-xs [overflow-wrap:anywhere]', row.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground')}>
                                                    {reasonKey(row.error) ? t(`parentAdmin.messages.reasonsShort.${reasonKey(row.error)}`) : row.error}
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="pr-4 text-right">
                                            <Button type="button" size="sm" variant="ghost" onClick={(event) => { event.stopPropagation(); setOpened(row); }}>
                                                {t('parentAdmin.messages.view')}
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                    <Pagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} pageSize={data.limit} shownCount={data.data.length} />
                </>
            )}
            <Detail row={opened} onClose={() => setOpened(null)} />
        </Card>
    );
}
