import { useCallback, useEffect, useState } from 'react';
import { Loader2, LockKeyhole, SendHorizontal, TriangleAlert } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { signInWithTelegram, signInWithTelegramLink } from '@/lib/auth-session';
import { enterFullscreen, loadTelegram } from '@/lib/parent-api';

type Phase = 'loading' | 'outside' | 'error' | 'link';

/**
 * Telegram mini app kirish sahifasi (`/tg`): Telegram bergan `initData` imzosi bilan
 * oddiy sayt sessiyasi ochiladi va kabinetga o‘tiladi. Har ochilganda yangidan kirish.
 */
export function TelegramEntryPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    // Bildirishnomadan kelgan bo‘lsa — kirgandan keyin shu sahifaga (faqat sayt ichidagi yo‘l).
    const requested = searchParams.get('to') ?? '';
    const target = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/';
    const [phase, setPhase] = useState<Phase>('loading');
    const [message, setMessage] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [initData, setInitData] = useState('');
    const [login, setLogin] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const retry = useCallback(() => {
        setPhase('loading');
        setAttempt((value) => value + 1);
    }, []);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const app = await loadTelegram();
            if (cancelled) return;
            if (!app || !app.initData) {
                setPhase('outside');
                return;
            }
            app.ready();
            app.expand?.();
            enterFullscreen(app);
            setInitData(app.initData);
            try {
                await signInWithTelegram(app.initData);
                if (!cancelled) void navigate(target, { replace: true });
            } catch (error: unknown) {
                if (cancelled) return;
                // Telegram hali hisobga ulanmagan: login va parol bilan bir marta ulanadi.
                if (error instanceof ApiError && error.code === 'TELEGRAM_NOT_LINKED') {
                    setMessage('');
                    setPhase('link');
                    return;
                }
                setMessage(error instanceof Error ? error.message : t('auth.telegram.failed'));
                setPhase('error');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [attempt, navigate, target, t]);

    async function submitLink(event: React.FormEvent) {
        event.preventDefault();
        if (submitting || !login.trim() || !password) return;
        setSubmitting(true);
        setMessage('');
        try {
            await signInWithTelegramLink(initData, login, password);
            void navigate(target, { replace: true });
        } catch (error: unknown) {
            setMessage(error instanceof Error ? error.message : t('auth.telegram.failed'));
            setPassword('');
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
            <div className="w-full max-w-sm space-y-4 text-center">
                {phase === 'loading' && (
                    <>
                        <Loader2 aria-hidden="true" className="mx-auto size-8 animate-spin text-primary" />
                        <p className="text-sm text-muted-foreground">{t('auth.telegram.signingIn')}</p>
                    </>
                )}
                {phase === 'outside' && (
                    <>
                        <SendHorizontal aria-hidden="true" className="mx-auto size-8 text-primary" />
                        <h1 className="font-heading text-lg font-bold">{t('auth.telegram.outsideTitle')}</h1>
                        <p className="text-sm text-muted-foreground">{t('auth.telegram.outsideText')}</p>
                        <Button onClick={() => void navigate('/login', { replace: true })}>{t('auth.telegram.toLogin')}</Button>
                    </>
                )}
                {phase === 'link' && (
                    <form onSubmit={(event) => void submitLink(event)} className="space-y-4 text-left">
                        <div className="space-y-2 text-center">
                            <LockKeyhole aria-hidden="true" className="mx-auto size-8 text-primary" />
                            <h1 className="font-heading text-lg font-bold">{t('auth.telegram.linkTitle')}</h1>
                            <p className="text-sm text-muted-foreground">{t('auth.telegram.linkText')}</p>
                        </div>
                        <label className="block space-y-1.5 text-sm font-semibold">
                            {t('auth.login')}
                            <Input
                                value={login}
                                autoComplete="username"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                onChange={(event) => setLogin(event.target.value)}
                            />
                        </label>
                        <label className="block space-y-1.5 text-sm font-semibold">
                            {t('auth.password')}
                            <Input
                                type="password"
                                value={password}
                                autoComplete="current-password"
                                onChange={(event) => setPassword(event.target.value)}
                            />
                        </label>
                        {message && (
                            <p role="alert" className="text-sm text-destructive">
                                {message}
                            </p>
                        )}
                        <Button type="submit" className="w-full" disabled={submitting || !login.trim() || !password}>
                            {submitting && <Loader2 aria-hidden="true" className="animate-spin" />}
                            {t('auth.telegram.linkSubmit')}
                        </Button>
                        <p className="text-center text-xs text-muted-foreground">{t('auth.telegram.linkHint')}</p>
                    </form>
                )}
                {phase === 'error' && (
                    <>
                        <TriangleAlert aria-hidden="true" className="mx-auto size-8 text-destructive" />
                        <h1 className="font-heading text-lg font-bold">{t('auth.telegram.failedTitle')}</h1>
                        <p role="alert" className="text-sm text-muted-foreground">
                            {message}
                        </p>
                        <div className="flex flex-col gap-2">
                            <Button onClick={retry}>{t('common.retry')}</Button>
                            <Button variant="outline" onClick={() => void navigate('/login', { replace: true })}>
                                {t('auth.telegram.toLogin')}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </main>
    );
}
