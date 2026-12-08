import type { BotStatus } from '@/components/parent-notify/BotTab';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';

/** Sonlar shuncha millisoniyada bir yangilanadi (brauzer tabi yashirin bo‘lsa to‘xtaydi). */
const REFRESH_MS = 60_000;

interface FeedbackCounts {
    summary: Record<string, number>;
    unread: number;
}

/**
 * «Ota-onalar bilan aloqa» sahifasi tepasidagi qisqa ko‘rinish uchun ma’lumotlar:
 * bot holati va bugungi xabarlar, yangi murojaatlar, tasdiqlash kutayotgan so‘rovlar.
 * Mavjud so‘rovlardan foydalanadi: serverda yangi manzil kerak emas.
 */
export function useParentSummary() {
    const status = useApiQuery<BotStatus>('/parent-notify/status');
    // limit=5 — serverdagi eng kichik qiymat; bizga ro‘yxat emas, faqat `summary` va `unread` kerak.
    const feedback = useApiQuery<FeedbackCounts>('/parent-notify/feedback?page=1&limit=5');
    const approvals = useApiQuery<{ total: number }>('/parent-notify/link-requests?status=PENDING&page=1');

    /** Murojaat va so‘rov sonlari (bo‘limdagi amaldan keyin: o‘qildi, javob berildi, tasdiqlandi). */
    function refreshCounts() {
        feedback.retry();
        approvals.retry();
    }

    /** Hammasi, shu jumladan Telegram holati («Yangilash» tugmasi va avtomatik yangilanish). */
    function refresh() {
        status.retry();
        refreshCounts();
    }

    useInterval(refresh, REFRESH_MS);

    return {
        status,
        /** Holati «Yangi» bo‘lgan murojaatlar; hali yuklanmagan yoki xato bo‘lsa — null. */
        newFeedback: feedback.data ? (feedback.data.summary.NEW ?? 0) : null,
        unreadFeedback: feedback.data?.unread ?? 0,
        feedbackLoading: feedback.loading,
        pendingApprovals: approvals.data ? approvals.data.total : null,
        approvalsLoading: approvals.loading,
        refresh,
        refreshCounts,
    };
}

export type ParentSummary = ReturnType<typeof useParentSummary>;

export type BotHealth = 'ok' | 'off' | 'error' | 'noWebhook' | 'webhookError' | 'unknown';

/** Bot holati bir so‘zda: sozlanganmi, Telegram bilan aloqa bormi, webhook o‘rnatilganmi va yaqinda xato bo‘lmaganmi. */
export function botHealth(status: BotStatus | null): BotHealth {
    if (!status) return 'unknown';
    if (!status.configured) return 'off';
    if (status.error) return 'error';
    if (!status.webhook?.url) return 'noWebhook';
    if (status.webhook.lastError && !status.webhook.lastErrorOld) return 'webhookError';
    return 'ok';
}

/** Botda e’tibor talab qiladigan holat bormi (bo‘lim belgisida qizil nuqta). */
export function botNeedsAttention(health: BotHealth): boolean {
    return health !== 'ok' && health !== 'unknown';
}
