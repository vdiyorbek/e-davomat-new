import { useTranslation } from 'react-i18next';

/** Daqiqani «1 soat 15 daq» / «12 daq» ko‘rinishiga keltiradi. */
export function useDuration() {
    const { t } = useTranslation();
    return (minutes: number) => {
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        if (hours === 0) return t('attendance.late.min', { count: rest });
        return rest === 0
            ? t('attendance.late.hour', { count: hours })
            : `${t('attendance.late.hour', { count: hours })} ${t('attendance.late.min', { count: rest })}`;
    };
}
