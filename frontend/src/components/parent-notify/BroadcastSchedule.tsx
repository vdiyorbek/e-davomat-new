import { CalendarClock, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DatePicker } from '@/components/common/DatePicker';
import { Field } from '@/components/common/Field';
import { TimePicker } from '@/components/common/TimePicker';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { addDays, formatDateTime, todayInTashkent } from '@/lib/date';
import {
    effectiveSchedule,
    SCHEDULE_MAX_DAYS,
    SCHEDULE_MIN_LEAD_MINUTES,
    scheduleProblem,
    sendAtIso,
} from './broadcastSchedule';
import type { ScheduleMode } from './broadcastSchedule';

interface Props {
    mode: ScheduleMode;
    /** `YYYY-MM-DD` (Toshkent). */
    date: string;
    /** `HH:mm` (Toshkent). */
    time: string;
    /** Shoshilinch xabar tungi tinchlik vaqtiga bo‘ysunmaydi. */
    urgent: boolean;
    onModeChange: (mode: ScheduleMode) => void;
    onDateChange: (value: string) => void;
    onTimeChange: (value: string) => void;
}

/** «Hozir yuborish» yoki «Rejalashtirish» (sana va vaqt) tanlovi; tanlangan vaqt qachon chindan ketishini ko‘rsatadi. */
export function BroadcastSchedule({ mode, date, time, urgent, onModeChange, onDateChange, onTimeChange }: Props) {
    const { t } = useTranslation();
    const today = todayInTashkent();
    const problem = mode === 'later' ? scheduleProblem(date, time) : null;
    const effective = mode === 'later' && !problem ? effectiveSchedule(date, time, urgent) : null;
    const when = effective ? formatDateTime(sendAtIso(effective.date, effective.time)) : '';

    let message = '';
    if (problem === 'past') message = t('parentAdmin.broadcast.schedule.past', { minutes: SCHEDULE_MIN_LEAD_MINUTES });
    else if (problem === 'tooFar') message = t('parentAdmin.broadcast.schedule.far', { days: SCHEDULE_MAX_DAYS });
    else if (problem === 'incomplete') message = t('parentAdmin.broadcast.schedule.incomplete');
    else if (effective) message = t(effective.shifted ? 'parentAdmin.broadcast.schedule.shifted' : 'parentAdmin.broadcast.schedule.willSend', { when });

    return (
        <div className="space-y-3 rounded-xl border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t('parentAdmin.broadcast.schedule.label')}</p>
                <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={mode}
                    onValueChange={(next) => next && onModeChange(next as ScheduleMode)}
                    aria-label={t('parentAdmin.broadcast.schedule.label')}
                >
                    <ToggleGroupItem value="now">
                        <Send aria-hidden="true" />
                        {t('parentAdmin.broadcast.schedule.now')}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="later">
                        <CalendarClock aria-hidden="true" />
                        {t('parentAdmin.broadcast.schedule.later')}
                    </ToggleGroupItem>
                </ToggleGroup>
            </div>
            {mode === 'later' && (
                <>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={t('parentAdmin.broadcast.schedule.date')} htmlFor="broadcast-send-date" required>
                            <DatePicker
                                id="broadcast-send-date"
                                value={date}
                                min={today}
                                max={addDays(today, SCHEDULE_MAX_DAYS)}
                                onChange={(event) => onDateChange(event.target.value)}
                            />
                        </Field>
                        <Field label={t('parentAdmin.broadcast.schedule.time')} htmlFor="broadcast-send-time" required>
                            <TimePicker id="broadcast-send-time" value={time} onChange={(event) => onTimeChange(event.target.value)} />
                        </Field>
                    </div>
                    <p
                        role={problem ? 'alert' : 'status'}
                        className={problem ? 'text-sm text-destructive' : 'text-xs leading-5 text-muted-foreground'}
                    >
                        {message}
                    </p>
                </>
            )}
        </div>
    );
}
