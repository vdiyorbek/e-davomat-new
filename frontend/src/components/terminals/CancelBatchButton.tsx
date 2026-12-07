import { useState } from 'react';
import { Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { authorizedPost } from '@/lib/auth-session';

/** Topshiriqni to‘xtatish (faqat bosh administrator sahifasida): navbatdagilar bekor, bajarilayotgani tugaydi. */
export function CancelBatchButton({ batchId, onDone, size = 'sm' }: { batchId: string; onDone: () => void; size?: 'sm' | 'default' }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    async function cancel() {
        if (busy) return;
        const ok = await confirm({
            title: t('syncHistory.batches.cancel.title', { id: batchId }),
            description: t('syncHistory.batches.cancel.description'),
            confirmLabel: t('syncHistory.batches.cancel.confirm'),
            destructive: true,
        });
        if (!ok) return;
        setBusy(true);
        setError('');
        try {
            await authorizedPost(`/person-sync-queue/history/${batchId}/cancel`, {});
            onDone();
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('syncHistory.batches.cancel.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <Button type="button" size={size} variant="outline" disabled={busy} onClick={() => void cancel()} className="text-destructive">
                <Square aria-hidden="true" />
                {busy ? t('syncHistory.batches.cancel.stopping') : t('syncHistory.batches.cancel.button')}
            </Button>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            {dialog}
        </>
    );
}
