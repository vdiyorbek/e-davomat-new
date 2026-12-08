import { Bot, MessageSquareText, Send, UserCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { botHealth } from '@/components/parent-notify/useParentSummary';
import type { BotHealth, ParentSummary } from '@/components/parent-notify/useParentSummary';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';

type Tone = 'primary' | 'success' | 'danger' | 'warning' | 'neutral';

// KpiCard bilan bir xil belgi ranglari.
const TONES: Record<Tone, string> = {
    primary: 'bg-primary/12 text-primary',
    success: 'bg-success/14 text-success',
    danger: 'bg-destructive/12 text-destructive',
    warning: 'bg-warning/18 text-[color-mix(in_oklch,var(--warning),var(--foreground)_45%)]',
    neutral: 'bg-muted text-muted-foreground',
};

const BOT_TONE: Record<BotHealth, Tone> = {
    ok: 'success',
    off: 'danger',
    error: 'danger',
    noWebhook: 'warning',
    webhookError: 'warning',
    unknown: 'neutral',
};

function SummaryTile({
    icon: Icon,
    label,
    value,
    hint,
    tone,
    loading,
    onClick,
}: {
    icon: LucideIcon;
    label: string;
    value: number | string;
    hint?: string;
    tone: Tone;
    loading: boolean;
    onClick: () => void;
}) {
    return (
        <Card className="min-w-0 gap-0 p-0">
            <button
                type="button"
                onClick={onClick}
                className="flex h-full w-full items-center gap-3 rounded-[inherit] p-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @max-md:gap-2 @max-md:p-2.5"
            >
                <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl @max-md:size-8', TONES[tone])}>
                    <Icon aria-hidden="true" className="size-5 @max-md:size-4" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-xs leading-snug font-medium break-words text-muted-foreground">{label}</span>
                    {loading ? (
                        <Skeleton className="mt-1 h-6 w-16" />
                    ) : (
                        <span
                            className={cn(
                                'line-clamp-2 font-heading leading-tight font-bold break-words tabular-nums',
                                // Raqam kattaroq, holat so‘zi biroz kichikroq (uzun so‘zlar ham bir qatorga sig‘sin).
                                typeof value === 'string' ? 'text-lg @max-md:text-base' : 'text-xl @max-md:text-lg',
                            )}
                        >
                            {typeof value === 'number' ? formatNumber(value) : value}
                        </span>
                    )}
                    {hint && !loading && <span className="mt-0.5 block truncate text-[11px] leading-snug text-muted-foreground">{hint}</span>}
                </span>
            </button>
        </Card>
    );
}

/** Qaysi bo‘limga o‘tish mumkin (kartani bosganda). */
export type SummaryTarget = 'log' | 'feedback' | 'parents' | 'bot';

/**
 * Sahifa tepasidagi bir qator: bot holati, bugun yuborilgani/xatosi, yangi murojaatlar va tasdiqlash kutayotgan so‘rovlar.
 * Har bir karta tegishli bo‘limni ochadi. Ma’lumot yuklanmasa karta «—» ko‘rsatadi, sahifani to‘smaydi.
 */
export function ParentSummaryStrip({ summary, onOpen }: { summary: ParentSummary; onOpen: (tab: SummaryTarget) => void }) {
    const { t } = useTranslation();
    const bot = summary.status.data;
    const health = botHealth(bot);
    const botLoading = summary.status.loading && !bot;
    const sent = bot?.messagesToday.SENT ?? 0;
    const failed = bot?.messagesToday.FAILED ?? 0;
    const pending = bot?.messagesToday.PENDING ?? 0;
    const approvals = summary.pendingApprovals;
    const newFeedback = summary.newFeedback;

    return (
        <section aria-label={t('parentAdmin.summary.title')} className="@container">
            <div className="grid grid-cols-2 gap-3 @4xl:grid-cols-4">
                <SummaryTile
                    icon={Bot}
                    label={t('parentAdmin.tabs.bot')}
                    value={health === 'unknown' ? '—' : t(`parentAdmin.summary.bot.${health}`)}
                    hint={bot?.error ?? (bot?.bot?.username ? `@${bot.bot.username}` : undefined)}
                    tone={BOT_TONE[health]}
                    loading={botLoading}
                    onClick={() => onOpen('bot')}
                />
                <SummaryTile
                    icon={Send}
                    label={t('parentAdmin.summary.today')}
                    value={bot ? sent : '—'}
                    hint={bot ? t('parentAdmin.summary.todayHint', { failed: formatNumber(failed), pending: formatNumber(pending) }) : undefined}
                    tone={!bot ? 'neutral' : failed > 0 ? 'danger' : sent > 0 ? 'success' : 'neutral'}
                    loading={botLoading}
                    onClick={() => onOpen('log')}
                />
                <SummaryTile
                    icon={MessageSquareText}
                    label={t('parentAdmin.summary.feedback')}
                    value={newFeedback ?? '—'}
                    hint={summary.unreadFeedback > 0 ? t('parentAdmin.feedback.unread', { count: summary.unreadFeedback }) : undefined}
                    tone={newFeedback ? 'primary' : 'neutral'}
                    loading={summary.feedbackLoading && newFeedback === null}
                    onClick={() => onOpen('feedback')}
                />
                <SummaryTile
                    icon={UserCheck}
                    label={t('parentAdmin.links.title')}
                    value={approvals ?? '—'}
                    hint={t('parentAdmin.summary.approvalsHint')}
                    tone={approvals ? 'warning' : 'neutral'}
                    loading={summary.approvalsLoading && approvals === null}
                    onClick={() => onOpen('parents')}
                />
            </div>
        </section>
    );
}
