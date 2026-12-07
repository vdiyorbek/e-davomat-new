import { BadGatewayException, ConflictException } from '@nestjs/common';

import {
  FaceAiClockService,
  LargeClockDriftException,
} from './faceai-clock.service';
import type { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiService, type FaceAiClock } from './faceai.service';
import { startFakeCamera } from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
} from './testing/faceai-fake-camera.testkit';
import type { Terminal } from './terminal.entity';

const HOUR = 3_600_000;

/** Yozgandan keyingi o‘qishlar xato beradigan kamera. */
class BrokenReadBack extends FaceAiService {
  private reads = 0;
  override getClock(
    ...args: Parameters<FaceAiService['getClock']>
  ): Promise<FaceAiClock> {
    this.reads++;
    return this.reads === 1
      ? super.getClock(...args)
      : Promise.reject(new Error('Kamera javob bermadi (timeout)'));
  }
}

describe('FaceAiClockService', () => {
  const cameras: FakeCamera[] = [];
  let faceAiTerminal: jest.Mock<Promise<Terminal>, [number]>;

  const camera = async (options: FakeCameraOptions = {}) => {
    const created = await startFakeCamera([], options);
    cameras.push(created);
    return created;
  };
  const build = (faceAi = new FaceAiService()) => {
    faceAiTerminal = jest.fn<Promise<Terminal>, [number]>();
    return new FaceAiClockService(faceAi, {
      faceAiTerminal,
    } as unknown as FaceAiSyncService);
  };
  const configCalls = (fake: FakeCamera) =>
    fake.calls.filter((call) => call.path === '/device/time/config');

  afterEach(async () => {
    await Promise.all(cameras.splice(0).map((fake) => fake.close()));
  });

  describe('read', () => {
    it('soniya aniqligidagi javobdan farqni hisoblaydi', async () => {
      const fake = await camera({ clockOffsetMs: 90_000 });
      const reading = await build().readTerminal(fake.terminal);
      expect(reading.unit).toBe('seconds');
      expect(reading.raw).toMatch(/^\d{10}$/);
      expect(Math.abs(reading.driftSeconds - 90)).toBeLessThanOrEqual(2);
      expect(reading.status).toBe('CRITICAL');
      expect(reading.offsetLikeMinutes).toBeNull();
      expect(reading.eventsRejected).toBe(false);
      expect(reading.terminalName).toBe('Test kamera');
      expect(new Date(reading.cameraTime).getTime()).toBeGreaterThan(
        new Date(reading.serverTime).getTime(),
      );
    });

    it('millisekund aniqligidagi javobni ham tushunadi', async () => {
      const fake = await camera({
        clockOffsetMs: -20_000,
        clockUnit: 'milliseconds',
      });
      const reading = await build().readTerminal(fake.terminal);
      expect(reading.unit).toBe('milliseconds');
      expect(reading.raw).toMatch(/^\d{13}$/);
      expect(reading.driftSeconds).toBe(-20);
      expect(reading.status).toBe('WARNING');
    });

    it('5 soat oldinda: vaqt zonasi alomati va voqealar rad etilishi ko‘rsatiladi', async () => {
      const fake = await camera({ clockOffsetMs: 5 * HOUR });
      const reading = await build().readTerminal(fake.terminal);
      expect(reading.offsetLikeMinutes).toBe(300);
      expect(reading.eventsRejected).toBe(true);
    });

    it('read: terminalni topib, kameradan o‘qiydi', async () => {
      const fake = await camera();
      const service = build();
      faceAiTerminal.mockResolvedValue(fake.terminal);
      const reading = await service.read(7);
      expect(faceAiTerminal).toHaveBeenCalledWith(7);
      expect(reading.status).toBe('SYNCED');
      expect(configCalls(fake)).toHaveLength(0);
    });

    it('kamera javob bermasa yoki rad etsa, xato tashlaydi', async () => {
      const fake = await camera({ rejectClockGet: true });
      await expect(build().readTerminal(fake.terminal)).rejects.toThrow(
        'no time',
      );
    });

    it('read: kamera o‘chiq bo‘lsa, xabari bilan 502 beradi (500 emas)', async () => {
      const fake = await camera();
      const service = build();
      faceAiTerminal.mockResolvedValue(fake.terminal);
      await fake.close();
      const error: unknown = await service
        .read(7)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toContain('ulanib bo‘lmadi');
    });
  });

  describe('syncTerminal', () => {
    it('kichik farqda vaqtni yozadi (13 xonali ms) va qayta o‘qib tasdiqlaydi', async () => {
      const fake = await camera({ clockOffsetMs: 45_000 });
      const before = Date.now();
      const result = await build().syncTerminal(fake.terminal);
      const after = Date.now();

      expect(result.outcome).toBe('synced');
      expect(result.before.driftSeconds).toBeGreaterThanOrEqual(43);
      expect(Math.abs(result.after?.driftSeconds ?? 99)).toBeLessThanOrEqual(2);
      expect(result.message).toContain('moslashtirildi');
      expect(result.message).not.toContain('ekranidagi');

      const calls = configCalls(fake);
      expect(calls).toHaveLength(1);
      expect(calls[0].raw).toMatch(/^dateTime=\d{13}$/);
      const sent = Number(calls[0].form.dateTime);
      expect(sent).toBeGreaterThanOrEqual(before);
      expect(sent).toBeLessThanOrEqual(after);
      expect(Math.abs(fake.clock.offsetMs)).toBeLessThan(2_000);
    });

    it('soat aniq bo‘lsa, hech narsa yozmaydi', async () => {
      const fake = await camera({ clockOffsetMs: 500 });
      const result = await build().syncTerminal(fake.terminal);
      expect(result.outcome).toBe('in_sync');
      expect(result.after).toBe(result.before);
      expect(configCalls(fake)).toHaveLength(0);
      expect(fake.clock.offsetMs).toBe(500);
    });

    it('10 daqiqadan katta farqda LARGE_DRIFT (409) bilan to‘xtaydi va yozmaydi', async () => {
      const fake = await camera({ clockOffsetMs: 5 * HOUR });
      const attempt = build().syncTerminal(fake.terminal);
      await expect(attempt).rejects.toBeInstanceOf(LargeClockDriftException);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await attempt.catch((error: LargeClockDriftException) => {
        expect(error.getStatus()).toBe(409);
        expect(error.getResponse()).toMatchObject({
          code: 'LARGE_DRIFT',
          offsetLikeMinutes: 300,
        });
        expect(Math.abs(error.driftSeconds - 18_000)).toBeLessThanOrEqual(2);
      });
      expect(configCalls(fake)).toHaveLength(0);
      expect(fake.clock.offsetMs).toBe(5 * HOUR);
    });

    it('katta farq tasdiqlansa yozadi va ekranni tekshirishni eslatadi', async () => {
      const fake = await camera({ clockOffsetMs: -3 * HOUR });
      const result = await build().syncTerminal(fake.terminal, {
        acceptLargeDrift: true,
      });
      expect(result.outcome).toBe('synced');
      expect(result.before.offsetLikeMinutes).toBe(-180);
      expect(result.message).toContain('Kamera ekranidagi soatni tekshiring');
      expect(Math.abs(fake.clock.offsetMs)).toBeLessThan(2_000);
    });

    it('kamera «ok» desa-yu soatni o‘zgartirmasa — tasdiqlanmagan', async () => {
      const fake = await camera({
        clockOffsetMs: 45_000,
        ignoreClockSet: true,
      });
      const result = await build().syncTerminal(fake.terminal);
      expect(result.outcome).toBe('unverified');
      expect(result.after?.driftSeconds).toBeGreaterThanOrEqual(43);
      expect(result.message).toContain('mos kelmadi');
      // Qayta o‘qish bir marta takrorlanadi (kamera soatni kechikib qo‘llashi mumkin).
      expect(
        fake.calls.filter((c) => c.path === '/device/time/get'),
      ).toHaveLength(3);
    });

    it('get/set formatlari mos kelmaydigan proshivka: yozgandan keyin ham farq turadi', async () => {
      const fake = await camera({ clockGetBiasMs: 5 * HOUR });
      const result = await build().syncTerminal(fake.terminal, {
        acceptLargeDrift: true,
      });
      expect(result.outcome).toBe('unverified');
      expect(result.after?.offsetLikeMinutes).toBe(300);
    });

    it('kamera yozishni rad etsa, uning xabari bilan xato beradi', async () => {
      const fake = await camera({
        clockOffsetMs: 45_000,
        rejectClockSet: true,
      });
      await expect(build().syncTerminal(fake.terminal)).rejects.toThrow(
        'time set failed',
      );
    });

    it('yozgandan keyin qayta o‘qib bo‘lmasa — tasdiqlanmagan, sababi bilan', async () => {
      const fake = await camera({ clockOffsetMs: 45_000 });
      const result = await build(new BrokenReadBack()).syncTerminal(
        fake.terminal,
      );
      expect(result.outcome).toBe('unverified');
      expect(result.after).toBeNull();
      expect(result.message).toContain('qayta o‘qib bo‘lmadi');
      expect(result.message).toContain('timeout');
      expect(configCalls(fake)).toHaveLength(1);
    });

    it('sync: kamera o‘chiq bo‘lsa 502, katta farqda esa avvalgidek 409 LARGE_DRIFT', async () => {
      const dead = await camera();
      const deadService = build();
      faceAiTerminal.mockResolvedValue(dead.terminal);
      await dead.close();
      await expect(deadService.sync(7)).rejects.toBeInstanceOf(
        BadGatewayException,
      );

      const far = await camera({ clockOffsetMs: HOUR });
      const farService = build();
      faceAiTerminal.mockResolvedValue(far.terminal);
      await expect(farService.sync(7)).rejects.toBeInstanceOf(
        LargeClockDriftException,
      );
      expect(configCalls(far)).toHaveLength(0);
    });

    it('sync: terminal identifikatori bo‘yicha ishlaydi', async () => {
      const fake = await camera({ clockOffsetMs: 30_000 });
      const service = build();
      faceAiTerminal.mockResolvedValue(fake.terminal);
      const result = await service.sync(7);
      expect(result.outcome).toBe('synced');
      expect(faceAiTerminal).toHaveBeenCalledWith(7);
    });
  });

  describe('syncMany', () => {
    it('katta farqlilarni yozmaydi; tasdiqlanmagan yozuvdan keyin qolganlariga yozishni to‘xtatadi', async () => {
      const ok = await camera({ clockOffsetMs: 30_000 });
      const inSync = await camera();
      const large = await camera({ clockOffsetMs: 2 * HOUR });
      const unreachable = await camera();
      await unreachable.close();
      const broken = await camera({
        clockOffsetMs: 40_000,
        ignoreClockSet: true,
      });
      const later = await camera({ clockOffsetMs: 50_000 });

      const target = (fake: FakeCamera, id: number, name: string) => ({
        ...fake.terminal,
        id,
        name,
      });
      const items = await build().syncMany([
        target(ok, 1, 'A'),
        target(inSync, 2, 'B'),
        target(large, 3, 'C'),
        target(unreachable, 4, 'D'),
        target(broken, 5, 'E'),
        target(later, 6, 'F'),
      ]);

      expect(items.map((item) => [item.id, item.ok])).toEqual([
        [1, true],
        [2, true],
        [3, false],
        [4, false],
        [5, false],
        [6, false],
      ]);
      expect(items[0].message).toContain('moslashtirildi');
      expect(items[0].beforeSeconds).toBeGreaterThanOrEqual(28);
      expect(items[1].message).toContain('Soat aniq');
      expect(items[2].message).toContain('Farq katta');
      expect(items[2].message).toContain('2 soat oldinda');
      expect(items[2].beforeSeconds).toBeGreaterThan(7_000);
      expect(items[3].message).toContain('ulanib bo‘lmadi');
      expect(items[3].beforeSeconds).toBeNull();
      expect(items[4].message).toContain('mos kelmadi');
      expect(items[5].message).toContain('O‘tkazib yuborildi');
      expect(items[5].beforeSeconds).toBeNull();

      expect(configCalls(ok)).toHaveLength(1);
      expect(configCalls(inSync)).toHaveLength(0);
      expect(configCalls(large)).toHaveLength(0);
      expect(configCalls(broken)).toHaveLength(1);
      // To‘xtatilgandan keyin kameraga umuman murojaat qilinmaydi.
      expect(later.calls).toHaveLength(0);
      expect(later.clock.offsetMs).toBe(50_000);
    });

    it('bo‘sh ro‘yxat', async () => {
      await expect(build().syncMany([])).resolves.toEqual([]);
    });
  });
});
