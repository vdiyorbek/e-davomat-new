import { createHmac } from 'node:crypto';

import { verifyInitData } from '../parent-notify/telegram-init-data.guard';
import { hashLinkCode } from './telegram-link.util';

const TOKEN = '123456:TESTTOKENTESTTOKENTESTTOKENTEST';

function sign(userId: number, authDate: number, token = TOKEN): string {
  const data: Record<string, string> = {
    auth_date: String(authDate),
    query_id: 'AAH',
    user: JSON.stringify({ id: userId, first_name: 'T' }),
  };
  const check = Object.keys(data)
    .sort()
    .map((key) => `${key}=${data[key]}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}

describe('Telegram orqali kirish', () => {
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);

  it('to‘g‘ri imzoni qabul qiladi', () => {
    expect(verifyInitData(sign(777, nowSec), TOKEN, now, 3600)).toBe(777);
  });

  it('boshqa token bilan imzolangan ma’lumotni rad etadi', () => {
    expect(
      verifyInitData(
        sign(777, nowSec, '1:OTHER_TOKEN_OTHER_TOKEN_OTHER'),
        TOKEN,
        now,
        3600,
      ),
    ).toBeNull();
  });

  it('1 soatdan eski ma’lumotni rad etadi, ota-onalar uchun 24 soat amal qiladi', () => {
    const old = sign(777, nowSec - 7200);
    expect(verifyInitData(old, TOKEN, now, 3600)).toBeNull();
    expect(verifyInitData(old, TOKEN, now)).toBe(777);
  });

  it('o‘zgartirilgan ma’lumotni rad etadi', () => {
    const tampered = sign(777, nowSec).replace(
      '%22id%22%3A777',
      '%22id%22%3A1',
    );
    expect(verifyInitData(tampered, TOKEN, now, 3600)).toBeNull();
  });

  it('kod xeshi katta-kichik harfga bog‘liq emas', () => {
    expect(hashLinkCode('abcd2345')).toBe(hashLinkCode('ABCD2345'));
  });
});
