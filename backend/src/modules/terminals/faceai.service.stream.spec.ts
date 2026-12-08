import { FaceAiStreamReplyError, FaceAiWrongPortError } from './faceai.http';
import { FaceAiService } from './faceai.service';
import {
  makeFakeJpeg,
  startFakeCamera,
} from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
} from './testing/faceai-fake-camera.testkit';

/**
 * Kameraning 80-portida API va video oqimi birga ishlaydi: yangi ulanishlar ularga tasodifan taqsimlanadi, oqimga
 * tushgan so‘rovni kamera bajarmaydi. Soxta kamera (`streamHits`) shu holatni qayta ishlab chiqaradi.
 *
 * Qayta urinishlar orasida kutmaydigan xizmat; veb port — soxta kameraning o‘zi (haqiqiy 80-port tekshirilmaydi).
 */
function serviceFor(camera: FakeCamera): FaceAiService {
  const webPort = camera.terminal.port;
  return new (class extends FaceAiService {
    protected override readonly streamRetryDelayMs = 1;
    protected override readonly webPort = webPort;
  })();
}

const PERSON = {
  faceId: '12345678901234',
  name: 'Aliyev Vali',
  // Soxta kamera faqat to‘liq JPEG rasmni qabul qiladi (boshi FF D8, oxiri FF D9, 4 baytdan uzun).
  photo: makeFakeJpeg(),
  sex: 1 as const,
};
const CAMERA_FACE_ID = 'P12345678901234';

describe('FaceAI: 80-portdagi video oqimi (ulanishlar tasodifan oqim serveriga tushadi)', () => {
  let camera: FakeCamera;

  afterEach(async () => {
    await camera?.close();
  });

  const start = async (options: FakeCameraOptions): Promise<FakeCamera> => {
    camera = await startFakeCamera([], options);
    return camera;
  };
  const callsTo = (path: string): number =>
    camera.calls.filter((call) => call.path === path).length;

  describe('shaxsni yuklash (yozish so‘rovlari)', () => {
    it('har ikkinchi ulanish oqimga tushsa ham shaxs bir marta o‘chiriladi va bir marta qo‘shiladi', async () => {
      await start({ streamHits: (connection) => connection % 2 === 1 });

      await serviceFor(camera).upsertPerson(camera.terminal, PERSON);

      expect(camera.persons.has(CAMERA_FACE_ID)).toBe(true);
      // Oqimga tushgan ulanishda kamera so‘rovni bajarmaydi, shuning uchun qayta yuborish takror yozmaydi.
      expect(callsTo('/person/delete')).toBe(1);
      expect(callsTo('/person/add2')).toBe(1);
      expect(camera.connections).toEqual({ total: 4, streamed: 2 });
    });

    it('JSON hali ko‘rilmagan portda 9 ta oqimdan keyin ham so‘rov bajariladi', async () => {
      await start({ streamHits: (connection) => connection <= 9 });

      await serviceFor(camera).upsertPerson(camera.terminal, PERSON);

      expect(camera.persons.has(CAMERA_FACE_ID)).toBe(true);
      expect(callsTo('/person/delete')).toBe(1);
      expect(callsTo('/person/add2')).toBe(1);
      expect(camera.connections.streamed).toBe(9);
    });

    it('JSON hech qachon kelmagan portda 10 ta oqimdan keyin «port noto‘g‘ri» (kameraga hech narsa yetmaydi)', async () => {
      await start({ streamHits: () => true });

      const failure: unknown = await serviceFor(camera)
        .upsertPerson(camera.terminal, PERSON)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(FaceAiWrongPortError);
      expect(camera.connections).toEqual({ total: 10, streamed: 10 });
      expect(camera.calls).toHaveLength(0);
    });

    it('port avval JSON bergan bo‘lsa: ketma-ket oqim — vaqtinchalik xato, «port noto‘g‘ri» emas', async () => {
      let streaming = false;
      await start({ streamHits: () => streaming });
      const service = serviceFor(camera);
      await service.getDeviceInfo(camera.terminal);

      streaming = true;
      const failure: unknown = await service
        .upsertPerson(camera.terminal, PERSON)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(FaceAiStreamReplyError);
      expect(failure).not.toBeInstanceOf(FaceAiWrongPortError);
      const error = failure as FaceAiStreamReplyError;
      expect(error.attempts).toBe(6);
      expect(error.message).toContain(`127.0.0.1:${camera.terminal.port}`);
      expect(error.message).toContain('Port to‘g‘ri');
      // 1 ta MAC so‘rovi + 6 ta urinish; shaxs kameraga yozilmadi.
      expect(camera.connections.total).toBe(7);
      expect(camera.persons.has(CAMERA_FACE_ID)).toBe(false);
    });

    it('«port noto‘g‘ri» hukmidan keyin JSON kelsa, hukm bekor bo‘ladi va xato endi vaqtinchalik', async () => {
      let streaming = true;
      await start({ streamHits: () => streaming });
      const service = serviceFor(camera);

      await expect(
        service.upsertPerson(camera.terminal, PERSON),
      ).rejects.toBeInstanceOf(FaceAiWrongPortError);

      streaming = false;
      await expect(service.upsertPerson(camera.terminal, PERSON)).resolves.toBe(
        undefined,
      );
      expect(camera.persons.has(CAMERA_FACE_ID)).toBe(true);

      streaming = true;
      await expect(
        service.upsertPerson(camera.terminal, PERSON),
      ).rejects.toBeInstanceOf(FaceAiStreamReplyError);
    });

    it('kamera so‘rovni rad etsa (oqim emas) qayta urinmaydi', async () => {
      await start({ rejectAdd: 9 });

      await expect(
        serviceFor(camera).upsertPerson(camera.terminal, PERSON),
      ).rejects.toThrow('result=9');

      // O‘chirish + qo‘shish: ikkitadan ortiq ulanish yo‘q.
      expect(camera.connections.total).toBe(2);
    });
  });

  describe('jonli efir kadri (snapshot.cgi)', () => {
    it('birinchi ulanishlar oqimga tushsa ham kadr olinadi', async () => {
      await start({ streamHits: (connection) => connection <= 6 });

      const image = await serviceFor(camera).snapshot(camera.terminal);

      expect(image.equals(makeFakeJpeg())).toBe(true);
      expect(camera.connections).toEqual({ total: 7, streamed: 6 });
    });

    it('7 ta ulanish ketma-ket oqimga tushsa — vaqtinchalik xato; keyingi kadr yana olinadi', async () => {
      let streaming = false;
      await start({ streamHits: () => streaming });
      const service = serviceFor(camera);
      await service.snapshot(camera.terminal);

      streaming = true;
      const failure: unknown = await service
        .snapshot(camera.terminal)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(FaceAiStreamReplyError);
      expect((failure as Error).message).toBe(
        'Kamera kadr o‘rniga video oqimi yubordi',
      );
      expect((failure as FaceAiStreamReplyError).attempts).toBe(7);
      expect(camera.connections.total).toBe(1 + 7);

      streaming = false;
      const image = await service.snapshot(camera.terminal);
      expect(image.equals(makeFakeJpeg())).toBe(true);
    });

    it('HTTP 404 (kamera kadr bermaydi) — qayta urinmaydi', async () => {
      await start({ snapshot: null });

      const failure: unknown = await serviceFor(camera)
        .snapshot(camera.terminal)
        .catch((error: unknown) => error);

      expect(failure).not.toBeInstanceOf(FaceAiStreamReplyError);
      expect((failure as Error).message).toContain('HTTP 404');
      expect(camera.connections.total).toBe(1);
    });

    it('bo‘laklab (chunked) kelgan kadr oqim bilan almashib kelsa ham to‘liq olinadi', async () => {
      await start({
        snapshotChunked: true,
        streamHits: (connection) => connection % 2 === 1,
      });

      const image = await serviceFor(camera).snapshot(camera.terminal);

      expect(image.equals(makeFakeJpeg())).toBe(true);
    });
  });

  describe('diagnostika', () => {
    it('har ikkinchi ulanish oqimga tushsa: qatorlar qayta urinib to‘ladi, «Barqarorlik» xom taqsimotni ko‘rsatadi', async () => {
      await start({ streamHits: (connection) => connection % 2 === 1 });

      const report = await serviceFor(camera).diagnose(camera.terminal);

      // Sozlangan port: birinchi so‘rov oqimga tushsa ham qayta urinib API porti aniqlanadi.
      expect(report.apiPort).toBe(camera.terminal.port);
      expect(report.ports[0].probe).toMatchObject({
        replied: true,
        stream: false,
      });
      const rows = report.items.filter(
        (item) => item.key !== 'stability' && item.key !== 'snapshot',
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((item) => item.probe.replied)).toBe(true);

      // 8 ta ketma-ket so‘rovdan aynan yarmi oqimga tushadi (juft/toq ulanishlar almashadi).
      const stability = report.items.find((item) => item.key === 'stability')!;
      expect(stability.probe).toMatchObject({
        replied: true,
        success: false,
        result: 4,
        rows: 8,
        stream: true,
        error: '8 ta so‘rovdan: JSON — 4, video oqimi — 4, boshqa — 0',
      });
      expect(stability.probe.preview).toContain('Oqim namunasi:');
      expect(stability.probe.preview).toContain(
        'WebSocket ikkilik kadrlari — 3 ta kadr',
      );
      expect(stability.probe.preview).toContain('(kadr − 8 ✓)');
      expect(stability.probe.preview).toContain(
        'RTP/JPEG: offset=0 type=1 Q=255 1920×1080',
      );
    });

    it('sozlangan port faqat oqim bersa: qolgan so‘rovlar o‘tkazib yuboriladi, oqim tavsifi ko‘rsatiladi', async () => {
      await start({ streamHits: () => true });

      const report = await serviceFor(camera).diagnose(camera.terminal);

      expect(report.apiPort).toBeNull();
      expect(report.ports[0].probe).toMatchObject({
        replied: false,
        stream: true,
        error: 'Kamera JSON o‘rniga video oqimi yubordi',
      });
      expect(report.ports[0].probe.preview).toContain(
        'WebSocket ikkilik kadrlari',
      );
      // «mac», «persons» … qatorlari yo‘q: faqat barqarorlik va kadr.
      expect(report.items.map((item) => item.key)).toEqual([
        'stability',
        'snapshot',
      ]);
      const stability = report.items[0];
      expect(stability.probe).toMatchObject({
        replied: false,
        success: false,
        result: 0,
        rows: 8,
        stream: true,
        error: '8 ta so‘rovdan: JSON — 0, video oqimi — 8, boshqa — 0',
      });
      // Hech qaysi so‘rov kameraning HTTP serveriga yetmadi.
      expect(camera.calls).toHaveLength(0);
    });

    describe('kadr so‘rovi urinishlari', () => {
      /** Oqimsiz diagnostikada kadr so‘rovi — oxirgi ulanish: oldingi ulanishlar sonini aniqlaymiz. */
      async function connectionsBeforeSnapshot(): Promise<number> {
        const probeCamera = await startFakeCamera([], {});
        try {
          await serviceFor(probeCamera).diagnose(probeCamera.terminal);
          return probeCamera.connections.total - 1;
        } finally {
          await probeCamera.close();
        }
      }

      it('ikki marta oqim, so‘ng rasm: «Urinishlar: oqim, oqim, rasm»', async () => {
        const before = await connectionsBeforeSnapshot();
        await start({
          streamHits: (connection) =>
            connection === before + 1 || connection === before + 2,
        });

        const report = await serviceFor(camera).diagnose(camera.terminal);

        const snapshot = report.items.find((item) => item.key === 'snapshot')!;
        expect(snapshot.probe.replied).toBe(true);
        expect(snapshot.probe.preview.split('\n')[0]).toBe(
          'Urinishlar: oqim, oqim, rasm',
        );
        expect(report.snapshotPort).toBe(camera.terminal.port);
      });

      it('barcha 7 urinish oqim: kadr yo‘q, sababi — video oqimi', async () => {
        const before = await connectionsBeforeSnapshot();
        await start({ streamHits: (connection) => connection > before });

        const report = await serviceFor(camera).diagnose(camera.terminal);

        const snapshot = report.items.find((item) => item.key === 'snapshot')!;
        expect(snapshot.probe).toMatchObject({
          replied: false,
          stream: true,
          error: 'Kamera kadr o‘rniga video oqimi yubordi',
        });
        expect(snapshot.probe.preview.split('\n')[0]).toBe(
          `Urinishlar: ${Array(7).fill('oqim').join(', ')}`,
        );
        expect(report.snapshotPort).toBeNull();
      });

      it('HTTP 404 — bitta urinish va aniq sabab', async () => {
        const before = await connectionsBeforeSnapshot();
        await start({ snapshot: null });

        const report = await serviceFor(camera).diagnose(camera.terminal);

        const snapshot = report.items.find((item) => item.key === 'snapshot')!;
        expect(snapshot.probe).toMatchObject({ replied: false, status: 404 });
        expect(snapshot.probe.preview.split('\n')[0]).toBe(
          'Urinishlar: HTTP 404',
        );
        expect(camera.connections.total).toBe(before + 1);
      });
    });
  });
});
