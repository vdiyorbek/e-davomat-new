import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

import {
  FaceAiConnectError,
  FaceAiWrongPortError,
  looksBinary,
  request,
} from './faceai.http';
import type { CameraTarget } from './faceai.http';
import { FaceAiService } from './faceai.service';
import type { Terminal } from './terminal.entity';

/** Haqiqiy kamera 80-portida ko‘rilgan javob: WebSocket ikkilik kadri (`82 7E <uzunlik16> $ …`). */
const WEBSOCKET_FRAME = Buffer.from([
  0x82, 0x7e, 0x00, 0x61, 0x24, 0x00, 0x01, 0x02, 0x03, 0x04, 0x59, 0x00, 0x00,
  0x00,
]);

/** Ikkilik oqim ichida tasodifan `{…}` baytlari uchraydi: JSON ajratgich uni «JSON emas» deb ko‘radi. */
const BINARY_WITH_BRACES = Buffer.concat([
  Buffer.from([0x82, 0x7e, 0x00, 0x20, 0x24, 0x00]),
  Buffer.from('{'),
  Buffer.from([0x01, 0x00, 0x59]),
  Buffer.from('}'),
  Buffer.from([0x00, 0x00]),
]);

/** Qayta urinishlar orasida kutmaydigan xizmat (sinov tez ishlashi uchun). */
const quickService = (): FaceAiService =>
  new (class extends FaceAiService {
    protected override readonly streamRetryDelayMs = 1;
  })();

const http = (status: string, body: string): Buffer =>
  Buffer.from(
    `HTTP/1.1 ${status}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
    'utf8',
  );

describe('looksBinary: javob matnmi yoki ikkilik oqimmi', () => {
  it('WebSocket kadrlari, TLS yozuvi va boshqaruv baytlari — ikkilik', () => {
    expect(looksBinary(WEBSOCKET_FRAME)).toBe(true);
    // Matnli WebSocket kadri (opkod 0x81): birinchi bayt UTF-8 boshi bo‘la olmaydi.
    expect(looksBinary(Buffer.from([0x81, 0x05, 0x68, 0x65, 0x6c]))).toBe(true);
    // HTTPS portiga oddiy HTTP yuborilganda keladigan TLS alert.
    expect(looksBinary(Buffer.from([0x15, 0x03, 0x01, 0x00, 0x02, 0x02]))).toBe(
      true,
    );
    expect(looksBinary(Buffer.from('HTTP/1.1 200 OK\r\n\u0000{}'))).toBe(true);
    expect(looksBinary(Buffer.from([0x7f, 0x41]))).toBe(true);
  });

  it('HTTP sarlavhasi, JSON, HTML va UTF-8 matn — ikkilik emas', () => {
    expect(looksBinary(Buffer.alloc(0))).toBe(false);
    expect(looksBinary(Buffer.from('{"result":1,"success":true}'))).toBe(false);
    expect(looksBinary(http('200 OK', '{"result":1}'))).toBe(false);
    expect(
      looksBinary(Buffer.from('<html>\r\n\t<body>Kamera</body></html>')),
    ).toBe(false);
    expect(
      looksBinary(Buffer.from('{"msg":"Шахс топилмади, o‘quvchi","result":9}')),
    ).toBe(false);
    // UTF-8 BOM bilan boshlangan JSON.
    expect(
      looksBinary(
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{}')]),
      ),
    ).toBe(false);
  });

  it('faqat boshidagi baytlarga qaraydi (uzun matn oxiridagi tasodifiy bayt hisobga olinmaydi)', () => {
    const text = Buffer.concat([Buffer.alloc(200, 0x61), Buffer.from([0x00])]);
    expect(looksBinary(text)).toBe(false);
  });
});

describe('request: kamera JSON o‘rniga ikkilik oqim yuborsa', () => {
  const sockets = new Set<Socket>();
  const servers: Array<ReturnType<typeof createServer>> = [];
  let requests = 0;

  /** `keepOpen` — haqiqiy video oqimidek: javobdan keyin ulanishni yopmaydi, oqim davom etadi. */
  async function serve(
    reply: Buffer | null,
    options: { keepOpen?: boolean } = {},
  ): Promise<Terminal> {
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => undefined);
      socket.once('data', () => {
        requests++;
        if (reply && options.keepOpen) socket.write(reply);
        else if (reply) socket.end(reply);
        else socket.end();
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    return {
      protocol: 'HTTP',
      host: '127.0.0.1',
      port: (server.address() as AddressInfo).port,
    } as Terminal;
  }

  beforeEach(() => {
    requests = 0;
  });

  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    await Promise.all(
      servers
        .splice(0)
        .map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
  });

  const post = (target: CameraTarget) =>
    request(target, 'POST', '/person/delete', 'faceId=P123', 3000);

  it('FaceAiWrongPortError: manzil, port va nima qilish kerakligi xabarda', async () => {
    const target = await serve(WEBSOCKET_FRAME);

    const failure: unknown = await post(target).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(FaceAiWrongPortError);
    const error = failure as FaceAiWrongPortError;
    expect(error.host).toBe('127.0.0.1');
    expect(error.port).toBe(target.port);
    expect(error.message).toContain(`127.0.0.1:${target.port}`);
    expect(error.message).toContain('ikkilik');
    expect(error.message).toContain('8200');
    expect(error.message).not.toContain('Kamera javobi JSON emas');
  });

  it('ikkilik oqim ichida `{…}` baytlari bo‘lsa ham (haqiqiy hodisa) shu xato', async () => {
    const target = await serve(BINARY_WITH_BRACES);
    await expect(post(target)).rejects.toBeInstanceOf(FaceAiWrongPortError);
  });

  it('oqim tugamasa ham (ulanish ochiq qoladi) birinchi bo‘lakdayoq to‘xtaydi, timeout kutilmaydi', async () => {
    const target = await serve(WEBSOCKET_FRAME, { keepOpen: true });

    const startedAt = Date.now();
    await expect(post(target)).rejects.toBeInstanceOf(FaceAiWrongPortError);

    // So‘rov timeouti 3 soniya: oqimni tanigach kutmasligi kerak.
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  describe('FaceAI xizmati: JSON hech qachon kelmagan port', () => {
    const person = {
      faceId: '12345678901234',
      name: 'Aliyev Vali',
      photo: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      sex: 1 as const,
    };

    it('yangi ulanishlarda 10 marta urinadi, so‘ng «port noto‘g‘ri» (o‘chirish ham, qo‘shish ham davom etmaydi)', async () => {
      const target = await serve(WEBSOCKET_FRAME);

      await expect(
        quickService().upsertPerson(target, person),
      ).rejects.toBeInstanceOf(FaceAiWrongPortError);

      // `/person/delete` 10 ta ulanishda sinaldi; `/person/add2` umuman yuborilmadi.
      expect(requests).toBe(10);
    });

    it('hukm chiqqach, qisqa vaqt ichida har so‘rov bitta urinish bilan to‘xtaydi (navbat sekinlashmaydi)', async () => {
      const target = await serve(WEBSOCKET_FRAME);
      const service = quickService();

      await expect(service.upsertPerson(target, person)).rejects.toBeInstanceOf(
        FaceAiWrongPortError,
      );
      expect(requests).toBe(10);

      for (let index = 1; index <= 3; index++) {
        await expect(
          service.upsertPerson(target, person),
        ).rejects.toBeInstanceOf(FaceAiWrongPortError);
        expect(requests).toBe(10 + index);
      }
    });
  });

  it('boshqa noto‘g‘ri javoblar eski xabarlarni saqlaydi (port xatosi deb belgilanmaydi)', async () => {
    const page = await serve(
      http('200 OK', '<html><body>Kamera</body></html>'),
    );
    const pageError: unknown = await post(page).catch(
      (error: unknown) => error,
    );
    expect(pageError).not.toBeInstanceOf(FaceAiWrongPortError);
    expect((pageError as Error).message).toContain('JSON topilmadi');

    const missing = await serve(http('404 Not Found', 'yo‘q'));
    const missingError: unknown = await post(missing).catch(
      (error: unknown) => error,
    );
    expect(missingError).not.toBeInstanceOf(FaceAiWrongPortError);
    expect((missingError as Error).message).toBe(
      'Kamera HTTP 404 javobini qaytardi',
    );

    const broken = await serve(Buffer.from('{bu json emas}'));
    const brokenError: unknown = await post(broken).catch(
      (error: unknown) => error,
    );
    expect(brokenError).not.toBeInstanceOf(FaceAiWrongPortError);
    expect((brokenError as Error).message).toContain('Kamera javobi JSON emas');

    const silent = await serve(null);
    const silentError: unknown = await post(silent).catch(
      (error: unknown) => error,
    );
    expect(silentError).not.toBeInstanceOf(FaceAiWrongPortError);
    expect((silentError as Error).message).toContain('hech narsa yubormadi');
  });

  it('oddiy JSON javobga ta’sir qilmaydi', async () => {
    const target = await serve(
      http('200 OK', '{"result":1,"success":true,"msg":"Shaxs qo‘shildi"}'),
    );
    await expect(post(target)).resolves.toMatchObject({
      status: 200,
      data: { result: 1, success: true },
    });
  });

  it('kamera o‘chiq bo‘lsa — avvalgidek FaceAiConnectError', async () => {
    const target = await serve(null);
    const dead: Terminal = { ...target, port: 1 };
    await expect(post(dead)).rejects.toBeInstanceOf(FaceAiConnectError);
  });
});
