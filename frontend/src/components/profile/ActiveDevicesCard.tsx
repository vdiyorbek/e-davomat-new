import { MonitorSmartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SessionsPanel } from '@/components/users/SessionsPanel';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

/** Profil: o‘zim kirgan qurilmalar; yo‘qolgan telefon/boshqa kompyuterdan chiqish. */
export function ActiveDevicesCard() {
    const { t } = useTranslation();
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                    <MonitorSmartphone aria-hidden="true" className="size-5 text-primary" />
                    {t('users.sessions.ownTitle')}
                </CardTitle>
                <CardDescription>{t('users.sessions.ownDescription')}</CardDescription>
            </CardHeader>
            <Separator />
            <CardContent>
                <SessionsPanel basePath="/me/sessions" own />
            </CardContent>
        </Card>
    );
}
