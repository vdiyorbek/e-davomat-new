import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { authorizedGet, authorizedPost } from '@/lib/auth-session';

interface State {
    running: boolean;
    total: number;
    done: number;
    restored: number;
    stillBlocked: number;
    failed: number;
    finishedAt: string | null;
}

/** «Bloklagan» ota-onalarni jimgina qayta tekshirish: ochiq chatlar qayta faollashadi. */
export function RecheckBlocked({ blocked, onFinished }: { blocked: number; onFinished: () => void }) {
    const { t } = useTranslation();
    const [state, setState] = useState<State | null>(null);
    const [error, setError] = useState('');
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    const stop = useCallback(() => {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
    }, []);

    const poll = useCallback(() => {
        authorizedGet<State>('/parent-notify/bot/recheck-blocked')
            .then((next) => {
                setState(next);
                if (!next.running) {
                    stop();
                    onFinished();
                }
            })
            .catch(() => stop());
    }, [onFinished, stop]);

    useEffect(() => stop, [stop]);

    const start = async () => {
        setError('');
        try {
            const next = await authorizedPost<State>('/parent-notify/bot/recheck-blocked', {});
            setState(next);
            stop();
            timer.current = setInterval(poll, 2000);
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : String(caught));
        }
    };

    const running = state?.running === true;
    return (
        <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => void start()} disabled={running || blocked === 0}>
                <RefreshCw aria-hidden="true" className={running ? 'animate-spin' : undefined} />
                {t('parentAdmin.bot.recheck')}
            </Button>
            {running && state && (
                <span className="text-xs text-muted-foreground tabular-nums">
                    {t('parentAdmin.bot.recheckProgress', { done: state.done, total: state.total, restored: state.restored })}
                </span>
            )}
            {!running && state?.finishedAt && (
                <span className="text-xs text-muted-foreground tabular-nums">
                    {t('parentAdmin.bot.recheckDone', { restored: state.restored, blocked: state.stillBlocked, failed: state.failed })}
                </span>
            )}
            {error && <span className="text-xs text-destructive">{error}</span>}
        </div>
    );
}
