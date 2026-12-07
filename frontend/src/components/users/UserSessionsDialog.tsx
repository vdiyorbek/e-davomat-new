import { useTranslation } from 'react-i18next';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

import { SessionsPanel } from './SessionsPanel';

export interface SessionsUser {
    id: number;
    login: string;
    fullName: string;
}

/** Bosh admin: foydalanuvchining faol sessiyalari va ularni tugatish. */
export function UserSessionsDialog({ user, onClose }: { user: SessionsUser | null; onClose: () => void }) {
    const { t } = useTranslation();
    return (
        <Dialog open={user !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t('users.sessions.title')}</DialogTitle>
                    <DialogDescription>
                        {user?.fullName || user?.login} · @{user?.login}
                    </DialogDescription>
                </DialogHeader>
                {user && <SessionsPanel key={user.id} basePath={`/users/${user.id}/sessions`} />}
            </DialogContent>
        </Dialog>
    );
}
