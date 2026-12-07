import { useRef, useState } from 'react';
import { Check, Copy, KeyRound, SendHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ApiError } from '@/lib/api';
import { authorizedPost } from '@/lib/auth-session';

export interface ResetUser {
    id: number;
    login: string;
    fullName: string;
}

interface Props {
    user: ResetUser | null;
    onClose: () => void;
}

/** Parolni tiklash: avval tasdiq, keyin tasodifiy vaqtinchalik parol BIR MARTA ko‘rsatiladi. */
export function ResetPasswordDialog({ user, onClose }: Props) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<{ user: ResetUser; password: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const [copiedMessage, setCopiedMessage] = useState(false);
    const submitting = useRef(false);

    async function reset() {
        if (!user || submitting.current) return;
        submitting.current = true;
        setBusy(true);
        setError('');
        try {
            const response = await authorizedPost<{ password: string }>(`/users/${user.id}/reset-password`, {});
            setResult({ user, password: response.password });
            onClose();
        } catch (err: unknown) {
            setError(err instanceof ApiError ? err.message : t('users.reset.failed'));
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    }

    async function copy() {
        if (!result) return;
        try {
            await navigator.clipboard.writeText(result.password);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    }

    function closeResult() {
        setResult(null);
        setCopied(false);
        setCopiedMessage(false);
    }

    /** Foydalanuvchiga yuboriladigan tayyor xabar (login, vaqtinchalik parol, sayt manzili). */
    const loginUrl = `${window.location.origin}/login`;
    const message = result
        ? t('users.reset.message', { name: result.user.fullName || result.user.login, url: loginUrl, login: result.user.login, password: result.password })
        : '';

    async function copyMessage() {
        try {
            await navigator.clipboard.writeText(message);
            setCopiedMessage(true);
            window.setTimeout(() => setCopiedMessage(false), 2000);
        } catch {
            setCopiedMessage(false);
        }
    }

    function sendViaTelegram() {
        const link = `https://t.me/share/url?url=${encodeURIComponent(loginUrl)}&text=${encodeURIComponent(message)}`;
        window.open(link, '_blank', 'noopener,noreferrer');
    }

    return (
        <>
            <AlertDialog
                open={user !== null}
                onOpenChange={(open) => {
                    if (!open && !busy) {
                        setError('');
                        onClose();
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('users.reset.title')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            <strong className="text-foreground">{user?.fullName || user?.login}</strong>
                            <br />
                            {t('users.reset.text')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            disabled={busy}
                            onClick={(event) => {
                                event.preventDefault();
                                void reset();
                            }}
                        >
                            {busy ? t('common.saving') : t('users.reset.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <Dialog open={result !== null} onOpenChange={(open) => !open && closeResult()}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <KeyRound aria-hidden="true" className="size-4 text-primary" />
                            {t('users.reset.doneTitle')}
                        </DialogTitle>
                        <DialogDescription>
                            {result?.user.fullName || result?.user.login} · @{result?.user.login}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="flex items-center gap-2 rounded-xl border bg-muted/40 p-3">
                        <code className="flex-1 text-center font-mono text-lg font-bold tracking-wider select-all">{result?.password}</code>
                        <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
                            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                            {copied ? t('users.reset.copied') : t('users.reset.copy')}
                        </Button>
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">{t('users.reset.note')}</p>
                    <div className="space-y-2 rounded-xl border p-3">
                        <p className="text-sm font-semibold">{t('users.reset.messageTitle')}</p>
                        <pre className="max-h-40 overflow-auto rounded-lg bg-muted/40 p-3 font-sans text-xs leading-5 whitespace-pre-wrap">{message}</pre>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={() => void copyMessage()}>
                                {copiedMessage ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                {copiedMessage ? t('users.reset.copied') : t('users.reset.copyMessage')}
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={sendViaTelegram}>
                                <SendHorizontal aria-hidden="true" />
                                {t('users.reset.sendTelegram')}
                            </Button>
                        </div>
                    </div>
                    <div className="flex justify-end">
                        <Button type="button" onClick={closeResult}>
                            {t('users.reset.close')}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
