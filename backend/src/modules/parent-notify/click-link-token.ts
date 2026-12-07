import { createHmac, timingSafeEqual } from 'node:crypto';

import { telegramConfig } from './telegram-api.service';

export type ClickPlan = 'MONTH' | 'YEAR';

const TTL_MS = 60 * 24 * 3600_000; // bot xabaridagi tugma uzoq vaqt ishlashi uchun

const sign = (payload: string): string =>
  createHmac('sha256', telegramConfig().secret)
    .update(`click-go:${payload}`)
    .digest('base64url')
    .slice(0, 32);

/**
 * Bot tugmasi uchun imzolangan havola: bosilganda server to‘lov buyurtmasini yaratib, Click'ga yo‘naltiradi.
 * Token faqat «shu ota-onaga shu tarif uchun buyurtma ochish» huquqini beradi (summa serverdan olinadi).
 */
export function clickGoUrl(linkId: number, plan: ClickPlan): string | null {
  const { publicUrl, secret } = telegramConfig();
  if (!publicUrl.startsWith('https://') || secret.length < 16) return null;
  const payload = `${linkId}.${plan}.${Date.now() + TTL_MS}`;
  const token = `${Buffer.from(payload).toString('base64url')}.${sign(payload)}`;
  return `${publicUrl}/api/billing/click/go?t=${token}`;
}

/** Tokenni tekshiradi: imzo va muddat to‘g‘ri bo‘lsa {linkId, plan}. */
export function readClickGoToken(
  token: string,
): { linkId: number; plan: ClickPlan } | null {
  const [body = '', mac = ''] = token.split('.');
  let payload = '';
  try {
    payload = Buffer.from(body, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  const [linkId, plan, exp] = payload.split('.');
  if ((plan !== 'MONTH' && plan !== 'YEAR') || Number(exp) < Date.now())
    return null;
  const id = Number(linkId);
  return Number.isInteger(id) && id > 0 ? { linkId: id, plan } : null;
}
