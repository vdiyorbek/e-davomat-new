import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

import sharp from 'sharp';

import {
  FaceAiStreamReplyError,
  FaceAiWrongPortError,
  getImage,
  probe,
  probeImage,
  request,
} from './faceai.http';
import type { CameraTarget } from './faceai.http';
import { makeStreamFrames } from './testing/faceai-fake-camera.testkit';

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('kamera HTTP o‘rniga video oqimi yuborganda (xom TCP)', () => {
  const sockets = new Set<Socket>();
  const servers: Array<ReturnType<typeof createServer>> = [];
  const timers = new Set<NodeJS.Timeout>();

  async function serve(
    onRequest: (socket: Socket) => void,
  ): Promise<CameraTarget> {
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => undefined);
      // Haqiqiy oqim serveri so‘rovni kutmaydi; sinov serveri esa so‘rov kelgach javob beradi (ikkisi bir xil).
      socket.once('data', () => onRequest(socket));
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    return {
      host: '127.0.0.1',
      port: (server.address() as AddressInfo).port,
    };
  }

  /** Oqim tugamaydi: har 5 ms da yangi WebSocket kadri yuboriladi (video kamerasidagidek). */
  function endless(socket: Socket, packet = 1200): void {
    const timer = setInterval(
      () => socket.write(makeStreamFrames(1, packet)),
      5,
    );
    timers.add(timer);
    socket.on('close', () => {
      clearInterval(timer);
      timers.delete(timer);
    });
  }

  afterEach(async () => {
    for (const timer of timers) clearInterval(timer);
    timers.clear();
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

  describe('request (JSON so‘rovlari)', () => {
    it('tugamaydigan oqimda birinchi bo‘lakdayoq «port noto‘g‘ri» xatosi, timeout kutilmaydi', async () => {
      const target = await serve((socket) => endless(socket));

      const startedAt = Date.now();
      await expect(
        request(target, 'POST', '/person/delete', 'faceId=P1', 5000),
      ).rejects.toBeInstanceOf(FaceAiWrongPortError);

      expect(Date.now() - startedAt).toBeLessThan(1000);
    });

    it('birinchi bo‘lak faqat «$» bo‘lib, qolgani keyin kelsa ham oqim aniqlanadi', async () => {
      const frames = makeStreamFrames(1, 200);
      const target = await serve((socket) => {
        // WebSocket sarlavhasi emas, to‘g‘ridan-to‘g‘ri «$» paketi: birinchi bo‘lakda faqat «$».
        const dollar = frames.subarray(4);
        socket.write(dollar.subarray(0, 1));
        setTimeout(() => socket.write(dollar.subarray(1)), 30);
      });

      const startedAt = Date.now();
      await expect(
        request(target, 'GET', '/device/info/mac', '', 5000),
      ).rejects.toBeInstanceOf(FaceAiWrongPortError);

      expect(Date.now() - startedAt).toBeLessThan(1000);
    });

    it('JSON bo‘lak-bo‘lak kelsa oqim deb adashilmaydi', async () => {
      const json = '{"result":1,"success":true,"data":{"NET_MAC":"AA"}}';
      const reply = `HTTP/1.1 200 OK\r\nContent-Length: ${json.length}\r\n\r\n${json}`;
      const target = await serve((socket) => {
        void (async () => {
          for (let at = 0; at < reply.length; at += 3) {
            socket.write(reply.slice(at, at + 3));
            await sleep(1);
          }
        })();
      });

      await expect(
        request(target, 'GET', '/device/info/mac', '', 3000),
      ).resolves.toMatchObject({ status: 200, data: { result: 1 } });
    });
  });

  describe('getImage (jonli efir kadri)', () => {
    it('rasm o‘rniga oqim: FaceAiStreamReplyError (qayta urinish mumkin), tez', async () => {
      const target = await serve((socket) => endless(socket));

      const startedAt = Date.now();
      const failure: unknown = await getImage(
        target,
        '/cgi-bin/snapshot.cgi',
        5000,
      ).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(FaceAiStreamReplyError);
      expect((failure as Error).message).toBe(
        'Kamera kadr o‘rniga video oqimi yubordi',
      );
      expect((failure as FaceAiStreamReplyError).attempts).toBe(1);
      expect(Date.now() - startedAt).toBeLessThan(1000);
    });

    it('sarlavhasi qisqa (64 baytdan kichik) HTTP javobdagi haqiqiy rasm oqim deb olinmaydi', async () => {
      const jpeg = await sharp({
        create: {
          width: 64,
          height: 48,
          channels: 3,
          background: { r: 20, g: 90, b: 200 },
        },
      })
        .jpeg()
        .toBuffer();
      const target = await serve((socket) =>
        socket.write(
          Buffer.concat([
            Buffer.from(
              `HTTP/1.0 200 OK\r\nContent-Length: ${jpeg.length}\r\n\r\n`,
            ),
            jpeg,
          ]),
        ),
      );

      const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);

      expect(image.equals(jpeg)).toBe(true);
    });
  });

  describe('diagnostika (probe, probeImage)', () => {
    it('tugamaydigan oqim: ~40 KB yig‘ib to‘xtaydi, tuzilmasi tavsiflanadi', async () => {
      const target = await serve((socket) => endless(socket, 2000));

      const startedAt = Date.now();
      const result = await probe(target, 'GET', '/device/info/mac', '', 5000);

      expect(Date.now() - startedAt).toBeLessThan(3000);
      expect(result).toMatchObject({
        replied: false,
        stream: true,
        status: null,
        error: 'Kamera JSON o‘rniga video oqimi yubordi',
      });
      expect(result.bytes).toBeGreaterThanOrEqual(40_000);
      expect(result.preview).toContain('WebSocket ikkilik kadrlari');
      expect(result.preview).toContain('(kadr − 8 ✓)');
      expect(result.preview).toContain(
        'RTP/JPEG: offset=0 type=1 Q=255 1920×1080',
      );
    });

    it('oqim to‘xtab qolsa (250 ms jim) — kelgan baytlar bilan tugaydi', async () => {
      const burst = makeStreamFrames(3, 500);
      const target = await serve((socket) => socket.write(burst));

      const startedAt = Date.now();
      const result = await probe(target, 'GET', '/device/info/mac', '', 5000);

      expect(Date.now() - startedAt).toBeLessThan(2000);
      expect(result).toMatchObject({ stream: true, bytes: burst.length });
      expect(result.preview).toContain('3 ta kadr');
    });

    it('probeImage: oqim — rasm emas, `stream` belgisi va sarlavha baytlari hex ko‘rinishda', async () => {
      const target = await serve((socket) => endless(socket, 2000));

      const result = await probeImage(target, '/cgi-bin/snapshot.cgi', 5000);

      expect(result).toMatchObject({
        replied: false,
        stream: true,
        error: 'Kamera kadr o‘rniga video oqimi yubordi',
      });
      expect(result.preview).toContain('Javob boshi (hex): 82 7e');
      expect(result.preview).toContain('RTP: v=2 PT=26');
    });

    it('oddiy JSON javobda stream=false', async () => {
      const json = '{"result":1,"success":true}';
      const target = await serve((socket) =>
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Length: ${json.length}\r\n\r\n${json}`,
        ),
      );

      const result = await probe(target, 'GET', '/device/info/mac', '', 3000);

      expect(result).toMatchObject({
        replied: true,
        stream: false,
        result: 1,
        error: null,
      });
    });
  });
});
