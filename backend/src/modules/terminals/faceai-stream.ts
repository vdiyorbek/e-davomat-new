/**
 * Kameraning 80-portida ba'zi ulanishlar HTTP serveriga emas, video oqimi serveriga tushadi: u so‘rovga qaramay darhol
 * WebSocket ikkilik kadrlarini yuboradi. Haqiqiy kameradan olingan namunalar (`82 7E <uzunlik16> 24 … <uzunlik16> …`)
 * shuni ko‘rsatadi: kadr ichida `$` paketi (RTSP «interleaved» uslubi), uning ichida RTP.
 *
 * Bu fayl oqim tuzilmasini faqat TAHLIL qiladi (diagnostika uchun): hech narsani dekodlamaydi va hech narsani
 * taxmin qilib «tuzatmaydi». Taxmin qilingan joylar (`$` sarlavhasi 8 bayt, RTP undan keyin) tekshiruv bilan chiqariladi.
 */

/** Baytlar boshi o‘n oltilik ko‘rinishda: `48 54 54 50 …`. */
export function hexHead(bytes: Buffer, count = 24): string {
  return [...bytes.subarray(0, count)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join(' ');
}

export interface WsFrame {
  /** Kadr ma'lumoti (sarlavhadan keyin) boshlanadigan o‘rin. */
  start: number;
  opcode: number;
  length: number;
  /** Kadr to‘liq kelmagan (e‘lon qilingan uzunlik kelgan baytlardan katta). */
  truncated: boolean;
}

/**
 * Boshidan boshlab WebSocket kadrlarini ajratadi (server → mijoz kadrlari niqobsiz). Tuzilma WebSocketga mos
 * kelmasa yoki kadr to‘liq kelmagan bo‘lsa to‘xtaydi.
 */
export function parseWsFrames(raw: Buffer, limit = 12): WsFrame[] {
  const frames: WsFrame[] = [];
  let position = 0;
  while (frames.length < limit && position + 2 <= raw.length) {
    const first = raw[position];
    const second = raw[position + 1];
    // RSV1-3 yoqilgan yoki noma'lum opkod: bu WebSocket kadri emas.
    if ((first & 0x70) !== 0) break;
    const opcode = first & 0x0f;
    if (opcode > 0x0a || (opcode > 0x02 && opcode < 0x08)) break;

    let length = second & 0x7f;
    let header = 2;
    if (length === 126) {
      if (position + 4 > raw.length) break;
      length = raw.readUInt16BE(position + 2);
      header = 4;
    } else if (length === 127) {
      if (position + 10 > raw.length) break;
      if (raw.readUInt32BE(position + 2) !== 0) break;
      length = raw.readUInt32BE(position + 6);
      header = 10;
    }
    if ((second & 0x80) !== 0) header += 4;

    const start = position + header;
    const available = Math.max(0, raw.length - start);
    frames.push({ start, opcode, length, truncated: available < length });
    if (available < length) break;
    position = start + length;
  }
  return frames;
}

/**
 * Oqimning qisqa tavsifi: kadrlar, `$` paketi sarlavhasi, RTP maydonlari va (RTP/JPEG bo‘lsa) kadr o‘lchami.
 * Diagnostika natijasida ko‘rsatiladi: oqim formatini aniq bilish uchun.
 */
export function describeStream(raw: Buffer): string[] {
  const frames = parseWsFrames(raw);
  if (frames.length === 0) {
    return [`Oqim: WebSocket kadri emas (boshi: ${hexHead(raw, 16)})`];
  }

  const sizes = frames
    .map((frame) => `${frame.length}${frame.truncated ? '+' : ''}`)
    .join(', ');
  const lines = [
    `Oqim: WebSocket ikkilik kadrlari — ${frames.length} ta kadr (bayt: ${sizes}), kelgan ${raw.length} bayt`,
  ];

  const first = frames[0];
  const payload = raw.subarray(
    first.start,
    first.start + Math.min(first.length, raw.length - first.start),
  );
  if (payload.length < 28 || payload[0] !== 0x24) {
    lines.push(`Kadr ichi: «$» paketi emas (boshi: ${hexHead(payload, 24)})`);
    return lines;
  }

  const inner = payload.readUInt16BE(6);
  lines.push(
    `«$» paketi: sarlavha ${hexHead(payload.subarray(1, 6))}, uzunlik ${inner} ` +
      (inner === first.length - 8
        ? '(kadr − 8 ✓)'
        : `(kadr − 8 = ${first.length - 8} ✗)`),
  );

  const type = payload[9] & 0x7f;
  lines.push(
    `RTP: v=${payload[8] >> 6} PT=${type} marker=${payload[9] >> 7} ` +
      `seq=${payload.readUInt16BE(10)} ts=${payload.readUInt32BE(12)} ssrc=${payload
        .readUInt32BE(16)
        .toString(16)}`,
  );
  lines.push(
    type === 26
      ? `RTP/JPEG: offset=${payload.readUIntBE(21, 3)} type=${payload[24]} Q=${payload[25]} ` +
          `${payload[26] * 8}×${payload[27] * 8}`
      : `RTP yuklama boshi: ${hexHead(payload.subarray(20), 12)}`,
  );
  return lines;
}
