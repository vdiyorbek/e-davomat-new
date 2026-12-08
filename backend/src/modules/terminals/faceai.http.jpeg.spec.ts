import sharp from 'sharp';

import {
  extractImage,
  imageComplete,
  jpegEnd,
  looksBinary,
  scanJpeg,
} from './faceai.http';

/** Tasodifiy ko‘rinishdagi (siqilmaydigan) piksellar: skan ma'lumotida `FF 00` to‘ldirishlari ham uchraydi. */
async function realJpeg(
  options: { progressive?: boolean; width?: number; height?: number } = {},
): Promise<Buffer> {
  const width = options.width ?? 96;
  const height = options.height ?? 64;
  const pixels = Buffer.alloc(width * height * 3);
  for (let index = 0; index < pixels.length; index++) {
    pixels[index] = (index * 2_654_435_761) >>> 24;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 85, progressive: options.progressive ?? false })
    .toBuffer();
}

const EOI = Buffer.from([0xff, 0xd9]);

const ok200 = (body: Buffer, extra: string[] = []): Buffer =>
  Buffer.concat([
    Buffer.from(
      [
        'HTTP/1.1 200 OK',
        'Content-Type: image/jpeg',
        `Content-Length: ${body.length}`,
        ...extra,
        '',
        '',
      ].join('\r\n'),
      'latin1',
    ),
    body,
  ]);

/** EXIF eskizi: APP1 segmenti ichida kichik JPEG (u o‘zining `FF D9` iga ega). */
async function withExifThumbnail(main: Buffer): Promise<Buffer> {
  const thumbnail = await realJpeg({ width: 16, height: 12 });
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), thumbnail]);
  const length = exif.length + 2;
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, length >> 8, length & 0xff]),
    exif,
  ]);
  return Buffer.concat([main.subarray(0, 2), app1, main.subarray(2)]);
}

describe('scanJpeg / jpegEnd: JPEG tuzilmasi bo‘yicha rasm oxirini topish', () => {
  it('haqiqiy JPEG (baseline va progressive): oxiri — buferning oxiri', async () => {
    for (const progressive of [false, true]) {
      const jpeg = await realJpeg({ progressive });
      expect(jpegEnd(jpeg)).toBe(jpeg.length);
      expect(scanJpeg(jpeg)).toEqual({ end: jpeg.length, broken: false });
    }
  });

  it('rasmdan keyingi har qanday baytlar (to‘ldiruvchi, `FF` lar, matn) hisobga olinmaydi', async () => {
    const jpeg = await realJpeg();
    for (const tail of [
      Buffer.alloc(5000),
      Buffer.alloc(300, 0xff),
      Buffer.from('\r\n--frame\r\n'),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
    ]) {
      expect(jpegEnd(Buffer.concat([jpeg, tail]))).toBe(jpeg.length);
    }
  });

  it('boshlanish o‘rni berilsa — shu o‘rindan boshlab yuradi', async () => {
    const jpeg = await realJpeg();
    const prefix = Buffer.from('--frame\r\nContent-Type: image/jpeg\r\n\r\n');
    expect(jpegEnd(Buffer.concat([prefix, jpeg]), prefix.length)).toBe(
      prefix.length + jpeg.length,
    );
  });

  it('kesilgan rasm hech qaysi uzilish joyida «tugagan» deb hisoblanmaydi (tuzilma buzilgan ham emas)', async () => {
    const jpeg = await realJpeg();
    for (let cut = 2; cut < jpeg.length; cut += 37) {
      expect(scanJpeg(jpeg.subarray(0, cut))).toEqual({
        end: null,
        broken: false,
      });
    }
    expect(jpegEnd(jpeg.subarray(0, jpeg.length - 1))).toBeNull();
    expect(jpegEnd(jpeg.subarray(0, jpeg.length - 2))).toBeNull();
  });

  it('EXIF eskizi ichidagi FF D9 asosiy rasmning oxiri deb olinmaydi', async () => {
    const jpeg = await withExifThumbnail(await realJpeg());

    expect(jpegEnd(jpeg)).toBe(jpeg.length);

    // Asosiy rasm kesilgan: eskizning `FF D9` si buferda bor, lekin rasm to‘liq emas.
    const cut = jpeg.subarray(0, jpeg.length - 30);
    expect(cut.includes(EOI)).toBe(true);
    expect(scanJpeg(cut)).toEqual({ end: null, broken: false });
  });

  it('restart markerlari (FF D0–D7), to‘ldirilgan FF 00 va marker oldidagi FF to‘ldiruvchilar', () => {
    const tail = Buffer.from('keyingi ma’lumot');
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      // DRI (restart oralig‘i).
      Buffer.from([0xff, 0xdd, 0x00, 0x04, 0x00, 0x02]),
      // SOS oldida marker to‘ldiruvchi `FF`.
      Buffer.from([0xff, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0]),
      Buffer.from([
        0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0x00, 0xff, 0xd1, 0x78,
      ]),
      EOI,
      tail,
    ]);
    expect(jpegEnd(jpeg)).toBe(jpeg.length - tail.length);
  });

  it('tuzilmasi buzilgan javob: broken=true (rasm emas yoki nostandart)', () => {
    // Marker o‘rnida oddiy bayt.
    expect(scanJpeg(Buffer.from([0xff, 0xd8, 0x00, 0x01, 0x02, 0x03]))).toEqual(
      { end: null, broken: true },
    );
    // `FF 00` marker o‘rnida.
    expect(scanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x11, 0x22]))).toEqual(
      { end: null, broken: true },
    );
    // Segment uzunligi 2 dan kichik.
    expect(
      scanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00, 0x00])),
    ).toEqual({ end: null, broken: true });
    // Matn.
    expect(jpegEnd(Buffer.from('<html><body>login</body></html>'))).toBeNull();
    expect(jpegEnd(Buffer.alloc(0))).toBeNull();
  });
});

describe('extractImage: haqiqiy JPEG', () => {
  it('Content-Length bilan: rasm baytma-bayt qaytadi (baseline, progressive, eskizli)', async () => {
    for (const jpeg of [
      await realJpeg(),
      await realJpeg({ progressive: true }),
      await withExifThumbnail(await realJpeg()),
    ]) {
      const reply = extractImage(ok200(jpeg));
      expect(reply.reason).toBeNull();
      expect(reply.image?.equals(jpeg)).toBe(true);
    }
  });

  it('Content-Length noto‘g‘ri (kichik yoki katta) bo‘lsa ham rasm to‘liq va aniq ajratiladi', async () => {
    const jpeg = await realJpeg();
    const smaller = Buffer.concat([
      Buffer.from(
        `HTTP/1.1 200 OK\r\nContent-Length: ${jpeg.length - 50}\r\n\r\n`,
      ),
      jpeg,
    ]);
    const larger = Buffer.concat([
      Buffer.from(
        `HTTP/1.1 200 OK\r\nContent-Length: ${jpeg.length + 500}\r\n\r\n`,
      ),
      jpeg,
      Buffer.alloc(500),
    ]);
    for (const raw of [smaller, larger]) {
      expect(extractImage(raw).image?.equals(jpeg)).toBe(true);
    }
  });

  it('uzilgan kadr: Content-Length uzilgan hajmga mos kelsa ham, eskizli rasmda ham «to‘liq kelmadi»', async () => {
    for (const jpeg of [
      await realJpeg(),
      await withExifThumbnail(await realJpeg()),
    ]) {
      const cut = jpeg.subarray(0, jpeg.length - 40);
      const reply = extractImage(ok200(cut));
      expect(reply.image).toBeNull();
      expect(reply.reason).toBe('Kamera kadri to‘liq kelmadi');
    }
  });

  it('HTTP sarlavhasi 64 baytdan qisqa bo‘lsa ham (JPEG boshi tekshiriladigan oynaga kiradi) oqim deb adashmaydi', async () => {
    const jpeg = await realJpeg();
    const raw = Buffer.concat([
      Buffer.from('HTTP/1.0 200 OK\r\nContent-Length: 1\r\n\r\n'),
      jpeg,
    ]);
    expect(raw.indexOf('\r\n\r\n')).toBeLessThan(64);
    const reply = extractImage(raw);
    expect(reply.stream).toBeUndefined();
    expect(reply.image?.equals(jpeg)).toBe(true);
  });
});

describe('imageComplete: haqiqiy JPEG', () => {
  function feed(raw: Buffer, step: number): boolean[] {
    const check = imageComplete();
    const received: Buffer[] = [];
    let size = 0;
    const results: boolean[] = [];
    for (let at = 0; at < raw.length; at += step) {
      const chunk = raw.subarray(at, at + step);
      received.push(chunk);
      size += chunk.length;
      results.push(check(received, size));
    }
    return results;
  }

  it('har xil bo‘lak o‘lchamlarida: rasm to‘liq kelgan zahoti tugaydi, undan oldin emas', async () => {
    for (const jpeg of [
      await realJpeg(),
      await realJpeg({ progressive: true }),
      await withExifThumbnail(await realJpeg()),
    ]) {
      const raw = ok200(Buffer.concat([jpeg, Buffer.alloc(3000)]));
      const imageEnd = raw.length - 3000;
      for (const step of [1, 7, 100, 1400]) {
        const results = feed(raw, step);
        const done = results.indexOf(true);
        expect(done).toBeGreaterThanOrEqual(0);
        // Rasmning oxirgi bayti kelgan bo‘lakda yoki undan oldin emas.
        expect((done + 1) * step).toBeGreaterThanOrEqual(imageEnd);
        expect(done * step).toBeLessThan(imageEnd);
      }
    }
  });

  it('uzilgan rasm: eskizning FF D9 si bo‘lsa ham tugamaydi', async () => {
    const jpeg = await withExifThumbnail(await realJpeg());
    const cut = ok200(jpeg.subarray(0, jpeg.length - 30));
    expect(feed(cut, 50).some(Boolean)).toBe(false);
  });
});

describe('looksBinary: HTTP sarlavhasidan keyingi tana hisobga olinmaydi', () => {
  it('qisqa sarlavha + ikkilik tana (rasm) — matn; sarlavha ichidagi boshqaruv bayti — ikkilik', async () => {
    const jpeg = await realJpeg();
    const reply = Buffer.concat([
      Buffer.from('HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n'),
      jpeg,
    ]);
    expect(looksBinary(reply)).toBe(false);

    // `\n\n` bilan tugaydigan sarlavha.
    expect(
      looksBinary(
        Buffer.concat([
          Buffer.from('HTTP/1.0 200 OK\n\n'),
          Buffer.from([0, 1]),
        ]),
      ),
    ).toBe(false);

    // Sarlavha tugamasdan boshqaruv baytlari — oqim.
    expect(looksBinary(Buffer.from('HTTP/1.1 200 OK\r\n\u0000{}'))).toBe(true);
    expect(looksBinary(Buffer.from([0x24, 0x00, 0x01, 0x02]))).toBe(true);
  });
});
