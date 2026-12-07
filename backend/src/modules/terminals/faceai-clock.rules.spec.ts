import {
  classifyDrift,
  describeDrift,
  eventsWouldBeRejected,
  measureClock,
  offsetLikeMinutes,
  parseCameraEpoch,
} from './faceai-clock.rules';

const HOUR = 3_600_000;

describe('parseCameraEpoch', () => {
  it('hujjat misoli: 10 xonali qiymat — soniya', () => {
    expect(parseCameraEpoch('1569219225')).toEqual({
      ms: 1_569_219_225_000,
      unit: 'seconds',
    });
  });

  it('13 xonali qiymat — millisekund', () => {
    expect(parseCameraEpoch('1535781854000')).toEqual({
      ms: 1_535_781_854_000,
      unit: 'milliseconds',
    });
  });

  it('son va kasr qismli ko‘rinishni ham tushunadi', () => {
    expect(parseCameraEpoch(1_569_219_225)).toEqual({
      ms: 1_569_219_225_000,
      unit: 'seconds',
    });
    expect(parseCameraEpoch(' 1569219225.75 ')).toEqual({
      ms: 1_569_219_225_000,
      unit: 'seconds',
    });
  });

  it('soat tiklangan kamera (0) ham katta farq sifatida o‘qiladi', () => {
    expect(parseCameraEpoch('0')).toEqual({ ms: 0, unit: 'seconds' });
  });

  it('raqam bo‘lmagan qiymatlarni rad etadi', () => {
    for (const value of [
      '',
      'abc',
      '-5',
      '2026-12-06 10:00:00',
      '15692192250000000',
      null,
      undefined,
      {},
      Number.NaN,
    ]) {
      expect(parseCameraEpoch(value)).toBeNull();
    }
  });
});

describe('measureClock', () => {
  const now = 1_780_000_000_000;

  it('millisekund aniqligida: soat mos bo‘lsa farq 0', () => {
    const result = measureClock(
      { ms: now + 50, unit: 'milliseconds' },
      now,
      now + 100,
    );
    expect(result).toMatchObject({
      cameraMs: now + 50,
      serverMs: now + 50,
      roundTripMs: 100,
      driftMs: 0,
    });
  });

  it('soniya aniqligidagi qiymat kesilgan: farq ±0,6 s dan oshmaydi', () => {
    for (let i = 0; i < 200; i++) {
      const started = now + i * 137;
      const finished = started + 80;
      const real = started + 40;
      const parsed = {
        ms: Math.floor(real / 1000) * 1000,
        unit: 'seconds' as const,
      };
      const { driftMs } = measureClock(parsed, started, finished);
      expect(Math.abs(driftMs)).toBeLessThanOrEqual(500);
    }
  });

  it('kamera oldinda bo‘lsa musbat, orqada bo‘lsa manfiy', () => {
    expect(
      measureClock({ ms: now + 60_000, unit: 'milliseconds' }, now, now)
        .driftMs,
    ).toBe(60_000);
    expect(
      measureClock({ ms: now - 60_000, unit: 'milliseconds' }, now, now)
        .driftMs,
    ).toBe(-60_000);
  });

  it('soat o‘zgarib ketgan bo‘lsa ham aylanma vaqt manfiy bo‘lmaydi', () => {
    expect(
      measureClock({ ms: now, unit: 'milliseconds' }, now + 10, now)
        .roundTripMs,
    ).toBe(0);
  });
});

describe('classifyDrift', () => {
  it('Hikvision bilan bir xil chegaralar', () => {
    expect(classifyDrift(0)).toBe('SYNCED');
    expect(classifyDrift(5_000)).toBe('SYNCED');
    expect(classifyDrift(-5_000)).toBe('SYNCED');
    expect(classifyDrift(5_001)).toBe('WARNING');
    expect(classifyDrift(-30_000)).toBe('WARNING');
    expect(classifyDrift(30_001)).toBe('CRITICAL');
    expect(classifyDrift(-HOUR)).toBe('CRITICAL');
  });
});

describe('offsetLikeMinutes', () => {
  it('butun va yarim soatga teng farqni topadi (ishorasi bilan)', () => {
    expect(offsetLikeMinutes(5 * HOUR)).toBe(300);
    expect(offsetLikeMinutes(-5 * HOUR)).toBe(-300);
    expect(offsetLikeMinutes(3.5 * HOUR)).toBe(210);
    expect(offsetLikeMinutes(HOUR / 2)).toBe(30);
  });

  it('soniyalar va aylanma vaqtdagi kichik og‘ishga chidamli', () => {
    expect(offsetLikeMinutes(5 * HOUR + 20_000)).toBe(300);
    expect(offsetLikeMinutes(5 * HOUR - 45_000)).toBe(300);
  });

  it('oddiy og‘ishlarni vaqt zonasi deb hisoblamaydi', () => {
    expect(offsetLikeMinutes(0)).toBeNull();
    expect(offsetLikeMinutes(12 * 60_000)).toBeNull();
    expect(offsetLikeMinutes(20 * 60_000)).toBeNull();
    expect(offsetLikeMinutes(5 * HOUR + 2 * 60_000)).toBeNull();
    expect(offsetLikeMinutes(45_000)).toBeNull();
  });

  it('14 soatdan katta farq vaqt zonasi emas', () => {
    expect(offsetLikeMinutes(14 * HOUR)).toBe(840);
    expect(offsetLikeMinutes(15 * HOUR)).toBeNull();
    expect(offsetLikeMinutes(48 * HOUR)).toBeNull();
  });
});

describe('eventsWouldBeRejected', () => {
  it('kamera 5 daqiqadan ko‘p oldinda bo‘lsa — rad etiladi', () => {
    expect(eventsWouldBeRejected(300_000)).toBe(false);
    expect(eventsWouldBeRejected(300_001)).toBe(true);
    expect(eventsWouldBeRejected(-HOUR)).toBe(false);
  });
});

describe('describeDrift', () => {
  it('soniya, daqiqa, soat va kun', () => {
    expect(describeDrift(12)).toBe('12 s oldinda');
    expect(describeDrift(-45)).toBe('45 s orqada');
    expect(describeDrift(-90)).toBe('2 daqiqa orqada');
    expect(describeDrift(18_000)).toBe('5 soat oldinda');
    expect(describeDrift(18_900)).toBe('5 soat 15 daqiqa oldinda');
    expect(describeDrift(-172_800)).toBe('2 kun orqada');
  });
});
