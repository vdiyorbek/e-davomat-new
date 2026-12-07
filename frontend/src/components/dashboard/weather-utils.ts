import { useEffect, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';

export interface Weather {
    temperature: number;
    feelsLike: number | null;
    code: number;
    isDay: boolean;
    windMs: number | null;
    humidity: number | null;
}

export type Condition = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'showers' | 'thunder';

/** WMO ob-havo kodi → turi. */
export function conditionOf(code: number): Condition {
    if (code === 0) return 'clear';
    if (code <= 2) return 'partly';
    if (code === 3) return 'cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return code >= 80 ? 'showers' : 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 95) return 'thunder';
    return 'cloudy';
}

export const ICONS: Record<Condition, LucideIcon> = {
    clear: Sun,
    partly: CloudSun,
    cloudy: Cloud,
    fog: CloudFog,
    drizzle: CloudDrizzle,
    rain: CloudRain,
    snow: CloudSnow,
    showers: CloudRain,
    thunder: CloudLightning,
};

const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export function useTashkentClock() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = window.setInterval(() => setNow(new Date()), 1000);
        return () => window.clearInterval(id);
    }, []);
    const [hours = '--', minutes = '--', seconds = '--'] = TIME.format(now).split(':');
    return { hours, minutes, seconds };
}

/** Ob-havo ma’lumoti (30 daqiqada yangilanadi, server ham shuncha keshlaydi). */
export function useWeather(scope: string) {
    const weather = useApiQuery<Weather>(`/weather${scope ? `?${scope}` : ''}`);
    useInterval(weather.retry, 30 * 60_000);
    const data = weather.data ?? null;
    return { data, condition: data ? conditionOf(data.code) : null };
}

