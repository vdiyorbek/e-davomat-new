/**
 * E’lon mazmuni: forma, shablonlar va sinov yuborish uchun umumiy turlar hamda sof yordamchilar.
 * (Komponent fayllaridan alohida: react-refresh qoidasi komponent faylidan boshqa narsa eksport qilishni man etadi.)
 */

export const BROADCAST_TYPES = ['ANNOUNCEMENT', 'URGENT', 'REMINDER', 'CONGRATS', 'INFO'] as const;
export type BroadcastType = (typeof BROADCAST_TYPES)[number];

export const BROADCAST_LANGUAGES = [
    { code: 'uz', label: 'O‘zbekcha' },
    { code: 'uz-Cyrl', label: 'Ўзбекча' },
    { code: 'ru', label: 'Русский' },
    { code: 'en', label: 'English' },
    { code: 'kk', label: 'Қазақша' },
    { code: 'ky', label: 'Кыргызча' },
    { code: 'tg', label: 'Тоҷикӣ' },
] as const;

/** Tilning qisqa belgisi (shablonlar ro‘yxatidagi nishonlar uchun). */
export const LANGUAGE_SHORT: Record<string, string> = { uz: 'UZ', 'uz-Cyrl': 'ЎЗ', ru: 'RU', en: 'EN', kk: 'KK', ky: 'KY', tg: 'TG' };

export const BUTTON_KINDS = ['NONE', 'CABINET', 'URL'] as const;
export type ButtonKind = (typeof BUTTON_KINDS)[number];

export type Texts = Record<string, { title: string; body: string }>;

/** Serverga yuboriladigan tugma (yoki `null` — tugmasiz). */
export interface ButtonPayload {
    kind: 'CABINET' | 'URL';
    url?: string;
    labels: Record<string, string>;
}

/** E’lonning matnga oid qismi — shablon aynan shuni saqlaydi (kimga va fayl kirmaydi). */
export interface BroadcastContent {
    type: BroadcastType;
    texts: Texts;
    button: ButtonPayload | null;
    protectContent: boolean;
}

export function isBroadcastType(value: unknown): value is BroadcastType {
    return typeof value === 'string' && (BROADCAST_TYPES as readonly string[]).includes(value);
}

export function isHttpsUrl(value: string): boolean {
    try {
        return new URL(value).protocol === 'https:';
    } catch {
        return false;
    }
}

/** Matni bor tillarnigina qoldiradi (bo‘shliqlari olib tashlangan holda). */
export function cleanTexts(texts: Texts): Texts {
    const result: Texts = {};
    for (const [code, value] of Object.entries(texts)) {
        const body = value.body.trim();
        if (body) result[code] = { title: value.title.trim(), body };
    }
    return result;
}

/** Forma holatidan serverga yuboriladigan tugma. */
export function buildButton(kind: ButtonKind, url: string, labels: Record<string, string>): ButtonPayload | null {
    if (kind === 'NONE') return null;
    const clean: Record<string, string> = {};
    for (const [code, value] of Object.entries(labels)) {
        if (value.trim()) clean[code] = value.trim();
    }
    return kind === 'URL' ? { kind, url: url.trim(), labels: clean } : { kind, labels: clean };
}

/** Shablondan kelgan tugmani forma maydonlariga qaytaradi. */
export function splitButton(button: ButtonPayload | null | undefined): { kind: ButtonKind; url: string; labels: Record<string, string> } {
    if (!button) return { kind: 'NONE', url: '', labels: {} };
    return { kind: button.kind, url: button.url ?? '', labels: { ...button.labels } };
}

/** Shablondan kelgan matnlarni forma holatiga (`title` doim satr) o‘tkazadi. */
export function normalizeTexts(texts: Record<string, { title?: string; body?: string }> | null | undefined): Texts {
    const result: Texts = {};
    for (const [code, value] of Object.entries(texts ?? {})) {
        if (value?.body) result[code] = { title: value.title ?? '', body: value.body };
    }
    return result;
}

/**
 * So‘rov tanasi. Fayl bo‘lsa `multipart/form-data` (fayl oxirgi maydon), bo‘lmasa oddiy JSON.
 * `extra` ichidagi satrlar o‘z holicha, boshqa qiymatlar JSON sifatida yoziladi (server ularni ochadi).
 */
export function contentPayload(content: BroadcastContent, extra: Record<string, unknown>, file: File | null): unknown {
    if (!file) return { type: content.type, texts: content.texts, button: content.button, protectContent: content.protectContent, ...extra };
    const form = new FormData();
    form.append('type', content.type);
    form.append('texts', JSON.stringify(content.texts));
    if (content.button) form.append('button', JSON.stringify(content.button));
    form.append('protectContent', String(content.protectContent));
    for (const [key, value] of Object.entries(extra)) {
        if (value === undefined || value === null) continue;
        form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    form.append('file', file);
    return form;
}

/** Mazmun barmog‘i: sinov yuborilgandan keyin o‘zgargan-o‘zgarmaganini bilish uchun (faylning o‘zi emas, belgilari). */
export function contentSignature(content: BroadcastContent, file: File | null): string {
    return JSON.stringify([content.type, content.texts, content.button, content.protectContent, file ? [file.name, file.size, file.lastModified] : null]);
}
