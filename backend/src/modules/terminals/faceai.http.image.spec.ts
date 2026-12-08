import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

import {
  decodeChunked,
  extractImage,
  FaceAiConnectError,
  getImage,
  imageComplete,
  probeImage,
  readImageHead,
} from './faceai.http';
import type { CameraTarget } from './faceai.http';
import { FaceAiService } from './faceai.service';
import {
  makeFakeJpeg,
  startFakeCamera,
} from './testing/faceai-fake-camera.testkit';
import type { FakeCamera } from './testing/faceai-fake-camera.testkit';

const JPEG = makeFakeJpeg(1500);

const head = (...lines: string[]): Buffer =>
  Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');

const ok200 = (body: Buffer): Buffer =>
  Buffer.concat([
    head(
      'HTTP/1.1 200 OK',
      'Content-Type: image/jpeg',
      `Content-Length: ${body.length}`,
    ),
    body,
  ]);

function chunked(body: Buffer, size = 700): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < body.length; i += size) {
    const piece = body.subarray(i, i + size);
    parts.push(
      Buffer.from(`${piece.length.toString(16)}\r\n`),
      piece,
      Buffer.from('\r\n'),
    );
  }
  parts.push(Buffer.from('0\r\n\r\n'));
  return Buffer.concat(parts);
}

describe('readImageHead', () => {
  it('holat, uzunlik va tana boshini o‘qiydi', () => {
    const raw = ok200(JPEG);
    const parsed = readImageHead(raw);
    expect(parsed).toEqual({
      status: 200,
      chunked: false,
      contentLength: JPEG.length,
      bodyStart: raw.length - JPEG.length,
    });
  });

  it('sarlavhasiz rasmni taniydi', () => {
    expect(readImageHead(JPEG)).toEqual({
      status: null,
      chunked: false,
      contentLength: null,
      bodyStart: 0,
    });
  });

  it('holat satri bo‘lmasa ham sarlavhani o‘qiydi', () => {
    const raw = Buffer.concat([
      head('Content-Type: image/jpeg', `Content-Length: ${JPEG.length}`),
      JPEG,
    ]);
    const parsed = readImageHead(raw);
    expect(parsed?.status).toBeNull();
    expect(parsed?.contentLength).toBe(JPEG.length);
    expect(raw.subarray(parsed?.bodyStart).equals(JPEG)).toBe(true);
  });

  it('chunked va katta-kichik harfli sarlavhani taniydi', () => {
    const parsed = readImageHead(
      head('HTTP/1.0 200 OK', 'transfer-ENCODING: Chunked'),
    );
    expect(parsed?.chunked).toBe(true);
    expect(parsed?.contentLength).toBeNull();
  });

  it('sarlavha to‘liq kelmagan bo‘lsa null', () => {
    expect(
      readImageHead(Buffer.from('HTTP/1.1 200 OK\r\nContent-')),
    ).toBeNull();
    expect(readImageHead(Buffer.alloc(0))).toBeNull();
  });
});

describe('decodeChunked', () => {
  it('bo‘laklarni birlashtiradi (kengaytmali o‘lcham qatori bilan ham)', () => {
    const body = Buffer.from('4;ext=1\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n');
    expect(decodeChunked(body)?.toString()).toBe('Wikipedia');
  });

  it('oxirgi (0) bo‘lak kelmagan, kesilgan yoki buzuq bo‘lsa null', () => {
    expect(decodeChunked(Buffer.from('4\r\nWiki\r\n'))).toBeNull();
    expect(decodeChunked(Buffer.from('9\r\nWiki'))).toBeNull();
    expect(decodeChunked(Buffer.from('zz\r\nWiki\r\n0\r\n\r\n'))).toBeNull();
    expect(decodeChunked(Buffer.alloc(0))).toBeNull();
  });
});

describe('extractImage', () => {
  it('Content-Length bilan kelgan rasmni qaytaradi', () => {
    const reply = extractImage(ok200(JPEG));
    expect(reply.reason).toBeNull();
    expect(reply.image?.equals(JPEG)).toBe(true);
  });

  it('chunked rasmni qaytaradi', () => {
    const raw = Buffer.concat([
      head('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked'),
      chunked(JPEG),
    ]);
    expect(extractImage(raw).image?.equals(JPEG)).toBe(true);
  });

  it('sarlavhasiz va holat satrisiz javobni qabul qiladi', () => {
    expect(extractImage(JPEG).image?.equals(JPEG)).toBe(true);
    const noStatus = Buffer.concat([head('Content-Type: image/jpeg'), JPEG]);
    expect(extractImage(noStatus).image?.equals(JPEG)).toBe(true);
  });

  it('JPEG oxiridagi bo‘sh joy tashlanadi: rasm tuzilmaviy oxirida (EOI) kesiladi', () => {
    const padded = Buffer.concat([JPEG, Buffer.from('\r\n\r\n')]);
    const reply = extractImage(ok200(padded));
    expect(reply.reason).toBeNull();
    expect(reply.image?.equals(JPEG)).toBe(true);
  });

  it('kamera rasm ortiga qo‘shgan to‘ldiruvchi (nol baytlar) qancha bo‘lsa ham tashlanadi', () => {
    // Apparat kodlagich ba'zan rasmni xotira bloki chegarasigacha nol bayt bilan to‘ldiradi.
    for (const padding of [3000, 5000, 70_000]) {
      const padded = Buffer.concat([JPEG, Buffer.alloc(padding)]);
      const reply = extractImage(ok200(padded));
      expect(reply.reason).toBeNull();
      expect(reply.image?.equals(JPEG)).toBe(true);
    }
  });

  describe('tuzilmasi o‘qilmaydigan (nostandart) JPEG', () => {
    /** `FF D8 FF` dan keyin marker o‘rnida `00`: tuzilmani yurib bo‘lmaydi, faqat `FF D9` bor. */
    const odd = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0x00]),
      Buffer.alloc(1400, 0x11),
      Buffer.from([0xff, 0xd9]),
    ]);

    it('HTTP to‘liq kelgan va `FF D9` oxirida bo‘lsa — to‘ldiruvchi 4 KB gacha kechiriladi', () => {
      const padded = Buffer.concat([odd, Buffer.alloc(3000)]);
      const reply = extractImage(ok200(padded));
      expect(reply.reason).toBeNull();
      expect(reply.image?.equals(padded)).toBe(true);
    });

    it('to‘ldiruvchi 4 KB dan oshsa — rasm tugaganini aniqlab bo‘lmaydi (kadr to‘liq kelmadi)', () => {
      const padded = Buffer.concat([odd, Buffer.alloc(5000)]);
      expect(extractImage(ok200(padded)).reason).toBe(
        'Kamera kadri to‘liq kelmadi',
      );
    });
  });

  it('rasm oldidagi matnli sarlavhani (multipart bo‘lagi) kechiradi', () => {
    const part = Buffer.from(
      '--frame\r\nContent-Type: image/jpeg\r\nContent-Length: 1500\r\n\r\n',
    );
    const reply = extractImage(ok200(Buffer.concat([part, JPEG])));
    expect(reply.reason).toBeNull();
    expect(reply.image?.equals(JPEG)).toBe(true);
  });

  it('Content-Length rasm oldidagi sarlavhani ham o‘z ichiga oladi: kesilgan kadr rad etiladi', () => {
    const part = Buffer.from('Content-Type: image/jpeg\r\n\r\n');
    const full = ok200(Buffer.concat([part, JPEG]));
    expect(extractImage(full).image?.equals(JPEG)).toBe(true);
    // Oxirgi baytlar (FF D9) yo‘q bo‘lsa ham, uzunlik yetmasa — to‘liq emas.
    expect(extractImage(full.subarray(0, full.length - 40)).reason).toBe(
      'Kamera kadri to‘liq kelmadi',
    );
  });

  it('rasm oldida ikkilik prefiks (WebSocket kadr sarlavhasi) bo‘lsa rad etadi', () => {
    const ws = Buffer.from([0x82, 0x7e, 0x05, 0xdc]);
    const reply = extractImage(ok200(Buffer.concat([ws, JPEG])));
    expect(reply.image).toBeNull();
    expect(reply.reason).toContain('JPEG kadr qaytarmadi');
  });

  it('JPEG boshi (FF D8 FF) 1 KB dan keyin bo‘lsa rasm deb olinmaydi', () => {
    const far = Buffer.concat([Buffer.alloc(1100, 0x20), JPEG]);
    expect(extractImage(ok200(far)).image).toBeNull();
  });

  it('404 va boshqa holatlarni sabab bilan rad etadi', () => {
    const notFound = extractImage(
      Buffer.concat([
        head('HTTP/1.1 404 Not Found', 'Content-Length: 9'),
        Buffer.from('Not Found'),
      ]),
    );
    expect(notFound.image).toBeNull();
    expect(notFound.status).toBe(404);
    expect(notFound.reason).toContain('404');

    const auth = extractImage(
      head('HTTP/1.1 401 Unauthorized', 'WWW-Authenticate: Basic realm="x"'),
    );
    expect(auth.status).toBe(401);
    expect(auth.reason).toBe(
      'Kamera kadr uchun login va parol so‘rayapti (HTTP 401)',
    );

    const busy = extractImage(head('HTTP/1.1 503 Service Unavailable'));
    expect(busy.reason).toBe('Kamera HTTP 503 javobini qaytardi');
  });

  it('JPEG bo‘lmagan javobda kamera aytgan matnni ko‘rsatadi', () => {
    const json = '{"result":0,"success":false,"msg":"busy"}';
    const reply = extractImage(
      Buffer.concat([
        head('HTTP/1.1 200 OK', `Content-Length: ${json.length}`),
        Buffer.from(json),
      ]),
    );
    expect(reply.image).toBeNull();
    expect(reply.reason).toContain('JPEG kadr qaytarmadi');
    expect(reply.reason).toContain('busy');
  });

  it('bo‘sh javob', () => {
    expect(extractImage(Buffer.alloc(0)).reason).toBe(
      'Kamera hech narsa yubormadi',
    );
  });

  it('to‘liq kelmagan kadrni rad etadi (kesilgan, oxiri yo‘q, chunked tugamagan)', () => {
    const cut = ok200(JPEG).subarray(0, 900);
    expect(extractImage(cut).reason).toBe('Kamera kadri to‘liq kelmadi');

    const noEnd = ok200(JPEG.subarray(0, JPEG.length - 2));
    expect(extractImage(noEnd).reason).toBe('Kamera kadri to‘liq kelmadi');

    const unfinished = Buffer.concat([
      head('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked'),
      chunked(JPEG).subarray(0, 800),
    ]);
    expect(extractImage(unfinished).reason).toBe('Kamera kadri to‘liq kelmadi');
  });

  it('juda kichik “rasm”ni rad etadi', () => {
    const tiny = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
    expect(extractImage(ok200(tiny)).image).toBeNull();
  });
});

describe('imageComplete', () => {
  function feed(raw: Buffer, step: number): boolean[] {
    const check = imageComplete();
    const received: Buffer[] = [];
    let size = 0;
    const results: boolean[] = [];
    for (let i = 0; i < raw.length; i += step) {
      const chunk = raw.subarray(i, i + step);
      received.push(chunk);
      size += chunk.length;
      results.push(check(received, size));
    }
    return results;
  }

  it('Content-Length to‘lgach (va JPEG oxiri kelgach) tugaydi, undan oldin emas', () => {
    const results = feed(ok200(JPEG), 400);
    expect(results.slice(0, -1).every((value) => !value)).toBe(true);
    expect(results[results.length - 1]).toBe(true);
  });

  it('chunked: rasm to‘liq kelgach tugaydi (bo‘lak chegarasini kesib o‘tsa ham), kesilgan rasmda hech qachon', () => {
    const raw = Buffer.concat([
      head('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked'),
      chunked(JPEG),
    ]);
    // Rasmning oxirgi 2 bayti (EOI) kelmagan: qancha kutilmasin, tugamaydi.
    const cut = Buffer.concat([
      head('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked'),
      chunked(JPEG.subarray(0, JPEG.length - 2)).subarray(0, -7),
    ]);
    for (const step of [3, 7, 400]) {
      const results = feed(raw, step);
      expect(results[results.length - 1]).toBe(true);
      expect(feed(cut, step).some(Boolean)).toBe(false);
    }
  });

  it('rasm bo‘lmagan holatda (404) hajm to‘lishi bilan tugaydi', () => {
    const raw = Buffer.concat([
      head('HTTP/1.1 404 Not Found', 'Content-Length: 9'),
      Buffer.from('Not Found'),
    ]);
    expect(feed(raw, 1000).at(-1)).toBe(true);
  });

  it('hajmi noma’lum javob (Content-Length yo‘q): rasm tuzilmasi tugashi bilan tugaydi, ulanish yopilishini kutmaydi', () => {
    const raw = Buffer.concat([head('HTTP/1.0 200 OK'), JPEG]);
    for (const input of [raw, JPEG]) {
      const results = feed(input, 500);
      expect(results.slice(0, -1).some(Boolean)).toBe(false);
      expect(results[results.length - 1]).toBe(true);
    }
    // Rasm kesilgan bo‘lsa — ulanish yopilguncha kutiladi.
    const cut = JPEG.subarray(0, JPEG.length - 2);
    expect(feed(cut, 500).some(Boolean)).toBe(false);
  });

  it('Content-Length to‘lsa-yu, JPEG oxiri yo‘q bo‘lsa kutadi', () => {
    const noEnd = ok200(JPEG.subarray(0, JPEG.length - 2));
    expect(feed(noEnd, 500).some(Boolean)).toBe(false);
  });

  it('JPEG ortidagi to‘ldiruvchini kutmaydi: rasm oxiri (EOI) kelgan zahoti tugaydi', () => {
    const padded = ok200(Buffer.concat([JPEG, Buffer.alloc(2500)]));
    const results = feed(padded, 400);
    // EOI kelgan bo‘lak: sarlavha + JPEG uzunligi bo‘yicha.
    const eoiChunk = Math.floor((padded.length - 2500 - 1) / 400);
    expect(results.indexOf(true)).toBe(eoiChunk);
    expect(results.slice(0, eoiChunk).some(Boolean)).toBe(false);
  });
});

describe('getImage (xom TCP serverlar)', () => {
  const sockets = new Set<Socket>();
  const servers: Array<ReturnType<typeof createServer>> = [];

  async function serve(
    onRequest: (socket: Socket) => void,
  ): Promise<CameraTarget> {
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => undefined);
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

  it('ulanishni yopmasa ham, Content-Length to‘lishi bilan qaytaradi', async () => {
    const target = await serve((socket) => socket.write(ok200(JPEG)));
    const startedAt = Date.now();
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(1500);
  });

  it('kichik bo‘laklarda kelgan javobni yig‘adi', async () => {
    const raw = ok200(JPEG);
    const target = await serve((socket) => {
      void (async () => {
        for (let i = 0; i < raw.length; i += 100) {
          socket.write(raw.subarray(i, i + 100));
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
      })();
    });
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
  });

  it('sarlavhasiz xom JPEG (ulanish yopilganda tugaydi)', async () => {
    const target = await serve((socket) => socket.end(JPEG));
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
  });

  it('holat satrisiz javob', async () => {
    const target = await serve((socket) =>
      socket.end(
        Buffer.concat([
          head('Content-Type: image/jpeg', `Content-Length: ${JPEG.length}`),
          JPEG,
        ]),
      ),
    );
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
  });

  it('Content-Length haqiqiy hajmdan kichik bo‘lsa ham to‘liq kadrni beradi', async () => {
    const target = await serve((socket) =>
      socket.end(
        Buffer.concat([
          head('HTTP/1.1 200 OK', `Content-Length: ${JPEG.length - 10}`),
          JPEG,
        ]),
      ),
    );
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
  });

  it('chunked javob', async () => {
    const target = await serve((socket) =>
      socket.write(
        Buffer.concat([
          head('HTTP/1.1 200 OK', 'Transfer-Encoding: chunked'),
          chunked(JPEG),
        ]),
      ),
    );
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
  });

  it('rasm ortiga to‘ldiruvchi qo‘shadigan kamera: ulanish yopilishini kutmaydi, to‘ldiruvchi tashlanadi', async () => {
    const padded = Buffer.concat([JPEG, Buffer.alloc(2500)]);
    const target = await serve((socket) => socket.write(ok200(padded)));
    const startedAt = Date.now();
    const image = await getImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(image.equals(JPEG)).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(1500);
  });

  it('probeImage: kamera HTML qaytarsa — format hex va matn ko‘rinishida ko‘rsatiladi', async () => {
    const html = '<!DOCTYPE html><html><body>login</body></html>';
    const target = await serve((socket) =>
      socket.end(
        Buffer.concat([
          head(
            'HTTP/1.1 200 OK',
            'Content-Type: text/html',
            `Content-Length: ${html.length}`,
          ),
          Buffer.from(html),
        ]),
      ),
    );
    const result = await probeImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(result.replied).toBe(false);
    expect(result.status).toBe(200);
    expect(result.error).toContain('JPEG kadr qaytarmadi');
    // «HTTP» va «<!DOCTYPE»: boshidagi baytlar o‘qilib, format aniqlanadi.
    expect(result.preview).toContain('Javob boshi (hex): 48 54 54 50');
    expect(result.preview).toContain(
      'Tana boshi (hex): 3c 21 44 4f 43 54 59 50',
    );
    expect(result.preview).toContain('<!DOCTYPE html>');
    expect(result.preview).toContain('Content-Type: text/html');
  });

  it('probeImage: ikkilik oqim (WebSocket kadri) — sarlavhasiz boshi hex bilan ko‘rinadi', async () => {
    const frames = Buffer.concat([
      Buffer.from([0x82, 0x7e, 0x05, 0xdc]),
      Buffer.alloc(300, 0x5a),
    ]);
    const target = await serve((socket) => socket.end(frames));
    const result = await probeImage(target, '/cgi-bin/snapshot.cgi', 3000);
    expect(result.replied).toBe(false);
    expect(result.bytes).toBe(frames.length);
    expect(result.preview).toContain('Javob boshi (hex): 82 7e 05 dc 5a');
    expect(result.preview).not.toContain('Tana boshi');
  });

  it('kadr yarmida uzilsa — “to‘liq kelmadi” xatosi', async () => {
    const target = await serve((socket) =>
      socket.end(ok200(JPEG).subarray(0, 900)),
    );
    await expect(
      getImage(target, '/cgi-bin/snapshot.cgi', 3000),
    ).rejects.toThrow('Kamera kadri to‘liq kelmadi');
  });

  it('JPEG oxiri kelmasa kutadi va timeout beradi', async () => {
    const target = await serve((socket) =>
      socket.write(ok200(JPEG.subarray(0, JPEG.length - 2))),
    );
    await expect(
      getImage(target, '/cgi-bin/snapshot.cgi', 300),
    ).rejects.toThrow('Kamera javob bermadi (timeout)');
  });

  it('kamera javob bermasa timeout', async () => {
    const target = await serve(() => undefined);
    const startedAt = Date.now();
    await expect(
      getImage(target, '/cgi-bin/snapshot.cgi', 250),
    ).rejects.toThrow('Kamera javob bermadi (timeout)');
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('juda katta javobni to‘xtatadi', async () => {
    const huge = makeFakeJpeg(3 * 1024 * 1024 + 4096);
    const target = await serve((socket) => socket.end(huge));
    await expect(
      getImage(target, '/cgi-bin/snapshot.cgi', 5000),
    ).rejects.toThrow('Kamera javobi juda katta');
  });

  it('ulanib bo‘lmasa FaceAiConnectError', async () => {
    const target = await serve(() => undefined);
    for (const socket of sockets) socket.destroy();
    await Promise.all(
      servers
        .splice(0)
        .map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
    await expect(
      getImage(target, '/cgi-bin/snapshot.cgi', 1000),
    ).rejects.toBeInstanceOf(FaceAiConnectError);
  });
});

describe('FaceAiService.snapshot (soxta kamera)', () => {
  let camera: FakeCamera;
  const service = new FaceAiService();

  afterEach(async () => {
    await camera.close();
  });

  it('GET /cgi-bin/snapshot.cgi dan JPEG oladi', async () => {
    const jpeg = makeFakeJpeg(40_000);
    camera = await startFakeCamera([], { snapshot: jpeg });
    const image = await service.snapshot(camera.terminal);
    expect(image.equals(jpeg)).toBe(true);
    expect(camera.calls.at(-1)?.path).toBe('/cgi-bin/snapshot.cgi');
  });

  it('chunked javobni ham o‘qiydi', async () => {
    const jpeg = makeFakeJpeg(40_000);
    camera = await startFakeCamera([], {
      snapshot: jpeg,
      snapshotChunked: true,
    });
    expect((await service.snapshot(camera.terminal)).equals(jpeg)).toBe(true);
  });

  it('kamera kadr bermasa (404) tushunarli xato, boshqa so‘rovlar ishlayveradi', async () => {
    camera = await startFakeCamera([], { snapshot: null });
    await expect(service.snapshot(camera.terminal)).rejects.toThrow('HTTP 404');
    // JSON so‘rovlar kadr olishdan keyin ham ishlaydi (umumiy `exchange` buzilmagan).
    await expect(service.getDeviceInfo(camera.terminal)).resolves.toEqual({
      mac: '00:1f:aa:00:11:22',
    });
  });

  it('ketma-ket kadrlar (jonli efir) barqaror', async () => {
    const jpeg = makeFakeJpeg(20_000);
    camera = await startFakeCamera([], { snapshot: jpeg });
    for (let i = 0; i < 20; i++) {
      expect((await service.snapshot(camera.terminal)).equals(jpeg)).toBe(true);
    }
  });
});

describe('probeImage (diagnostika)', () => {
  let camera: FakeCamera;

  afterEach(async () => {
    await camera.close();
  });

  it('kadr kelsa: replied=true, hajmi ko‘rsatiladi, xato yo‘q', async () => {
    camera = await startFakeCamera([], { snapshot: makeFakeJpeg(12_000) });
    const probe = await probeImage(
      camera.terminal,
      '/cgi-bin/snapshot.cgi',
      2000,
    );
    expect(probe).toMatchObject({
      replied: true,
      status: 200,
      result: null,
      bytes: expect.any(Number) as number,
      error: null,
      preview: 'JPEG kadr, 12000 bayt',
    });
    expect(probe.bytes).toBeGreaterThan(12_000);
  });

  it('kamera kadr bermasa (404): replied=false va sabab', async () => {
    camera = await startFakeCamera([], { snapshot: null });
    const probe = await probeImage(
      camera.terminal,
      '/cgi-bin/snapshot.cgi',
      2000,
    );
    expect(probe.replied).toBe(false);
    expect(probe.status).toBe(404);
    expect(probe.error).toContain('404');
    expect(probe.preview).toContain('Not Found');
  });

  it('ulanib bo‘lmasa: istisno tashlamaydi, xato matni bilan qaytaradi', async () => {
    camera = await startFakeCamera([]);
    const dead = { host: '127.0.0.1', port: 9 };
    const probe = await probeImage(dead, '/cgi-bin/snapshot.cgi', 1000);
    expect(probe.replied).toBe(false);
    expect(probe.bytes).toBe(0);
    expect(probe.error).toContain('Kameraga ulanib bo‘lmadi');
  });
});
