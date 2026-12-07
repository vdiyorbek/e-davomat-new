import { useEffect, useState } from 'react';
import { CalendarDays, Moon, Sun, Sunrise, Sunset } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';
import { WeatherReadout } from './WeatherReadout';
import { useWeather } from './weather-utils';
import type { Condition, Weather } from './weather-utils';
import { WeatherScene } from './WeatherScene';

const HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', hourCycle: 'h23' });

type Part = 'night' | 'morning' | 'day' | 'evening';

function partOfDay(date: Date): Part {
    const hour = Number(HOUR.format(date));
    if (hour < 5 || hour >= 22) return 'night';
    if (hour < 12) return 'morning';
    if (hour < 18) return 'day';
    return 'evening';
}

const ICONS: Record<Part, LucideIcon> = { night: Moon, morning: Sunrise, day: Sun, evening: Sunset };

interface Props {
    eyebrow: string;
    title: string;
    /** Statistika sanasi (masalan, «2026-yil 25-noyabr, Chorshanba»). */
    date: string;
    updatedAt: string | null;
    /** Ob-havo so‘rovi parametrlari (hudud): sarlavha foni va soat-ob-havo shundan olinadi. */
    weatherScope: string;
}

/** Bosh sahifa sarlavhasi: ob-havo ma’lumotini o‘zi oladi va ko‘rinishga beradi. */
export function DashboardHero({ weatherScope, ...rest }: Props) {
    const { data, condition } = useWeather(weatherScope);
    return <DashboardHeroView {...rest} weather={data} condition={condition} />;
}

/** Sarlavha ko‘rinishi: salomlashish, hudud nomi, sana/yangilanish chiplari; fon — ob-havo osmoni, o‘ngda soat va harorat. */
export function DashboardHeroView({
    eyebrow,
    title,
    date,
    updatedAt,
    weather,
    condition,
}: Omit<Props, 'weatherScope'> & { weather: Weather | null; condition: Condition | null }) {
    const { t } = useTranslation();
    const { session } = useAuth();
    const { resolved } = useTheme();
    const profile = session?.profile;
    const [part, setPart] = useState<Part>(() => partOfDay(new Date()));
    useEffect(() => {
        const id = window.setInterval(() => setPart(partOfDay(new Date())), 60_000);
        return () => window.clearInterval(id);
    }, []);
    const Icon = ICONS[part];
    const sky = Boolean(weather && condition);
    // Kun/tun: ob-havo xizmati ma’lumoti keshda eskirgan bo‘lishi mumkin — Toshkent soati bilan ham tekshiramiz (tunda quyosh chiqmasin).
    const hour = Number(HOUR.format(new Date()));
    const isDay = Boolean(weather?.isDay) && hour >= 5 && hour < 21;
    const chip = sky ? 'border-white/25 bg-white/15 text-white backdrop-blur-sm' : 'bg-background/60';
    const name = profile?.firstName?.trim() || profile?.login || '';

    return (
        <header
            className={cn(
                'relative isolate overflow-hidden rounded-2xl border p-4 shadow-sm sm:rounded-3xl sm:p-6 lg:p-7',
                sky ? 'border-white/15 text-white [text-shadow:0_1px_3px_rgba(0,0,0,.3)] dark:border-white/10' : 'bg-card/70 backdrop-blur-sm',
            )}
        >
            {sky && weather && condition ? (
                <WeatherScene condition={condition} isDay={isDay} tall dark={resolved === 'dark'} />
            ) : (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
                    <div className="absolute -top-28 -left-20 size-80 rounded-full bg-primary/15 blur-3xl" />
                    <div className="absolute -right-16 -bottom-32 size-80 rounded-full bg-violet-500/10 blur-3xl" />
                    <div className="bg-brand-gradient absolute inset-y-0 left-0 w-1 opacity-70" />
                </div>
            )}
            <div className="relative flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-5">
                <div className="min-w-0 space-y-2.5 sm:space-y-3">
                    <p className={cn('inline-flex items-center gap-2 rounded-full border py-1 pr-3 pl-2 text-xs font-medium', chip, !sky && 'text-muted-foreground')}>
                        <Icon aria-hidden="true" className={cn('size-4', !sky && 'text-primary')} />
                        <span>
                            {t(`dashboard.hero.${part}`)}
                            {name ? `, ${name}` : ''}
                        </span>
                    </p>
                    <div>
                        <p className="mb-1.5 inline-flex items-center gap-2 text-xs font-bold tracking-[0.16em] uppercase">
                            <span aria-hidden="true" className={cn('h-0.5 w-6 rounded-full', sky ? 'bg-white/80' : 'bg-brand-gradient')} />
                            <span className={sky ? 'text-white/90' : 'text-brand-gradient'}>{eyebrow}</span>
                        </p>
                        <h1 className={sky ? 'text-white' : undefined}>{title}</h1>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                        <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1', chip)} title={t('dashboard.hero.dataDate')}>
                            <CalendarDays aria-hidden="true" className={cn('size-4', !sky && 'text-primary')} />
                            {date}
                        </span>
                        {updatedAt && (
                            <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1', chip, !sky && 'text-muted-foreground')}>
                                <span aria-hidden="true" className="relative flex size-2">
                                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />
                                    <span className="relative inline-flex size-2 rounded-full bg-success" />
                                </span>
                                {t('dashboard.hero.updated', { time: updatedAt })}
                            </span>
                        )}
                    </div>
                </div>
                <WeatherReadout data={weather} condition={condition} />
            </div>
        </header>
    );
}
