import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';

import {
  FACEAI_PUSH_URL,
  FACEAI_RECOMMENDED,
  FaceAiSettingsService,
} from './faceai-settings.service';
import type { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiService } from './faceai.service';
import { startFakeCamera } from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
} from './testing/faceai-fake-camera.testkit';
import type { Terminal } from './terminal.entity';

interface QueryChain {
  addSelect: jest.Mock<QueryChain, []>;
  where: jest.Mock<QueryChain, []>;
  getOne: jest.Mock<Promise<{ id: number; pushTokenHash: string | null }>, []>;
}

const TOKEN = 'a1'.repeat(32);
const PUSH_URL = `http://10.10.11.14:3001/api/faceai-push/${TOKEN}`;
const hash = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');

describe('FaceAiSettingsService', () => {
  const cameras: FakeCamera[] = [];

  const camera = async (options: FakeCameraOptions = {}) => {
    const created = await startFakeCamera([], options);
    cameras.push(created);
    return created;
  };

  const build = (
    fake: FakeCamera,
    pushTokenHash: string | null = hash(TOKEN),
  ) => {
    const chain: QueryChain = {
      addSelect: jest.fn<QueryChain, []>(() => chain),
      where: jest.fn<QueryChain, []>(() => chain),
      getOne: jest.fn<
        Promise<{ id: number; pushTokenHash: string | null }>,
        []
      >(() => Promise.resolve({ id: 7, pushTokenHash })),
    };
    const repository = {
      createQueryBuilder: jest.fn<QueryChain, []>(() => chain),
    };
    const faceAiSync = {
      faceAiTerminal: jest.fn((): Promise<Terminal> =>
        Promise.resolve(fake.terminal),
      ),
    };
    const service = new FaceAiSettingsService(
      repository as never,
      new FaceAiService(),
      faceAiSync as unknown as FaceAiSyncService,
    );
    return { service, chain, repository, faceAiSync };
  };
  const calls = (fake: FakeCamera, path: string) =>
    fake.calls.filter((call) => call.path === path);

  afterEach(async () => {
    await Promise.all(cameras.splice(0).map((fake) => fake.close()));
  });

  describe('read', () => {
    it('tanasiz POST bilan o‘qiydi, 4 ta rolni va tavsiyalarni qaytaradi', async () => {
      const fake = await camera();
      const { service, faceAiSync } = build(fake);

      const view = await service.read(7);

      expect(faceAiSync.faceAiTerminal).toHaveBeenCalledWith(7);
      expect(calls(fake, '/linmu/setup')).toHaveLength(1);
      expect(calls(fake, '/linmu/setup')[0].raw).toBe('');
      expect(view.recommended).toEqual(FACEAI_RECOMMENDED);
      expect(view.setup).toMatchObject({
        livedetect: 2,
        showface: 2,
        checktemp: 0,
        checkmask: 2,
        checkhat: 2,
        frthreshold: 50,
        faceMaxTemp: 0,
      });
      expect(view.setup.alarmOut).toEqual([
        { sensorOut: 0, voiceOut: 1, voiceIndex: 1 },
        { sensorOut: 0, voiceOut: 1, voiceIndex: 0 },
        { sensorOut: 0, voiceOut: 1, voiceIndex: 1 },
        { sensorOut: 1, voiceOut: 1, voiceIndex: 0 },
      ]);
    });

    it('kamera rad etsa, uning xabari bilan 502 beradi', async () => {
      const fake = await camera({ rejectPaths: ['/linmu/setup'] });
      const error: unknown = await build(fake)
        .service.read(7)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toContain('rejected /linmu/setup');
    });

    it('kamera o‘chiq bo‘lsa, «Internal server error» emas, ulanish xabari bilan 502 beradi', async () => {
      const fake = await camera();
      await fake.close();
      const error: unknown = await build(fake)
        .service.read(7)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toContain('ulanib bo‘lmadi');
    });
  });

  describe('apply', () => {
    it('tavsiya etilgan push rasmi va qayta tanish oralig‘ini yozadi', async () => {
      const fake = await camera();
      const { service } = build(fake);

      const result = await service.apply(7, {
        uploadType: FACEAI_RECOMMENDED.uploadType,
        recognitionIntervalSeconds:
          FACEAI_RECOMMENDED.recognitionIntervalSeconds,
      });

      expect(result.steps).toEqual([
        { key: 'uploadType', ok: true, message: 'Qo‘llandi' },
        { key: 'interval', ok: true, message: 'Qo‘llandi' },
      ]);
      expect(fake.config.uploadType).toBe(0);
      expect(fake.config.interval).toBe(10);
      expect(calls(fake, '/linmu/server/uploadType')[0].raw).toBe('type=0');
      expect(calls(fake, '/face/recg/interval')[0].raw).toBe('interval=10');
      // Ovoz so‘ralmagan: /linmu/setup ga umuman murojaat qilinmaydi.
      expect(calls(fake, '/linmu/setup')).toHaveLength(0);
      expect(result.setup).toBeNull();
    });

    it('ovozni o‘chiradi: faqat voice_out o‘zgaradi, rele va boshqa sozlamalarga tegilmaydi', async () => {
      const fake = await camera();
      const { service } = build(fake);

      const result = await service.apply(7, { voice: 'off' });

      expect(result.steps).toEqual([
        {
          key: 'voice',
          ok: true,
          message: 'Qo‘llandi va qayta o‘qib tasdiqlandi',
        },
      ]);
      const writes = calls(fake, '/linmu/setup').filter((c) => c.raw !== '');
      expect(writes).toHaveLength(1);
      const sent = JSON.parse(writes[0].raw) as Record<string, unknown>;
      // Hujjat misoli: xom JSON, 4 ta alarm_out elementi; javob maydonlari qaytarilmaydi.
      expect(sent.alarm_out).toEqual([
        { sensor_out: 0, voice_out: 0, voice_index: 1 },
        { sensor_out: 0, voice_out: 0, voice_index: 0 },
        { sensor_out: 0, voice_out: 0, voice_index: 1 },
        { sensor_out: 1, voice_out: 0, voice_index: 0 },
      ]);
      expect(sent).toMatchObject({
        livedetect: 2,
        showface: 2,
        checktemp: 0,
        checkmask: 2,
        checkhat: 2,
        frthreshold: 50,
        faceMaxTemp: 0,
      });
      expect(Object.keys(sent).sort()).toEqual(
        [
          'alarm_out',
          'checkhat',
          'checkmask',
          'checktemp',
          'faceMaxTemp',
          'frthreshold',
          'livedetect',
          'showface',
        ].sort(),
      );
      expect(fake.config.setup.alarm_out[3].sensor_out).toBe(1);
      expect(
        fake.config.setup.alarm_out.slice(0, 4).map((a) => a.voice_out),
      ).toEqual([0, 0, 0, 0]);
      expect(fake.config.setup.alarm_out).toHaveLength(16);
      expect(result.setup?.alarmOut.every((role) => role.voiceOut === 0)).toBe(
        true,
      );
    });

    it('ovozni qayta yoqadi', async () => {
      const fake = await camera();
      const { service } = build(fake);
      await service.apply(7, { voice: 'off' });
      const result = await service.apply(7, { voice: 'on' });
      expect(result.steps[0].ok).toBe(true);
      expect(
        fake.config.setup.alarm_out.slice(0, 4).map((a) => a.voice_out),
      ).toEqual([1, 1, 1, 1]);
    });

    it('kamera «ok» desa-yu ovozni o‘zgartirmasa — qayta o‘qib aniqlaydi', async () => {
      const fake = await camera({ ignoreSetupWrite: true });
      const result = await build(fake).service.apply(7, { voice: 'off' });
      expect(result.steps[0]).toMatchObject({ key: 'voice', ok: false });
      expect(result.steps[0].message).toContain('o‘zgarmagan');
    });

    it('kalitli push manzili va heartbeat: kamera aynan shu manzilni oladi', async () => {
      const fake = await camera();
      const { service } = build(fake);

      const result = await service.apply(7, {
        pushTokenUrl: PUSH_URL,
        heartbeatSeconds: FACEAI_RECOMMENDED.heartbeatSeconds,
      });

      expect(result.steps.map((step) => [step.key, step.ok])).toEqual([
        ['pushUrl', true],
        ['heartbeat', true],
      ]);
      expect(fake.config.serverUrl).toBe(PUSH_URL);
      expect(fake.config.heartbeat).toEqual({ url: PUSH_URL, second: 30 });
    });

    it('heartbeat faqat so‘ralsa yoziladi', async () => {
      const fake = await camera();
      const result = await build(fake).service.apply(7, {
        pushTokenUrl: PUSH_URL,
      });
      expect(result.steps.map((step) => step.key)).toEqual(['pushUrl']);
      expect(fake.config.heartbeat).toBeNull();
    });

    it('kalit shu terminalniki bo‘lmasa (eski/boshqa), kameraga hech narsa yozilmaydi', async () => {
      const fake = await camera();
      const { service } = build(fake, hash('b2'.repeat(32)));
      const attempt = service.apply(7, {
        uploadType: 0,
        pushTokenUrl: PUSH_URL,
      });
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await attempt.catch((error: ConflictException) => {
        expect(error.getResponse()).toMatchObject({
          code: 'PUSH_TOKEN_MISMATCH',
        });
      });
      expect(fake.calls).toHaveLength(0);
    });

    it('kalit bekor qilingan (hash yo‘q) bo‘lsa ham rad etiladi', async () => {
      const fake = await camera();
      await expect(
        build(fake, null).service.apply(7, { pushTokenUrl: PUSH_URL }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(fake.calls).toHaveLength(0);
    });

    it('bo‘sh so‘rov va manzilsiz heartbeat rad etiladi', async () => {
      const fake = await camera();
      const { service } = build(fake);
      await expect(service.apply(7, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.apply(7, { heartbeatSeconds: 30 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fake.calls).toHaveLength(0);
    });

    it('bitta sozlama xato bersa, qolganlari baribir bajariladi', async () => {
      const fake = await camera({ rejectPaths: ['/face/recg/interval'] });
      const result = await build(fake).service.apply(7, {
        uploadType: 0,
        recognitionIntervalSeconds: 10,
        voice: 'off',
      });
      expect(result.steps.map((step) => [step.key, step.ok])).toEqual([
        ['uploadType', true],
        ['interval', false],
        ['voice', true],
      ]);
      expect(result.steps[1].message).toBe('rejected /face/recg/interval');
      expect(fake.config.uploadType).toBe(0);
      expect(fake.config.interval).toBeNull();
    });

    it('kameraga ulanib bo‘lmasa, qolgan sozlamalar urinilmaydi', async () => {
      const fake = await camera();
      await fake.close();
      const result = await build(fake).service.apply(7, {
        uploadType: 0,
        recognitionIntervalSeconds: 10,
        voice: 'off',
        pushTokenUrl: PUSH_URL,
        heartbeatSeconds: 30,
      });
      expect(result.steps).toHaveLength(5);
      expect(result.steps.every((step) => !step.ok)).toBe(true);
      expect(new Set(result.steps.map((step) => step.message)).size).toBe(1);
      expect(result.steps[0].message).toContain('ulanib bo‘lmadi');
    });
  });

  it('FACEAI_PUSH_URL: kalit yaratganda qaytadigan manzil shakli', () => {
    expect(FACEAI_PUSH_URL.test(PUSH_URL)).toBe(true);
    expect(
      FACEAI_PUSH_URL.test(`https://push.example.uz/api/faceai-push/${TOKEN}`),
    ).toBe(true);
    expect(
      FACEAI_PUSH_URL.test(`http://[fd00::1]:3001/api/faceai-push/${TOKEN}`),
    ).toBe(true);
    for (const bad of [
      `http://10.0.0.1:3001/api/hikvision-push/${TOKEN}`,
      `http://10.0.0.1:3001/api/faceai-push/${TOKEN.slice(1)}`,
      `ftp://10.0.0.1/api/faceai-push/${TOKEN}`,
      `http://10.0.0.1:3001/api/faceai-push/${TOKEN}/extra`,
      `http://evil.example/?x=1#/api/faceai-push/${TOKEN}`,
      `http://user:pass@10.0.0.1/api/faceai-push/${TOKEN}`,
    ]) {
      expect(FACEAI_PUSH_URL.test(bad)).toBe(false);
    }
  });
});
