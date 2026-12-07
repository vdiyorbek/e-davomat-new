export type DeviceKind = 'phone' | 'tablet' | 'desktop';

/** Qurilma turi (ikonka tanlash uchun). */
export function deviceKind(userAgent: string | null): DeviceKind {
    const ua = userAgent ?? '';
    if (/iPad|Tablet/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return 'tablet';
    if (/iPhone|iPod|Android|Mobile/i.test(ua)) return 'phone';
    return 'desktop';
}

/** User-Agent dan qurilma nomi: «Samsung SM-S918B», «iPhone», «Windows 10/11», «Mac» ... */
export function deviceName(userAgent: string | null): string {
    const ua = userAgent ?? '';
    if (!ua) return '';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) {
        const model = /Android [\d.]+;\s*([^;)]+?)(?:\sBuild|[;)])/.exec(ua)?.[1]?.trim();
        if (model && !/^(K|Mobile|Linux)$/i.test(model)) return model;
        return 'Android';
    }
    if (/Windows NT 10/.test(ua)) return 'Windows';
    if (/Windows/.test(ua)) return 'Windows';
    if (/Mac OS X|Macintosh/.test(ua)) return 'Mac';
    if (/CrOS/.test(ua)) return 'Chromebook';
    if (/Linux|X11/.test(ua)) return 'Linux';
    return '';
}

/** User-Agent dan brauzer nomi (+ asosiy versiya). */
export function browserName(userAgent: string | null): string {
    const ua = userAgent ?? '';
    const pick = (label: string, re: RegExp) => {
        const v = re.exec(ua)?.[1];
        return v ? `${label} ${v}` : label;
    };
    if (/Edg\//.test(ua)) return pick('Edge', /Edg\/(\d+)/);
    if (/OPR\//.test(ua)) return pick('Opera', /OPR\/(\d+)/);
    if (/YaBrowser/.test(ua)) return pick('Yandex', /YaBrowser\/(\d+)/);
    if (/SamsungBrowser/.test(ua)) return pick('Samsung Internet', /SamsungBrowser\/(\d+)/);
    if (/Firefox\//.test(ua) || /FxiOS/.test(ua)) return pick('Firefox', /(?:Firefox|FxiOS)\/(\d+)/);
    if (/Telegram/i.test(ua)) return 'Telegram';
    if (/Chrome\/|CriOS/.test(ua)) return pick('Chrome', /(?:Chrome|CriOS)\/(\d+)/);
    if (/Safari\//.test(ua)) return pick('Safari', /Version\/(\d+)/);
    return '';
}

/** Qisqa matn: «Samsung SM-S918B · Chrome 131». Ma'lumot bo'lmasa '—'. */
export function describeDevice(userAgent: string | null): string {
    if (!userAgent) return '—';
    const text = [deviceName(userAgent), browserName(userAgent)].filter(Boolean).join(' · ');
    return text || userAgent.slice(0, 40);
}

/** Excel ochadigan CSV (UTF-8 BOM, `;` ajratgich) yuklab beradi. */
export function downloadCsv(filename: string, rows: string[][]): void {
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const content = '﻿' + rows.map((row) => row.map(escape).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Blob ni fayl sifatida yuklab beradi. */
export function downloadBlob(filename: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
