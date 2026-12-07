import { REDACTED, sanitizeDetails } from './audit.sanitize';

describe('audit sanitize', () => {
  it('parol, token va maxfiy maydonlarni yashiradi (ichma-ich ham)', () => {
    const result = sanitizeDetails({
      login: 'ali',
      password: 'Sir123456789!',
      currentPassword: 'x',
      providerToken: '123:LIVE:abc',
      nested: { apiKey: 'k', secret: 's', ok: 1 },
    });
    expect(result).toMatchObject({
      login: 'ali',
      password: REDACTED,
      currentPassword: REDACTED,
      providerToken: REDACTED,
      nested: { apiKey: REDACTED, secret: REDACTED, ok: 1 },
    });
    expect(JSON.stringify(result)).not.toContain('Sir123456789');
  });

  it('uzun matn va katta massivni qisqartiradi, juda katta obyektni belgilaydi', () => {
    const long = sanitizeDetails({ text: 'a'.repeat(1000) }) as {
      text: string;
    };
    expect(long.text.length).toBeLessThan(400);
    const arr = sanitizeDetails({
      ids: Array.from({ length: 100 }, (_, i) => i),
    }) as { ids: unknown[] };
    expect(arr.ids.length).toBe(21);
    const huge = sanitizeDetails(
      Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [`k${i}`, 'x'.repeat(100)]),
      ),
    );
    expect(huge).toMatchObject({ qisqartirilgan: true });
  });

  it('PINFL va telefon faqat oxirgi 4 raqam bilan yoziladi', () => {
    const result = sanitizeDetails({
      pnfl: '12345678901234',
      guardians: [{ phone: '+998901234567', name: 'Ali' }],
    }) as {
      pnfl: string;
      guardians: { phone: string; name: string }[];
    };
    expect(result.pnfl).toBe('**********1234');
    expect(result.guardians[0].phone.endsWith('4567')).toBe(true);
    expect(result.guardians[0].phone).not.toContain('90123');
    expect(result.guardians[0].name).toBe('Ali');
  });

  it('bo‘sh qiymatlarda null qaytaradi', () => {
    expect(sanitizeDetails(null)).toBeNull();
    expect(sanitizeDetails(undefined)).toBeNull();
  });
});
