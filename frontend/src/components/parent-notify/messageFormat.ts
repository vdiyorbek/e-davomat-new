/** Texnik sababni (xato matnini) tushunarli kalitga aylantiradi; noma’lum bo‘lsa — null. */
export function reasonKey(error: string): string | null {
    if (/bepul limit/i.test(error)) return 'limit';
    if (/takroriy chiqish/i.test(error)) return 'duplicate';
    if (/yangi hodisa/i.test(error)) return 'newer';
    if (/blocked by the user|deactivated|chat not found/i.test(error)) return 'blocked';
    if (/bekor qilindi/i.test(error)) return 'canceled';
    if (/^Rasm yuborilmadi/i.test(error)) return 'photo';
    return null;
}

/** Qisqa davomiylik: «3 soniya», «2 daq 10 soniya», «1 soat 5 daq». */
export function duration(ms: number, t: (key: string, options?: Record<string, unknown>) => string): string {
    const total = Math.max(0, Math.round(ms / 1000));
    if (total < 60) return t('parentAdmin.messages.dur.s', { s: total });
    if (total < 3600) return t('parentAdmin.messages.dur.ms', { m: Math.floor(total / 60), s: total % 60 });
    return t('parentAdmin.messages.dur.hm', { h: Math.floor(total / 3600), m: Math.floor((total % 3600) / 60) });
}
