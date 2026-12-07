import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useDuration } from '@/hooks/useDuration';
import { cn } from '@/lib/utils';

interface Props {
    isLate: boolean | null | undefined;
    minutes: number | null | undefined;
    className?: string;
}

/** «12 daq kechikdi» — faqat maktab chegarasidan oshgan kechikishda ko‘rinadi. */
export function LateBadge({ isLate, minutes, className }: Props) {
    const { t } = useTranslation();
    const duration = useDuration();
    if (!isLate || minutes == null) return null;
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 rounded-md bg-warning/20 px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-foreground tabular-nums',
                className,
            )}
            title={t('attendance.late.title')}
        >
            <Clock aria-hidden="true" className="size-3" />
            {t('attendance.late.after', { time: duration(minutes) })}
        </span>
    );
}
