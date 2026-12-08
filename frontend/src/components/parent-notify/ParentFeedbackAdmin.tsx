import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2, MessageSquare, Search, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';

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
import { Textarea } from '@/components/ui/textarea';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedPost } from '@/lib/auth-session';
import { formatDateTime, formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';

interface Item {
    id: number;
    kind: string;
    message: string;
    context: string | null;
    status: string;
    reply: string | null;
    repliedAt: string | null;
    repliedBy: string | null;
    read: boolean;
    createdAt: string;
    phone: string | null;
    telegramId: string;
    language: string;
    parentBlocked: boolean;
}

interface Response {
    data: Item[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    summary: Record<string, number>;
    unread: number;
}

const STATUSES = ['NEW', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'] as const;
const KINDS = ['SUGGESTION', 'BUG', 'QUESTION', 'THANKS', 'OTHER'] as const;
const TONE: Record<string, StatusTone> = { NEW: 'info', IN_PROGRESS: 'warning', RESOLVED: 'success', REJECTED: 'neutral' };

function Detail({ item, onClose, onSaved }: { item: Item | null; onClose: () => void; onSaved: () => void }) {
    const { t } = useTranslation();
    const [text, setText] = useState('');
    const [status, setStatus] = useState(item?.status ?? 'NEW');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    if (!item) return null;

    async function send() {
        if (!item) return;
        setBusy(true);
        setError('');
        try {
            await authorizedPost(`/parent-notify/feedback/${item.id}/reply`, { text: text.trim(), status });
            onSaved();
            onClose();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle className="flex flex-wrap items-center gap-2">
                        {t(`parentAdmin.feedback.kinds.${item.kind}`, { defaultValue: item.kind })}
                        <StatusBadge tone={TONE[item.status] ?? 'neutral'}>{t(`parentAdmin.feedback.statuses.${item.status}`)}</StatusBadge>
                    </DialogTitle>
                    <DialogDescription className="tabular-nums">{formatDateTime(item.createdAt)}</DialogDescription>
                </DialogHeader>

                <p className="whitespace-pre-line rounded-xl bg-muted px-3.5 py-3 text-sm leading-6 [overflow-wrap:anywhere]">{item.message}</p>

                <dl className="grid gap-3 rounded-xl border p-3 text-sm sm:grid-cols-2">
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.parent')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{item.phone ?? '—'}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.messages.telegramId')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{item.telegramId}</dd>
                    </div>
                    {item.context && (
                        <div className="sm:col-span-2">
                            <dt className="text-xs text-muted-foreground">{t('parentAdmin.feedback.context')}</dt>
                            <dd className="mt-0.5">{item.context}</dd>
                        </div>
                    )}
                </dl>

                {item.reply && (
                    <section className="space-y-1 rounded-xl border border-success/30 bg-success/5 p-3">
                        <p className="text-xs font-semibold text-success">
                            {t('parentAdmin.feedback.yourReply')}
                            {item.repliedAt && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{formatDateTime(item.repliedAt)}</span>}
                            {item.repliedBy && <span className="ml-2 font-normal text-muted-foreground">· {item.repliedBy}</span>}
                        </p>
                        <p className="whitespace-pre-line text-sm [overflow-wrap:anywhere]">{item.reply}</p>
                    </section>
                )}

                <section className="space-y-3">
                    <Field label={t('parentAdmin.feedback.replyLabel')} htmlFor="fb-reply" hint={t('parentAdmin.feedback.replyHint')}>
                        <Textarea id="fb-reply" value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} placeholder={t('parentAdmin.feedback.replyPlaceholder')} />
                    </Field>
                    <Field label={t('parentAdmin.messages.status')} htmlFor="fb-status">
                        <SelectField id="fb-status" value={status} onValueChange={setStatus} options={STATUSES.map((key) => ({ value: key, label: t(`parentAdmin.feedback.statuses.${key}`) }))} />
                    </Field>
                    {item.parentBlocked && <p className="text-xs text-warning">{t('parentAdmin.feedback.blocked')}</p>}
                    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                    <Button type="button" disabled={busy || (!text.trim() && status === item.status)} onClick={() => void send()}>
                        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Send aria-hidden="true" />}
                        {text.trim() ? t('parentAdmin.feedback.sendReply') : t('parentAdmin.feedback.saveStatus')}
                    </Button>
                </section>
            </DialogContent>
        </Dialog>
    );
}

/**
 * Bosh administrator: ota-onalarning takliflari va murojaatlari; ochilganda o‘qilgan bo‘ladi, javob ota-onaga Telegram orqali boradi.
 * `onChanged` — o‘qilgan/javob berilgan/holat o‘zgargan (sahifa tepasidagi sonlar yangilansin).
 */
export function ParentFeedbackAdmin({ onChanged }: { onChanged?: () => void }) {
    const { t } = useTranslation();
    const [status, setStatus] = useState('');
    const [kind, setKind] = useState('');
    const [unread, setUnread] = useState(false);
    const [search, setSearch] = useState('');
    const [q, setQ] = useState('');
    const [page, setPage] = useState(1);
    const [opened, setOpened] = useState<Item | null>(null);

    const url = useMemo(() => {
        const params = new URLSearchParams({ page: String(page), limit: '25' });
        if (status) params.set('status', status);
        if (kind) params.set('kind', kind);
        if (unread) params.set('unread', '1');
        if (q) params.set('q', q);
        return `/parent-notify/feedback?${params.toString()}`;
    }, [page, status, kind, unread, q]);
    const query = useApiQuery<Response>(url);
    const data = query.data;

    const reset = (apply: () => void) => {
        apply();
        setPage(1);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        reset(() => setQ(search.trim()));
    };
    async function open(item: Item) {
        setOpened(item);
        if (!item.read) {
            await authorizedPost(`/parent-notify/feedback/${item.id}/read`, {}).catch(() => undefined);
            query.retry();
            onChanged?.();
        }
    }

    return (
        <Card className="gap-4 p-4 sm:p-5">
            <div>
                <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                    <MessageSquare aria-hidden="true" className="size-4 text-primary" />
                    {t('parentAdmin.feedback.title')}
                    {data && data.unread > 0 && <StatusBadge tone="info">{t('parentAdmin.feedback.unread', { count: data.unread })}</StatusBadge>}
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.feedback.hint')}</p>
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label={t('parentAdmin.messages.status')}>
                <Button type="button" size="sm" variant={status === '' ? 'default' : 'outline'} aria-pressed={status === ''} onClick={() => reset(() => setStatus(''))}>
                    {t('parentAdmin.messages.all')}
                </Button>
                {STATUSES.map((key) => (
                    <Button key={key} type="button" size="sm" variant={status === key ? 'default' : 'outline'} aria-pressed={status === key} onClick={() => reset(() => setStatus(status === key ? '' : key))}>
                        {t(`parentAdmin.feedback.statuses.${key}`)}
                        {data && <span className="ml-1.5 tabular-nums opacity-80">{formatNumber(data.summary[key] ?? 0)}</span>}
                    </Button>
                ))}
                <Button type="button" size="sm" variant={unread ? 'default' : 'outline'} aria-pressed={unread} onClick={() => reset(() => setUnread(!unread))}>
                    {t('parentAdmin.feedback.onlyUnread')}
                </Button>
            </div>

            <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                <Field label={t('parentAdmin.feedback.kind')} htmlFor="fb-kind">
                    <SelectField id="fb-kind" value={kind} onValueChange={(value) => reset(() => setKind(value))} emptyOption={t('parentAdmin.messages.allKinds')} options={KINDS.map((key) => ({ value: key, label: t(`parentAdmin.feedback.kinds.${key}`) }))} />
                </Field>
                <Field label={t('parentAdmin.messages.search')} htmlFor="fb-q">
                    <Input id="fb-q" value={search} maxLength={60} onChange={(event) => setSearch(event.target.value)} placeholder={t('parentAdmin.feedback.searchPlaceholder')} />
                </Field>
                <Button type="submit">
                    <Search aria-hidden="true" />
                    {t('common.search')}
                </Button>
            </form>

            {query.loading && !data && <LoadingState rows={3} />}
            {query.error && !data && <ErrorState message={query.error} onRetry={query.retry} />}
            {data && data.data.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t('parentAdmin.feedback.empty')}</p>}
            {data && data.data.length > 0 && (
                <>
                    <ul className="space-y-2">
                        {data.data.map((item) => (
                            <li key={item.id}>
                                <button type="button" onClick={() => void open(item)} className={cn('block w-full rounded-xl border p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring', !item.read && 'border-primary/40 bg-primary/5')}>
                                    <span className="flex flex-wrap items-center gap-2">
                                        {!item.read && <span aria-label={t('parentAdmin.feedback.new')} className="size-2 rounded-full bg-primary" />}
                                        <StatusBadge tone="neutral">{t(`parentAdmin.feedback.kinds.${item.kind}`, { defaultValue: item.kind })}</StatusBadge>
                                        <StatusBadge tone={TONE[item.status] ?? 'neutral'}>{t(`parentAdmin.feedback.statuses.${item.status}`)}</StatusBadge>
                                        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatDateTime(item.createdAt)}</span>
                                    </span>
                                    <span className={cn('mt-1.5 line-clamp-2 block text-sm [overflow-wrap:anywhere]', !item.read && 'font-medium')}>{item.message}</span>
                                    <span className="mt-1 block text-xs text-muted-foreground">
                                        {item.phone ?? '—'}
                                        {item.context ? ` · ${item.context}` : ''}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                    <Pagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} pageSize={data.limit} shownCount={data.data.length} />
                </>
            )}
            <Detail
                key={opened?.id ?? 0}
                item={opened}
                onClose={() => setOpened(null)}
                onSaved={() => {
                    query.retry();
                    onChanged?.();
                }}
            />
        </Card>
    );
}
