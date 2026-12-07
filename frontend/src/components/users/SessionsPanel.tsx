import { useCallback, useEffect, useState } from 'react';
import { Laptop, Loader2, LogOut, Send, Smartphone, Tablet } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { authorizedDelete, authorizedGet } from '@/lib/auth-session';
import { formatDateTime } from '@/lib/date';
import { describeDevice, deviceKind, type DeviceKind } from '@/lib/device';

interface SessionItem {
    id: string;
    createdAt: string;
    lastActiveAt: string;
    expiresAt: string;
    channel: string | null;
    userAgent: string | null;
    ip: string | null;
    current: boolean;
}

interface Props {
    /** `/me/sessions` (o‘zim) yoki `/users/:id/sessions` (bosh admin). */
    basePath: string;
    /** Joriy sessiyani «Shu qurilma» deb belgilash va «boshqalarini tugatish» matnini ishlatish. */
    own?: boolean;
}

/** Faol sessiyalar (kirgan qurilmalar) ro‘yxati; alohida yoki hammasini tugatish. */
function DeviceIcon({ kind }: { kind: DeviceKind }) {
    const Icon = kind === 'phone' ? Smartphone : kind === 'tablet' ? Tablet : Laptop;
    return <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />;
}

export function SessionsPanel({ basePath, own = false }: Props) {
    const { t } = useTranslation();
    const [items, setItems] = useState<SessionItem[] | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const result = await authorizedGet<{ items: SessionItem[] }>(basePath);
            setItems(result.items);
            setError('');
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('users.sessions.failed'));
        }
    }, [basePath, t]);

    useEffect(() => {
        void authorizedGet<{ items: SessionItem[] }>(basePath)
            .then((result) => setItems(result.items))
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('users.sessions.failed')));
    }, [basePath, t]);

    async function revoke(target: string) {
        setBusy(target);
        setError('');
        try {
            await authorizedDelete(target === 'all' ? basePath : `${basePath}/${target}`);
            await load();
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('users.sessions.failed'));
        } finally {
            setBusy(null);
        }
    }

    if (items === null && !error) {
        return (
            <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                {t('common.loading')}
            </p>
        );
    }

    const others = (items ?? []).filter((item) => !item.current);

    return (
        <div className="space-y-3">
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            {items && items.length === 0 && <p className="text-sm text-muted-foreground">{t('users.sessions.empty')}</p>}
            <ul className="space-y-2">
                {items?.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                        <div className="flex min-w-0 items-start gap-3">
                            {item.channel === 'telegram' ? (
                                <Send aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                            ) : (
                                <DeviceIcon kind={deviceKind(item.userAgent)} />
                            )}
                            <div className="min-w-0 space-y-0.5">
                                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                                    {item.userAgent ? describeDevice(item.userAgent) : t('users.sessions.unknownDevice')}
                                    {item.channel === 'telegram' && <span className="text-xs font-normal text-primary">Telegram</span>}
                                    {item.current && <StatusBadge tone="success">{t('users.sessions.current')}</StatusBadge>}
                                </p>
                                <p className="text-xs text-muted-foreground tabular-nums">
                                    {item.ip ?? '—'} · {t('users.sessions.lastActive', { date: formatDateTime(item.lastActiveAt) })}
                                </p>
                                <p className="text-xs text-muted-foreground tabular-nums">
                                    {t('users.sessions.started', { date: formatDateTime(item.createdAt) })}
                                </p>
                            </div>
                        </div>
                        {!(own && item.current) && (
                            <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void revoke(item.id)}>
                                {busy === item.id ? <Loader2 aria-hidden="true" className="animate-spin" /> : <LogOut aria-hidden="true" />}
                                {t('users.sessions.end')}
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {(own ? others.length > 0 : (items?.length ?? 0) > 0) && (
                <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void revoke('all')}>
                    {busy === 'all' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <LogOut aria-hidden="true" />}
                    {own ? t('users.sessions.endOthers') : t('users.sessions.endAll')}
                </Button>
            )}
        </div>
    );
}
