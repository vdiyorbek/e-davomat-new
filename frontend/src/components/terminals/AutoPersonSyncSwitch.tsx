import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

interface AutoPersonSyncSwitchProps {
    checked: boolean;
    onCheckedChange: (value: boolean) => void;
}

/** «Yangi shaxslarni avtomatik yuklash» tumbleri (terminal yaratish va tahrirlash shakllari uchun). */
export function AutoPersonSyncSwitch({ checked, onCheckedChange }: AutoPersonSyncSwitchProps) {
    const { t } = useTranslation();
    const id = useId();

    return (
        <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 px-4 py-3">
            <div className="min-w-0">
                <Label htmlFor={id} className="leading-5">
                    {t('terminals.form.autoPersonSync')}
                </Label>
                <p className="mt-0.5 text-xs text-muted-foreground">{t('terminals.form.autoPersonSyncHint')}</p>
            </div>
            <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} className="mt-0.5" />
        </div>
    );
}
