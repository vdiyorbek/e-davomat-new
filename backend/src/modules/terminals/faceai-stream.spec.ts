import { describeStream, hexHead, parseWsFrames } from './faceai-stream';
import { makeStreamFrames } from './testing/faceai-fake-camera.testkit';

/** WebSocket ikkilik kadri: `82 <uzunlik>` + ma'lumot. */
function wsFrame(payload: Buffer, mask = false): Buffer {
  const length = payload.length;
  const head =
    length < 126
      ? Buffer.from([0x82, (mask ? 0x80 : 0) | length])
      : Buffer.from([
          0x82,
          (mask ? 0x80 : 0) | 126,
          length >> 8,
          length & 0xff,
        ]);
  return Buffer.concat([
    head,
    mask ? Buffer.alloc(4) : Buffer.alloc(0),
    payload,
  ]);
}

describe('hexHead', () => {
  it('baytlarni ikki xonali o‘n oltilik ko‘rinishda, bo‘sh joy bilan beradi', () => {
    expect(
      hexHead(Buffer.from([0x82, 0x7e, 0x2d, 0x54, 0x24, 0x00, 0x0a])),
    ).toBe('82 7e 2d 54 24 00 0a');
  });

  it('faqat so‘ralgan sondagi baytni oladi', () => {
    expect(hexHead(Buffer.from([1, 2, 3, 4, 5]), 3)).toBe('01 02 03');
    expect(hexHead(Buffer.alloc(0))).toBe('');
  });
});

describe('parseWsFrames: WebSocket kadrlarini ajratish', () => {
  it('ketma-ket kadrlarning o‘rni va uzunligini topadi', () => {
    const frames = parseWsFrames(makeStreamFrames(3, 100));

    expect(frames).toHaveLength(3);
    // 8 («$» sarlavhasi) + 12 (RTP) + 8 (JPEG sarlavhasi) + 100.
    expect(frames.map((frame) => frame.length)).toEqual([128, 128, 128]);
    expect(frames.every((frame) => frame.opcode === 2)).toBe(true);
    expect(frames.every((frame) => !frame.truncated)).toBe(true);
    expect(frames[0].start).toBe(4);
    expect(frames[1].start).toBe(4 + 128 + 4);
  });

  it('oxirgi kadr to‘liq kelmagan bo‘lsa — belgilab, shu yerda to‘xtaydi', () => {
    const raw = makeStreamFrames(2, 100);
    const frames = parseWsFrames(raw.subarray(0, raw.length - 10));

    expect(frames).toHaveLength(2);
    expect(frames[0].truncated).toBe(false);
    expect(frames[1].truncated).toBe(true);
  });

  it('64 bitli uzunlik va niqobli kadrni ham o‘qiydi', () => {
    const payload = Buffer.alloc(70, 1);
    const long = Buffer.concat([
      Buffer.from([0x82, 127, 0, 0, 0, 0, 0, 0, 0, payload.length]),
      payload,
    ]);
    expect(parseWsFrames(long)).toEqual([
      { start: 10, opcode: 2, length: 70, truncated: false },
    ]);

    const masked = wsFrame(Buffer.alloc(10, 1), true);
    expect(parseWsFrames(masked)).toEqual([
      { start: 6, opcode: 2, length: 10, truncated: false },
    ]);
  });

  it('WebSocketga o‘xshamagan baytlarni kadr deb hisoblamaydi', () => {
    // HTTP javobi, RSV bitlari yoqilgan bayt, noma'lum opkod.
    expect(parseWsFrames(Buffer.from('HTTP/1.1 200 OK\r\n'))).toEqual([]);
    expect(parseWsFrames(Buffer.from([0xf2, 0x05, 1, 2, 3, 4, 5]))).toEqual([]);
    expect(parseWsFrames(Buffer.from([0x83, 0x05, 1, 2, 3, 4, 5]))).toEqual([]);
    expect(parseWsFrames(Buffer.alloc(0))).toEqual([]);
    // 64 bitli uzunlikning yuqori yarmi nolga teng emas — ishonchsiz.
    expect(
      parseWsFrames(Buffer.from([0x82, 127, 0, 0, 0, 1, 0, 0, 0, 0, 1])),
    ).toEqual([]);
  });

  it('kadrlar sonini `limit` bilan cheklaydi', () => {
    expect(parseWsFrames(makeStreamFrames(10, 10), 4)).toHaveLength(4);
  });
});

describe('describeStream: oqim tuzilmasini tavsiflash', () => {
  it('haqiqiy namunadagi tuzilma (82 7E 2D 54 24 …): «$» paketi va RTP/JPEG maydonlari', () => {
    // Namuna: WS yuklamasi 0x2D54 = 11604 bayt: «$» + 5 bayt + uzunlik (11596) + RTP + JPEG.
    const raw = makeStreamFrames(1, 11_604 - 28);
    expect(hexHead(raw, 6)).toBe('82 7e 2d 54 24 00');

    const lines = describeStream(raw);

    expect(lines[0]).toBe(
      'Oqim: WebSocket ikkilik kadrlari — 1 ta kadr (bayt: 11604), kelgan 11608 bayt',
    );
    expect(lines[1]).toBe(
      '«$» paketi: sarlavha 00 00 00 00 00, uzunlik 11596 (kadr − 8 ✓)',
    );
    expect(lines[2]).toBe(
      'RTP: v=2 PT=26 marker=0 seq=18176 ts=1000000 ssrc=3a010059',
    );
    expect(lines[3]).toBe('RTP/JPEG: offset=0 type=1 Q=255 1920×1080');
  });

  it('bir nechta kadr: har birining o‘lchami va to‘liq kelmagani «+» bilan', () => {
    const raw = makeStreamFrames(3, 100);
    const lines = describeStream(raw.subarray(0, raw.length - 40));

    expect(lines[0]).toContain('3 ta kadr (bayt: 128, 128, 128+)');
  });

  it('«$» ichidagi uzunlik kadrga mos kelmasa — ✗ bilan ko‘rsatadi', () => {
    const raw = Buffer.from(makeStreamFrames(1, 100));
    raw.writeUInt16BE(7, 4 + 6);

    const lines = describeStream(raw);

    expect(lines[1]).toContain('uzunlik 7 (kadr − 8 = 120 ✗)');
  });

  it('RTP/JPEG bo‘lmasa (PT ≠ 26) — yuklama boshini beradi', () => {
    const raw = Buffer.from(makeStreamFrames(1, 100));
    // RTP ikkinchi baytining past 7 biti — yuklama turi (PT): H.264 uchun odatda 96.
    raw[4 + 9] = 0x60;

    const lines = describeStream(raw);

    expect(lines[2]).toContain('PT=96');
    expect(lines[3]).toMatch(/^RTP yuklama boshi: [0-9a-f ]+$/);
    expect(lines.join('\n')).not.toContain('RTP/JPEG');
  });

  it('kadr ichi «$» bilan boshlanmasa — shuni aytadi', () => {
    const lines = describeStream(wsFrame(Buffer.alloc(40, 0x41)));

    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      `Kadr ichi: «$» paketi emas (boshi: ${'41 '.repeat(23)}41)`,
    );
  });

  it('WebSocket bo‘lmagan oqim — boshini o‘n oltilikda ko‘rsatadi', () => {
    expect(describeStream(Buffer.from([0x16, 0x03, 0x01, 0x02, 0x00]))).toEqual(
      ['Oqim: WebSocket kadri emas (boshi: 16 03 01 02 00)'],
    );
  });

  it('juda qisqa kadrda xato bermaydi', () => {
    const lines = describeStream(wsFrame(Buffer.from([0x24, 0, 0, 0])));

    expect(lines[1]).toContain('«$» paketi emas');
  });
});
