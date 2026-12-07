import { useId, useState } from 'react';
import { Check, Loader2, RefreshCw, Settings2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { SelectField } from '@/components/common/SelectField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ErrorState, LoadingState } from '@/components/common/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiQuery } from '@/hooks/useApiQuery';
import { applyFaceAiSettings } from '@/lib/terminals-api';
import type { FaceAiSettingStep, FaceAiSettingsInput, FaceAiSettingsResult, FaceAiSettingsView } from '@/lib/terminals-api';
import type { Terminal } from '@/types/terminal';

import { Stat } from './FaceAiStat';

const ROLES = ['stranger', 'whitelist', 'blacklist', 'vip'] as const;
const MIN_INTERVAL = 1;
const MAX_INTERVAL = 120;

type VoiceChoice = 'keep' | 'off' | 'on';

/** Sozlamalarni kameraga yozish natijasi: har bir sozlama uchun belgi va kamera xabari. */
export function SettingSteps({ steps }: { steps: FaceAiSettingStep[] }) {
    const { t } = useTranslation();
    return (
        <ul className="divide-y rounded-lg border text-sm" role="status">
            {steps.map((step) => (
                <li key={step.key} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                        <p className="font-medium">{t(`terminals.faceDialog.settings.steps.${step.key}`)}</p>
                        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{step.message}</p>
                    </div>
                    <StatusBadge tone={step.ok ? 'success' : 'danger'}>
                        {step.ok ? <Check aria-hidden="true" className="size-3" /> : <X aria-hidden="true" className="size-3" />}
                        {step.ok ? t('terminals.faceDialog.settings.ok') : t('terminals.faceDialog.settings.fail')}
                    </StatusBadge>
                </li>
            ))}
        </ul>
    );
}

/**
 * Kamera sozlamalari: tanish parametrlari (faqat o‘qiladi), tavsiya etilgan sozlamalarni bir tugma bilan yozish
 * (hodisa rasmi, qayta tanish oralig‘i, ixtiyoriy: ovoz). Rele (eshik) hech qachon o‘zgartirilmaydi.
 */
export function FaceAiSettingsPanel({ terminal, canManage }: { terminal: Terminal; canManage: boolean }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const intervalId = useId();
    const voiceId = useId();
    const settings = useApiQuery<FaceAiSettingsView>(`/terminals/${terminal.id}/faceai/settings`, { timeoutMs: 30_000 });

    const view = settings.data;
    const checking = settings.loading || settings.refreshing;

    const [useUploadType, setUseUploadType] = useState(true);
    const [useInterval, setUseInterval] = useState(true);
    const [intervalInput, setIntervalInput] = useState<string | null>(null);
    const [voice, setVoice] = useState<VoiceChoice>('keep');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<FaceAiSettingsResult | null>(null);
    const [error, setError] = useState('');

    const intervalText = intervalInput ?? String(view?.recommended.recognitionIntervalSeconds ?? 10);
    const intervalValue = /^\d+$/.test(intervalText.trim()) ? Number(intervalText.trim()) : NaN;
    const intervalValid = intervalValue >= MIN_INTERVAL && intervalValue <= MAX_INTERVAL;
    const intervalError = useInterval && !intervalValid;

    const selected = [useUploadType, useInterval, voice !== 'keep'].filter(Boolean).length;
    const canApply = canManage && !busy && !checking && !!view && selected > 0 && !intervalError;

    const flag = (value: number | null): string =>
        value === 1 ? t('terminals.faceDialog.settings.on') : value === 2 ? t('terminals.faceDialog.settings.off') : '—';

    async function apply() {
        if (!view || !canApply) return;
        const input: FaceAiSettingsInput = {};
        const items: string[] = [];
        if (useUploadType) {
            input.uploadType = view.recommended.uploadType;
            items.push(t('terminals.faceDialog.settings.items.uploadType'));
        }
        if (useInterval) {
            input.recognitionIntervalSeconds = intervalValue;
            items.push(t('terminals.faceDialog.settings.items.interval', { seconds: intervalValue }));
        }
        if (voice !== 'keep') {
            input.voice = voice;
            items.push(t(voice === 'off' ? 'terminals.faceDialog.settings.items.voiceOff' : 'terminals.faceDialog.settings.items.voiceOn'));
        }

        const ok = await confirm({
            title: t('terminals.faceDialog.settings.confirmTitle'),
            description: t('terminals.faceDialog.settings.confirmDescription', { items: items.join('; ') }),
            confirmLabel: t('terminals.faceDialog.settings.apply'),
        });
        if (!ok) return;

        setBusy(true);
        setError('');
        setResult(null);
        try {
            setResult(await applyFaceAiSettings(terminal.id, input));
            settings.retry();
        } catch (caught: unknown) {
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.settings.applyFailed'));
        } finally {
            setBusy(false);
        }
    }

    const relayOn = view?.setup.alarmOut.some((role) => role.sensorOut === 1) ?? false;

    return (
        <section className="space-y-4 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 basis-56">
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <Settings2 aria-hidden="true" className="size-4 text-muted-foreground" />
                        {t('terminals.faceDialog.settings.title')}
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t('terminals.faceDialog.settings.hint')}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={checking || busy} onClick={settings.retry}>
                    <RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} />
                    {t('terminals.faceDialog.settings.refresh')}
                </Button>
            </div>

            {settings.loading ? (
                <LoadingState rows={2} />
            ) : settings.error || !view ? (
                <ErrorState message={settings.error || t('terminals.faceDialog.settings.failed')} onRetry={settings.retry} />
            ) : (
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Stat label={t('terminals.faceDialog.settings.livedetect')} value={<span className="text-base">{flag(view.setup.livedetect)}</span>} />
                        <Stat
                            label={t('terminals.faceDialog.settings.threshold')}
                            value={view.setup.frthreshold === null ? '—' : view.setup.frthreshold}
                            hint={t('terminals.faceDialog.settings.thresholdHint')}
                        />
                        <Stat label={t('terminals.faceDialog.settings.mask')} value={<span className="text-base">{flag(view.setup.checkmask)}</span>} />
                        <Stat label={t('terminals.faceDialog.settings.hat')} value={<span className="text-base">{flag(view.setup.checkhat)}</span>} />
                    </div>

                    {view.setup.alarmOut.length > 0 && (
                        <div className="overflow-x-auto rounded-lg border">
                            <table className="w-full text-sm">
                                <caption className="sr-only">{t('terminals.faceDialog.settings.roles.title')}</caption>
                                <thead className="bg-muted/40 text-xs text-muted-foreground">
                                    <tr>
                                        <th scope="col" className="px-3 py-2 text-left font-medium">
                                            {t('terminals.faceDialog.settings.roles.title')}
                                        </th>
                                        <th scope="col" className="px-3 py-2 text-center font-medium">
                                            {t('terminals.faceDialog.settings.roles.voice')}
                                        </th>
                                        <th scope="col" className="px-3 py-2 text-center font-medium">
                                            {t('terminals.faceDialog.settings.roles.relay')}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y">
                                    {view.setup.alarmOut.map((role, index) => (
                                        <tr key={ROLES[index] ?? index}>
                                            <th scope="row" className="px-3 py-1.5 text-left font-normal">
                                                {ROLES[index] ? t(`terminals.faceDialog.settings.roles.${ROLES[index]}`) : `#${index + 1}`}
                                            </th>
                                            <td className="px-3 py-1.5 text-center">{role.voiceOut === 1 ? t('terminals.faceDialog.settings.on') : t('terminals.faceDialog.settings.off')}</td>
                                            <td className="px-3 py-1.5 text-center">{role.sensorOut === 1 ? t('terminals.faceDialog.settings.on') : t('terminals.faceDialog.settings.off')}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {relayOn && (
                        <Alert>
                            <AlertDescription>{t('terminals.faceDialog.settings.relayNote')}</AlertDescription>
                        </Alert>
                    )}
                </div>
            )}

            {canManage && view && (
                <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
                    <h4 className="text-sm font-semibold">{t('terminals.faceDialog.settings.recommended')}</h4>

                    <div className="flex items-start gap-2.5">
                        <Checkbox id={`${intervalId}-upload`} checked={useUploadType} disabled={busy} onCheckedChange={(next) => setUseUploadType(next === true)} className="mt-0.5" />
                        <div className="space-y-0.5">
                            <Label htmlFor={`${intervalId}-upload`}>{t('terminals.faceDialog.settings.uploadType')}</Label>
                            <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.settings.uploadTypeHint')}</p>
                        </div>
                    </div>

                    <div className="flex items-start gap-2.5">
                        <Checkbox id={`${intervalId}-use`} checked={useInterval} disabled={busy} onCheckedChange={(next) => setUseInterval(next === true)} className="mt-0.5" />
                        <div className="min-w-0 flex-1 space-y-1">
                            <Label htmlFor={`${intervalId}-use`}>{t('terminals.faceDialog.settings.interval')}</Label>
                            <div className="flex items-center gap-2">
                                <Input
                                    id={intervalId}
                                    inputMode="numeric"
                                    className="w-24"
                                    value={intervalText}
                                    disabled={busy || !useInterval}
                                    aria-invalid={intervalError}
                                    aria-label={t('terminals.faceDialog.settings.interval')}
                                    onChange={(event) => setIntervalInput(event.target.value)}
                                />
                                <span className="text-sm text-muted-foreground">{t('terminals.faceDialog.settings.intervalUnit')}</span>
                            </div>
                            <p className={intervalError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                                {intervalError
                                    ? t('terminals.faceDialog.settings.intervalInvalid', { min: MIN_INTERVAL, max: MAX_INTERVAL })
                                    : t('terminals.faceDialog.settings.intervalHint')}
                            </p>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor={voiceId}>{t('terminals.faceDialog.settings.voice')}</Label>
                        <SelectField
                            id={voiceId}
                            value={voice}
                            searchable={false}
                            disabled={busy}
                            onValueChange={(next) => setVoice(next === 'off' || next === 'on' ? next : 'keep')}
                            options={[
                                { value: 'keep', label: t('terminals.faceDialog.settings.voiceKeep') },
                                { value: 'off', label: t('terminals.faceDialog.settings.voiceOff') },
                                { value: 'on', label: t('terminals.faceDialog.settings.voiceOn') },
                            ]}
                            className="sm:max-w-xs"
                        />
                        <p className="text-xs text-muted-foreground">{t('terminals.faceDialog.settings.voiceHint')}</p>
                    </div>

                    <Button type="button" size="sm" disabled={!canApply} onClick={() => void apply()}>
                        {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Settings2 aria-hidden="true" />}
                        {busy ? t('terminals.faceDialog.settings.applying') : t('terminals.faceDialog.settings.apply')}
                    </Button>
                </div>
            )}

            {result && (
                <div className="space-y-1.5">
                    <p className="text-sm font-medium">{t('terminals.faceDialog.settings.resultTitle')}</p>
                    <SettingSteps steps={result.steps} />
                </div>
            )}
            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {dialog}
        </section>
    );
}
