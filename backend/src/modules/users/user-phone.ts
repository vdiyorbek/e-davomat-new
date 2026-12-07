/** Foydalanuvchi telefon raqami: saqlanadigan ko‘rinish va qidiruv kaliti (oxirgi 9 raqam). */
export interface UserPhone {
  phoneNumber: string;
  phoneKey: string;
}

/** Bo‘sh yoki yaroqsiz bo‘lsa null. 9 raqam bo‘lsa +998 qo‘shiladi. */
export function normalizeUserPhone(raw: unknown): UserPhone | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return null;
  return {
    phoneNumber: digits.length === 9 ? `+998${digits}` : `+${digits}`,
    phoneKey: digits.slice(-9),
  };
}

/** Kiritilgan matn bo‘sh emas, lekin raqamga o‘xshamasa true (xato xabari uchun). */
export function isInvalidPhoneInput(raw: unknown): boolean {
  return (
    typeof raw === 'string' && raw.trim() !== '' && !normalizeUserPhone(raw)
  );
}
