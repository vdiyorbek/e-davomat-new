import { minutesAfterStart, shortTime } from './lateness';

describe('lateness', () => {
  it('kelish vaqtini Toshkent vaqti bo‘yicha dars boshlanishiga solishtiradi', () => {
    // 03:12 UTC = 08:12 Toshkent
    expect(
      minutesAfterStart(new Date('2026-11-16T03:12:00Z'), '08:00:00'),
    ).toBe(12);
  });

  it('erta kelgan bo‘lsa 0 qaytaradi', () => {
    expect(minutesAfterStart(new Date('2026-11-16T02:40:00Z'), '08:00')).toBe(
      0,
    );
  });

  it('kelish yoki boshlanish vaqti noma’lum bo‘lsa null qaytaradi', () => {
    expect(minutesAfterStart(null, '08:00')).toBeNull();
    expect(minutesAfterStart(new Date(), null)).toBeNull();
  });

  it('vaqtni HH:MM ga qisqartiradi', () => {
    expect(shortTime('08:30:00')).toBe('08:30');
    expect(shortTime(null)).toBeNull();
  });
});
