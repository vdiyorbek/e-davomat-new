/** Jurnalga yozishdan oldin sirlarni yashiradi va hajmini cheklaydi. */

const SECRET_KEY =
  /pass|pwd|token|secret|hash|authorization|cookie|apikey|api_key/i;
const MAX_STRING = 300;
const MAX_ARRAY = 20;
const MAX_DEPTH = 4;
const MAX_JSON_BYTES = 4096;
export const REDACTED = '[yashirin]';

/** Shaxsiy identifikatorlar: to‘liq yozilmaydi, faqat oxirgi 3–4 raqami (kim ekanini aniqlash uchun yetarli). */
const PERSONAL_KEY = /pnfl|pinfl|passport|phone|telefon|birthcert|metrika/i;

function maskPersonal(value: unknown): unknown {
  if (typeof value !== 'string' && typeof value !== 'number') return value;
  const text = String(value);
  return text.length <= 4
    ? '***'
    : `${'*'.repeat(text.length - 4)}${text.slice(-4)}`;
}

function clean(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string')
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Buffer.isBuffer(value)) return `[fayl ${value.length} bayt]`;
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ARRAY)
      .map((item) => clean(item, depth + 1));
    return value.length > MAX_ARRAY
      ? [...items, `… yana ${value.length - MAX_ARRAY} ta`]
      : items;
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      result[key] = SECRET_KEY.test(key)
        ? REDACTED
        : PERSONAL_KEY.test(key)
          ? maskPersonal(item)
          : clean(item, depth + 1);
    }
    return result;
  }
  return typeof value === 'bigint' ? value.toString() : '[…]';
}

/** So‘rov ma’lumotlarini xavfsiz ko‘rinishga keltiradi (sirlar yashirilgan, hajmi cheklangan). */
export function sanitizeDetails(
  value: unknown,
): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  const cleaned = clean(value, 0);
  if (typeof cleaned !== 'object' || cleaned === null)
    return { value: cleaned };
  const json = JSON.stringify(cleaned);
  if (json.length > MAX_JSON_BYTES)
    return { qisqartirilgan: true, hajm: json.length };
  return cleaned as Record<string, unknown>;
}
