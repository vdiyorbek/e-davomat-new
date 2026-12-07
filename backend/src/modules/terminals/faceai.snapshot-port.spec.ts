import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

import { FaceAiConnectError } from './faceai.http';
import { FaceAiService } from './faceai.service';
import {
  makeFakeJpeg,
  startFakeCamera,
} from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
} from './testing/faceai-fake-camera.testkit';
import type { Terminal } from './terminal.entity';

const SNAPSHOT = '/cgi-bin/snapshot.cgi';
const JPEG = makeFakeJpeg();

/** Haqiqiy kamerada veb port 80; sinovda u soxta serverning porti. */
function serviceWithWebPort(port: number): FaceAiService {
  return new (class extends FaceAiService {
    protected override readonly webPort = port;
  })();
}

const snapshotCalls = (camera: FakeCamera): number =>
  camera.calls.filter((call) => call.path === SNAPSHOT).length;

/**
 * Poyga tugagach, yutqazgan portga yuborilgan so‘rov soxta serverda hali qayd etilmagan bo‘lishi mumkin:
 * sanoqni tekshirishdan oldin shart bajarilishini kutamiz.
 */
async function until(
  condition: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Kutilgan holat yuz bermadi');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Hech kim tinglamaydigan port: unga ulanish darhol rad etiladi. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface Closable {
  port: number;
  close: () => Promise<void>;
}

/** Ulanishni qabul qiladi, lekin hech qachon javob bermaydi (osilib qolgan kamera). */
async function startHungServer(): Promise<Closable> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      sockets.forEach((socket) => socket.destroy());
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Kadr beradi yoki (o‘chirilsa) ulanishni darhol uzadi: kamera qayta ishga tushayotgandek. */
async function startSwitchableCamera(): Promise<
  Closable & { serving: { value: boolean } }
> {
  const serving = { value: true };
  const server = createHttpServer((req, res) => {
    if (!serving.value) return req.socket.destroy();
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(JPEG);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    serving,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

describe('FaceAI kadri: port aniqlash', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  async function camera(options: FakeCameraOptions = {}): Promise<FakeCamera> {
    const fake = await startFakeCamera([], options);
    closers.push(fake.close);
    return fake;
  }

  describe('snapshot', () => {
    it('kadr kelgan port eslab qolinadi: keyingi kadrlar faqat bitta portdan so‘raladi', async () => {
      const api = await camera();
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);

      await expect(service.snapshot(api.terminal)).resolves.toEqual(JPEG);
      // Birinchi so‘rovda ikkala port sinaladi.
      await until(() => snapshotCalls(api) + snapshotCalls(web) === 2);

      await service.snapshot(api.terminal);
      await service.snapshot(api.terminal);
      // Keyingi kadrlar faqat bitta (eslab qolingan) portga boradi.
      expect(snapshotCalls(api) + snapshotCalls(web)).toBe(4);
    });

    it('terminal portida kadr yo‘q (404), veb portda bor: kadr veb portdan olinadi va shu port eslab qolinadi', async () => {
      const api = await camera({ snapshot: null });
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);

      await expect(service.snapshot(api.terminal)).resolves.toEqual(JPEG);
      await until(() => snapshotCalls(api) === 1 && snapshotCalls(web) === 1);

      await service.snapshot(api.terminal);
      await service.snapshot(api.terminal);
      expect(snapshotCalls(api)).toBe(1); // 404 bergan port qayta so‘ralmaydi
      expect(snapshotCalls(web)).toBe(3);
    });

    it('terminal porti osilib qolsa ham, veb portdagi kadr timeout kutilmasdan keladi', async () => {
      const hung = await startHungServer();
      closers.push(hung.close);
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);

      const startedAt = Date.now();
      await expect(
        service.snapshot({ host: '127.0.0.1', port: hung.port }, 4_000),
      ).resolves.toEqual(JPEG);
      expect(Date.now() - startedAt).toBeLessThan(1_500);

      // Keyingi kadr osilib qolgan portga umuman bormaydi.
      const secondStartedAt = Date.now();
      await service.snapshot({ host: '127.0.0.1', port: hung.port }, 4_000);
      expect(Date.now() - secondStartedAt).toBeLessThan(1_500);
    });

    it('eslab qolingan port ishlamay qolsa xato beradi va unutiladi; keyingi so‘rov portlarni qaytadan sinaydi', async () => {
      const api = await camera({ snapshot: null });
      const web = await startSwitchableCamera();
      closers.push(web.close);
      const service = serviceWithWebPort(web.port);

      await expect(service.snapshot(api.terminal)).resolves.toEqual(JPEG);
      await until(() => snapshotCalls(api) === 1);

      web.serving.value = false;
      await expect(service.snapshot(api.terminal)).rejects.toThrow();
      // Xato kelgan so‘rovning o‘zida boshqa portlar sinalmaydi (kamerani ortiqcha bosmaymiz).
      expect(snapshotCalls(api)).toBe(1);

      web.serving.value = true;
      await expect(service.snapshot(api.terminal)).resolves.toEqual(JPEG);
      await until(() => snapshotCalls(api) === 2); // portlar qaytadan sinaldi

      await service.snapshot(api.terminal);
      expect(snapshotCalls(api)).toBe(2); // yana eslab qolindi
    });

    it('ikkala portda ham kadr yo‘q: kamera javob bergan xato (404) ulanish xatosidan ustun', async () => {
      const api = await camera({ snapshot: null });
      const service = serviceWithWebPort(await closedPort());

      const error = await service
        .snapshot(api.terminal)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(FaceAiConnectError);
      expect((error as Error).message).toContain('HTTP 404');
    });

    it('ikkala port ham yopiq: ulanish xatosi', async () => {
      const service = serviceWithWebPort(await closedPort());
      await expect(
        service.snapshot({ host: '127.0.0.1', port: await closedPort() }),
      ).rejects.toBeInstanceOf(FaceAiConnectError);
    });

    it('veb port terminal porti bilan bir xil bo‘lsa, faqat bitta so‘rov yuboriladi', async () => {
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);

      await expect(service.snapshot(web.terminal)).resolves.toEqual(JPEG);
      expect(snapshotCalls(web)).toBe(1);
    });

    it('kadr hech qachon AggregateError bilan tugamaydi', async () => {
      const service = serviceWithWebPort(await closedPort());
      const error = await service
        .snapshot({ host: '127.0.0.1', port: await closedPort() })
        .catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(AggregateError);
    });
  });

  describe('diagnose', () => {
    const rowsOf = (
      report: Awaited<ReturnType<FaceAiService['diagnose']>>,
      ports: number[],
    ) =>
      report.items.filter(
        (item) => item.key === 'snapshot' && ports.includes(item.port),
      );

    it('kadr ulanish mumkin bo‘lgan har bir portda tekshiriladi va ishlagan port ko‘rsatiladi', async () => {
      const api = await camera({ snapshot: null });
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);

      const report = await service.diagnose(api.terminal);
      const rows = rowsOf(report, [api.terminal.port, web.terminal.port]);

      expect(rows.map((row) => row.port)).toEqual([
        api.terminal.port,
        web.terminal.port,
      ]);
      expect(rows[0].probe).toMatchObject({ replied: false, status: 404 });
      expect(rows[1].probe).toMatchObject({ replied: true, status: 200 });
      expect(report.snapshotPort).toBe(web.terminal.port);
      // JSON so‘rovlar faqat terminalning o‘z portiga yuboriladi.
      const json = report.items.filter((item) => item.key !== 'snapshot');
      expect(json.length).toBeGreaterThan(0);
      expect(json.every((item) => item.port === api.terminal.port)).toBe(true);
    });

    it('terminal portida kadr bo‘lsa, snapshotPort shu port (sozlangani ustuvor)', async () => {
      const api = await camera();
      const web = await camera();
      const report = await serviceWithWebPort(web.terminal.port).diagnose(
        api.terminal,
      );
      expect(report.snapshotPort).toBe(api.terminal.port);
    });

    it('hech bir portda kadr bo‘lmasa snapshotPort null', async () => {
      const api = await camera({ snapshot: null });
      const service = serviceWithWebPort(await closedPort());

      const report = await service.diagnose(api.terminal);
      expect(report.snapshotPort).toBeNull();
      const rows = rowsOf(report, [api.terminal.port]);
      expect(rows).toHaveLength(1);
      expect(rows[0].probe.error).toContain('404');
    });

    it('terminal portiga ulanib bo‘lmasa ham, veb portdagi kadr tekshiriladi', async () => {
      const web = await camera();
      const service = serviceWithWebPort(web.terminal.port);
      const dead: Terminal = { ...web.terminal, port: await closedPort() };

      const report = await service.diagnose(dead);
      // Terminal portiga JSON so‘rovlar yuborilmaydi, lekin kadr veb portda topiladi.
      expect(report.items.every((item) => item.key === 'snapshot')).toBe(true);
      expect(report.snapshotPort).toBe(web.terminal.port);
      expect(rowsOf(report, [dead.port])).toHaveLength(0);
    });
  });
});
