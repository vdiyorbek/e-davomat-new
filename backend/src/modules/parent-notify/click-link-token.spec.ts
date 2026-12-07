import { clickGoUrl, readClickGoToken } from './click-link-token';

describe('click-link-token', () => {
  const env = { ...process.env };
  beforeAll(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'x'.repeat(24);
    process.env.PUBLIC_BASE_URL = 'https://davomat.example.uz';
  });
  afterAll(() => {
    process.env = env;
  });

  const tokenOf = (url: string | null) =>
    new URL(url ?? 'https://x/?t=').searchParams.get('t') ?? '';

  it('imzolangan havola yaratadi va o‘qiydi', () => {
    const url = clickGoUrl(7, 'YEAR');
    expect(url).toMatch(
      /^https:\/\/davomat\.example\.uz\/api\/billing\/click\/go\?t=/,
    );
    expect(readClickGoToken(tokenOf(url))).toEqual({ linkId: 7, plan: 'YEAR' });
  });

  it('o‘zgartirilgan yoki begona tokenni rad etadi', () => {
    const token = tokenOf(clickGoUrl(7, 'MONTH'));
    const [body, mac] = token.split('.');
    const forged = Buffer.from(`8.MONTH.${Date.now() + 1000}`).toString(
      'base64url',
    );
    expect(readClickGoToken(`${forged}.${mac}`)).toBeNull();
    expect(readClickGoToken(`${body}.${'a'.repeat(32)}`)).toBeNull();
    expect(readClickGoToken('xyz')).toBeNull();
  });

  it('https manzil bo‘lmasa havola yaratilmaydi', () => {
    process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
    expect(clickGoUrl(7, 'MONTH')).toBeNull();
    process.env.PUBLIC_BASE_URL = 'https://davomat.example.uz';
  });
});
