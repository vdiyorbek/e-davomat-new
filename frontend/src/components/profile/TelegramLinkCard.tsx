import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, SendHorizontal, Unlink } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { authorizedDelete, authorizedGet, authorizedPatch, authorizedPost } from '@/lib/auth-session';
import { formatDateTime } from '@/lib/date';

interface LinkStatus {
    linked: boolean;
    username: string | null;
    linkedAt: string | null;
    lastLoginAt: string | null;
    botConfigured: boolean;
    notify: boolean;
}

interface LinkCode {
    code: string;
    expiresAt: string;
    deepLink: string;
    botUsername: string;
}

/** Profil: Telegram hisobini ulash (bir martalik kod) va uzish. */
export function TelegramLinkCard() {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [status, setStatus] = useState<LinkStatus | null>(null);
    const [code, setCode] = useState<LinkCode | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const [secondsLeft, setSecondsLeft] = useState(0);

    const load = useCallback(async () => {
        try {
            setStatus(await authorizedGet<LinkStatus>('/telegram-link'));
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('profile.telegram.failed'));
        }
    }, [t]);

    useEffect(() => {
        void authorizedGet<LinkStatus>('/telegram-link')
            .then(setStatus)
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('profile.telegram.failed')));
    }, [t]);

    // Kod faol bo‘lganda: qolgan vaqt va ulanganini kutish.
    useEffect(() => {
        if (!code) return;
        const expires = new Date(code.expiresAt).getTime();
        const tick = window.setInterval(() => {
            const left = Math.max(0, Math.round((expires - Date.now()) / 1000));
            setSecondsLeft(left);
            if (left === 0) setCode(null);
        }, 1000);
        const poll = window.setInterval(() => {
            void authorizedGet<LinkStatus>('/telegram-link')
                .then((next) => {
                    if (next.linked) {
                        setStatus(next);
                        setCode(null);
                    }
                })
                .catch(() => undefined);
        }, 3000);
        return () => {
            window.clearInterval(tick);
            window.clearInterval(poll);
        };
    }, [code]);

    async function createCode() {
        setBusy(true);
        setError('');
        try {
            const created = await authorizedPost<LinkCode>('/telegram-link/code', {});
            setSecondsLeft(Math.max(0, Math.round((new Date(created.expiresAt).getTime() - Date.now()) / 1000)));
            setCode(created);
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('profile.telegram.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function unlink() {
        if (!(await confirm({ title: t('profile.telegram.unlinkTitle'), description: t('profile.telegram.unlinkText'), confirmLabel: t('profile.telegram.unlink'), destructive: true }))) return;
        setBusy(true);
        setError('');
        try {
            await authorizedDelete('/telegram-link');
            setCode(null);
            await load();
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('profile.telegram.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function toggleNotify(next: boolean) {
        if (!status) return;
        setStatus({ ...status, notify: next });
        try {
            await authorizedPatch('/telegram-link', { notify: next });
        } catch (cause: unknown) {
            setStatus({ ...status, notify: !next });
            setError(cause instanceof Error ? cause.message : t('profile.telegram.failed'));
        }
    }

    async function copy() {
        if (!code) return;
        try {
            await navigator.clipboard.writeText(`/start link_${code.code}`);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            // Nusxalash ishlamasa — kod ko‘rinib turibdi.
        }
    }

    const minutes = Math.floor(secondsLeft / 60);
    const seconds = String(secondsLeft % 60).padStart(2, '0');

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                    <SendHorizontal aria-hidden="true" className="size-5 text-primary" />
                    {t('profile.telegram.title')}
                </CardTitle>
                <CardDescription>{t('profile.telegram.description')}</CardDescription>
            </CardHeader>
            <Separator />
            <CardContent className="space-y-4">
                {status === null && !error && (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                        {t('common.loading')}
                    </p>
                )}

                {status?.linked && (
                    <div className="space-y-3">
                        <p className="flex items-center gap-2 text-sm font-semibold text-success">
                            <Check aria-hidden="true" className="size-4" />
                            {t('profile.telegram.linked')}
                            {status.username && <span className="text-foreground">@{status.username}</span>}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                            {t('profile.telegram.linkedAt', { date: formatDateTime(status.linkedAt) })}
                            {status.lastLoginAt && ` · ${t('profile.telegram.lastLogin', { date: formatDateTime(status.lastLoginAt) })}`}
                        </p>
                        <p className="text-sm text-muted-foreground">{t('profile.telegram.howTo')}</p>
                        <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-3">
                            <input
                                type="checkbox"
                                checked={status.notify}
                                onChange={(event) => void toggleNotify(event.target.checked)}
                                className="mt-1 size-4 accent-[var(--primary)]"
                            />
                            <span>
                                <span className="block text-sm font-semibold">{t('profile.telegram.notify')}</span>
                                <span className="block text-xs text-muted-foreground">{t('profile.telegram.notifyHint')}</span>
                            </span>
                        </label>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => void unlink()}>
                            <Unlink aria-hidden="true" />
                            {t('profile.telegram.unlink')}
                        </Button>
                    </div>
                )}

                {status && !status.linked && !code && (
                    <div className="space-y-3">
                        <p className="text-sm text-muted-foreground">{t('profile.telegram.intro')}</p>
                        {!status.botConfigured && <p className="text-sm text-foreground">{t('profile.telegram.notConfigured')}</p>}
                        <Button type="button" disabled={busy || !status.botConfigured} onClick={() => void createCode()}>
                            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <SendHorizontal aria-hidden="true" />}
                            {t('profile.telegram.link')}
                        </Button>
                    </div>
                )}

                {code && (
                    <div className="space-y-3 rounded-xl border bg-muted/30 p-4">
                        <p className="text-sm">{t('profile.telegram.step')}</p>
                        <div className="flex flex-wrap items-center gap-2">
                            <a href={code.deepLink} target="_blank" rel="noreferrer">
                                <Button type="button">
                                    <ExternalLink aria-hidden="true" />
                                    {t('profile.telegram.openBot', { bot: code.botUsername })}
                                </Button>
                            </a>
                            <Button type="button" variant="outline" onClick={() => void copy()}>
                                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                {t('profile.telegram.copy')}
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">{t('profile.telegram.orSend')}</p>
                        <p className="font-mono text-lg font-bold tracking-widest">{code.code}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                            {t('profile.telegram.expires', { time: `${minutes}:${seconds}` })}
                        </p>
                    </div>
                )}

                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
            </CardContent>
            {dialog}
        </Card>
    );
}
