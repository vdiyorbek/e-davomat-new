import { Moon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { ICONS, useTashkentClock } from './weather-utils';
import type { Condition, Weather } from './weather-utils';

/**
 * Soat va ob-havo: kartochkasiz, to‘g‘ridan-to‘g‘ri sarlavha fonining (osmon sahnasi) ustida.
 * Matn oq rangda — fon har doim yetarlicha to‘q.
 */
export function WeatherReadout({ data, condition }: { data: Weather | null; condition: Condition | null }) {
    const { t } = useTranslation();
    const { hours, minutes, seconds } = useTashkentClock();
    const Icon = data && condition ? (condition === 'clear' && !data.isDay ? Moon : ICONS[condition]) : null;
    const details = data
        ? [
              data.feelsLike !== null ? t('weather.feelsLike', { value: data.feelsLike }) : null,
              data.humidity !== null ? t('weather.humidity', { value: Math.round(data.humidity) }) : null,
              data.windMs !== null ? t('weather.wind', { value: data.windMs }) : null,
          ].filter(Boolean)
        : [];
    const scene = Boolean(data && condition);
    const muted = scene ? 'text-white/80' : 'text-muted-foreground';

    return (
        <div
            className={cn(
                // Telefon: ikki ustunli qator (chapda soat, o‘ngda harorat); planshet/kompyuter: o‘ng tomonda ustun.
                'relative flex w-full items-center justify-between gap-4 border-t border-current/15 pt-3 md:w-auto md:min-w-48 md:flex-col md:items-end md:justify-start md:gap-3 md:border-0 md:pt-0 md:text-right lg:min-w-56',
                scene && 'text-white [text-shadow:0_1px_3px_rgba(0,0,0,.3)]',
            )}
        >
            <div role="timer" aria-label={t('weather.time')}>
                <p className="font-heading text-3xl leading-none font-bold tabular-nums md:text-4xl">
                    {hours}:{minutes}
                    <span className={cn('ml-1.5 text-base font-medium', muted)}>{seconds}</span>
                </p>
                <p className={cn('mt-1 text-xs', muted)}>{t('weather.timezone')}</p>
            </div>
            {data && Icon && condition && (
                <div className="flex flex-col items-end gap-1 text-right" title={details.join(' · ')}>
                    <div className="flex items-center gap-2.5">
                        <Icon aria-hidden="true" className="size-8 shrink-0 text-white" strokeWidth={1.6} />
                        <p className="font-heading text-2xl leading-none font-bold tabular-nums md:text-3xl">
                            {data.temperature > 0 ? '+' : ''}
                            {data.temperature}°
                        </p>
                    </div>
                    <p className={cn('text-xs font-medium', muted)}>{t(`weather.conditions.${condition}`)}</p>
                    <p className={cn('hidden max-w-60 text-[11px] leading-4 sm:block', muted)}>{details.join(' · ')}</p>
                </div>
            )}
        </div>
    );
}
