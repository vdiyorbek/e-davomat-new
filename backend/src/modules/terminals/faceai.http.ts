import { connect } from 'node:net';

import { describeStream, hexHead } from './faceai-stream';
import type { Terminal } from './terminal.entity';

export { hexHead };

export type CameraTarget = Pick<Terminal, 'host' | 'port'>;

/** Kamera javobi: `result: 1` — muvaffaqiyat. */
export interface FaceAiReply {
  result?: number;
  success?: boolean | number;
  msg?: string;
  data?: unknown;
  mac?: unknown;
  [key: string]: unknown;
}

/**
 * Kamera javobi qat'iy HTTP tahlilchidan o‘tmaydi (`Parse Error: Expected HTTP/`):
 * holat satri yo‘q yoki sarlavha noto‘g‘ri bo‘lishi mumkin. Shuning uchun so‘rovni oddiy
 * TCP orqali yuboramiz va javobdan JSON tanani o‘zimiz ajratib olamiz.
 */
export function extractJsonBody(raw: Buffer): {
  status: number | null;
  body: string;
} {
  const text = raw.toString('utf8');
  const status = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(text)?.[1];
  return {
    status: status ? Number(status) : null,
    body: firstJsonObject(text),
  };
}

/**
 * Matndagi birinchi to‘liq `{…}` obyektni qaytaradi (qatorlar ichidagi qavslarni
 * hisobga olib). Oldidan/keyinidan chunk o‘lchamlari yoki boshqa obyekt kelsa ham ishlaydi.
 */
export function firstJsonObject(text: string): string {
  const start = text.indexOf('{');
  if (start < 0) return '';
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return '';
}

/**
 * Ba'zi kamera dasturlari qat'iy JSON bermaydi (qo‘shtirnoqsiz kalit, ortiqcha vergul,
 * bitta tirnoq, satr ichida boshqaruv belgilari). Avval oddiy tahlil, bo‘lmasa tuzatib urinadi.
 */
export function parseLenientJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // quyida tuzatamiz
  }
  let fixed = text
    .replace(/^\uFEFF/, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/,\s*([}\]])/g, '$1');
  if (!fixed.includes('"')) fixed = fixed.replace(/'/g, '"');
  fixed = fixed.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  return JSON.parse(fixed);
}

/** Xato xabari uchun javobning boshi (rasm base64 bo‘lishi mumkin — qisqartiramiz). */
export function snippet(raw: Buffer): string {
  return raw
    .toString('latin1')
    .replace(/[A-Za-z0-9+/=]{80,}/g, '…')

    .replace(/[^\x20-\x7e]/g, '.')
    .slice(0, 200);
}

/**
 * Javob matn emas, ikkilik oqimmi (WebSocket kadrlari, TLS yozuvlari va h.k.)? HTTP, JSON va HTML boshida
 * boshqaruv baytlarini (`\t \n \r` dan boshqa) bermaydi; ikkilik oqimda ular birinchi baytlardayoq uchraydi
 * (opkod, uzunlik maydoni). Birinchi bayt UTF-8 boshi bo‘la olmasa ham (WebSocket: `0x81`/`0x82`) ikkilik hisoblanadi.
 */
export function looksBinary(raw: Buffer): boolean {
  if (raw.length === 0) return false;
  const first = raw[0];
  if (first >= 0x80 && (first < 0xc2 || first > 0xf4)) return true;
  // HTTP sarlavhasi tugagach tana boshlanadi (rasm kabi ikkilik ma'lumot bo‘lishi mumkin): u javobni oqimga aylantirmaydi.
  const window = raw.subarray(0, 64);
  const headerEnds = [
    window.indexOf('\r\n\r\n'),
    window.indexOf('\n\n'),
  ].filter((at) => at >= 0);
  const end = headerEnds.length > 0 ? Math.min(...headerEnds) : window.length;
  for (let index = 0; index < end; index++) {
    const byte = raw[index];
    if (byte === 0x7f) return true;
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      return true;
    }
  }
  return false;
}

/**
 * Javob HTTP emas, kameraning video oqimimi? 80-portda bir xil ulanishlar tasodifan HTTP serveriga emas, video oqimi
 * serveriga tushadi: u so‘rovga qaramay darhol WebSocket kadrlarini (`82 7E …`, ichida RTP) yuboradi. Bunday ulanishda
 * kutishning foydasi yo‘q — so‘rov bajarilmaydi, yangi ulanishda qayta yuboriladi. JPEG boshi (`FF D8`) bundan
 * mustasno: ba'zi kameralar rasmni sarlavhasiz yuboradi.
 */
export function startsWithStream(first: Buffer | undefined): boolean {
  return !!first && first.length > 0 && first[0] !== 0xff && looksBinary(first);
}

/** Oqimni aniqlash uchun javobning shuncha birinchi baytiga qaraladi. */
const STREAM_PROBE_BYTES = 64;

/**
 * Diagnostikada ko‘rsatiladigan javob boshi: rasm (base64), PNFL va shaxsiy maydonlar
 * yashiriladi — natijani skrinshot/nusxa qilib yuborish xavfsiz bo‘lishi uchun.
 */
export function redactForDisplay(raw: Buffer, limit = 700): string {
  return (
    raw
      .toString('utf8')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ')
      .replace(/[A-Za-z0-9+/=]{80,}/g, '<base64>')
      .replace(/(?<!\d)\d{10}(\d{4})(?!\d)/g, '**********$1')
      .replace(
        /"(username|idcard|id_address|id_authority|birthday|nation|iccard|name|workid|workid_ex|department_name|info)"\s*:\s*"[^"]*"/gi,
        '"$1":"***"',
      )
      .trim()
      .slice(0, limit)
  );
}

/** Kameraga umuman yetib bo‘lmadi (qayta urinishning foydasi yo‘q): rad etilgan, marshrut yo‘q, ulanish timeout. */
export class FaceAiConnectError extends Error {}

/** FaceAI HTTP API porti (hujjat va yangi terminal formasidagi standart). */
export const FACEAI_API_PORT = 8200;

/**
 * Kamera javob berdi, lekin JSON o‘rniga ikkilik oqim keldi (masalan, veb-interfeysning WebSocket kadrlari `82 7E …`).
 * Bu bitta ulanishdagi javob: 80-portda kamera API va video oqimini birga ishlatadi, shuning uchun bitta ulanish
 * hali portning noto‘g‘riligini isbotlamaydi. `FaceAiService` yangi ulanishlarda qayta uriniladi va faqat portdan
 * JSON hech qachon kelmagan bo‘lsa shu xatoni (port noto‘g‘ri) qaytaradi; aks holda `FaceAiStreamReplyError`.
 */
export class FaceAiWrongPortError extends Error {
  constructor(
    readonly host: string,
    readonly port: number,
    readonly sample: string,
  ) {
    super(
      `Kamera ${host}:${port} portidan JSON o‘rniga ikkilik ma’lumot keldi (${sample}). ` +
        `Bu kameraning veb-interfeys/oqim porti, API porti emas: terminal sozlamasida ` +
        `FaceAI API portini (odatda ${FACEAI_API_PORT}) ko‘rsating.`,
    );
    this.name = 'FaceAiWrongPortError';
  }
}

/**
 * Kamera ketma-ket bir necha marta JSON (yoki rasm) o‘rniga video oqimi yubordi, lekin shu portda API avval javob
 * bergan: port to‘g‘ri. 80-portda API serveri va video oqimi serveri birga ishlaydi, ulanishlar ularga tasodifan
 * taqsimlanadi — keyinroq qayta urinish yordam beradi.
 */
export class FaceAiStreamReplyError extends Error {
  constructor(
    message: string,
    /** Nechta ulanishda ketma-ket shunday javob keldi. */
    readonly attempts: number,
    readonly sample: string,
  ) {
    super(message);
    this.name = 'FaceAiStreamReplyError';
  }
}

const CONNECT_CODES = new Set([
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
]);
const MAX_REPLY_BYTES = 5 * 1024 * 1024;

export interface Exchange {
  /** Kameradan kelgan xom baytlar (xato bo‘lsa ham qisman kelgani saqlanadi). */
  raw: Buffer;
  error: Error | null;
  ms: number;
}

/** Oxirgi bo‘sh bo‘lmagan bayt `}` mi (JSON obyekt tugashi mumkin). */
function endsWithBrace(chunk: Buffer): boolean {
  for (let i = chunk.length - 1; i >= 0; i--) {
    const byte = chunk[i];
    if (byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09)
      continue;
    return byte === 0x7d;
  }
  return false;
}

/** Javob to‘liq keldimi: ulanish yopilishini kutmasdan tugatish uchun. */
export type CompletenessCheck = (received: Buffer[], size: number) => boolean;

export interface ExchangeOptions {
  /** Standart: javobda to‘liq JSON obyekt bor. */
  isComplete?: CompletenessCheck;
  /** Javob hajmi chegarasi (bayt). */
  maxBytes?: number;
  /**
   * Kamera HTTP o‘rniga video oqimini yuborsa, undan shuncha bayt yig‘ilguncha kutiladi (diagnostika oqim tuzilmasini
   * ko‘rsatishi uchun). Standart 0: birinchi bo‘lakdayoq to‘xtaydi.
   */
  streamBytes?: number;
}

/** Oqim kelayotgan ulanishda yangi bo‘lak kelmasa, shuncha ms dan keyin yig‘ish tugaydi (`streamBytes` > 0 bo‘lsa). */
const STREAM_IDLE_MS = 250;
/** Diagnostikada oqim tuzilmasini ko‘rsatish uchun shuncha bayt yig‘iladi (bir necha WebSocket kadri). */
const DIAGNOSTIC_STREAM_BYTES = 40_000;
const STREAM_REPLY_REASON = 'Kamera JSON o‘rniga video oqimi yubordi';
const STREAM_IMAGE_REASON = 'Kamera kadr o‘rniga video oqimi yubordi';

/** Javob to‘liq JSON obyekt bo‘lsa — true (so‘nggi bo‘lak `}` bilan tugasa tekshiriladi). */
const jsonComplete: CompletenessCheck = (received) => {
  const last = received[received.length - 1];
  if (!last || !endsWithBrace(last)) return false;
  const { body: json } = extractJsonBody(Buffer.concat(received));
  if (!json) return false;
  try {
    parseLenientJson(json);
    return true;
  } catch {
    // To‘liq obyekt keldi, lekin JSON emas: ulanish yopilishini kutib, xabarda ko‘rsatamiz.
    return false;
  }
};

/**
 * Bitta so‘rov-javob almashinuvi (xom TCP). Hech qachon istisno tashlamaydi: xato `error`da,
 * kelgan baytlar `raw`da. Standartda javob to‘liq JSON bo‘lishi bilan ulanish yopilishini kutmasdan tugaydi.
 */
export function exchange(
  terminal: CameraTarget,
  method: 'GET' | 'POST',
  path: string,
  body: string,
  timeoutMs: number,
  options: ExchangeOptions = {},
): Promise<Exchange> {
  const isComplete = options.isComplete ?? jsonComplete;
  const maxBytes = options.maxBytes ?? MAX_REPLY_BYTES;
  const streamBytes = options.streamBytes ?? 0;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let idleTimer: NodeJS.Timeout | null = null;
    const payload = Buffer.from(body, 'utf8');
    const head =
      `${method} ${path} HTTP/1.1\r\n` +
      `Host: ${terminal.host}:${terminal.port}\r\n` +
      (method === 'POST'
        ? 'Content-Type: application/x-www-form-urlencoded\r\n' +
          `Content-Length: ${payload.length}\r\n`
        : '') +
      'Connection: close\r\n\r\n';
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    let stream = false;

    const socket = connect({ host: terminal.host, port: terminal.port });
    socket.setTimeout(timeoutMs);

    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
      if (idleTimer) clearTimeout(idleTimer);
      socket.destroy();
      resolve({
        raw: Buffer.concat(chunks),
        error,
        ms: Date.now() - startedAt,
      });
    };

    socket.on('connect', () =>
      socket.write(
        method === 'POST'
          ? Buffer.concat([Buffer.from(head), payload])
          : Buffer.from(head),
      ),
    );
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > maxBytes) return finish(new Error('Kamera javobi juda katta'));
      // Kamera HTTP o‘rniga video oqimini yubordi: kutishning foydasi yo‘q (qayta urinish yangi ulanishda).
      // Birinchi baytlar bir necha bo‘lakka bo‘linib kelishi mumkin: javob boshi yig‘ilguncha qayta tekshiriladi.
      if (!stream && size - chunk.length < STREAM_PROBE_BYTES) {
        stream = startsWithStream(
          Buffer.concat(chunks, Math.min(size, STREAM_PROBE_BYTES)),
        );
      }
      if (stream) {
        if (size >= streamBytes) return finish(null);
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finish(null), STREAM_IDLE_MS);
        return;
      }
      // Javob to‘liq kelgan bo‘lsa, ulanish yopilishini kutmaymiz.
      if (isComplete(chunks, size)) finish(null);
    });
    socket.on('end', () => finish(null));
    socket.on('close', () => finish(null));
    socket.on('timeout', () =>
      finish(
        socket.connecting
          ? new FaceAiConnectError(
              `Kameraga ulanib bo‘lmadi (ulanish timeout): ${terminal.host}:${terminal.port}`,
            )
          : new Error('Kamera javob bermadi (timeout)'),
      ),
    );
    socket.on('error', (error: NodeJS.ErrnoException) =>
      finish(
        CONNECT_CODES.has(error.code ?? '')
          ? new FaceAiConnectError(`Kameraga ulanib bo‘lmadi: ${error.message}`)
          : error,
      ),
    );
  });
}

/** Javobdan JSONni ajratadi; kamera hech narsa yubormasa/JSON bo‘lmasa tushunarli xato tashlaydi. */
export async function request(
  terminal: CameraTarget,
  method: 'GET' | 'POST',
  path: string,
  body: string,
  timeoutMs: number,
): Promise<{ status: number | null; data: FaceAiReply }> {
  const { raw, error } = await exchange(
    terminal,
    method,
    path,
    body,
    timeoutMs,
  );
  if (error) throw error;

  const { status, body: json } = extractJsonBody(raw);
  // Ikkilik oqim (JSON ichida `{`/`}` baytlari tasodifan uchrashi ham mumkin) — bu API porti emas.
  const wrongPort = () =>
    new FaceAiWrongPortError(
      terminal.host,
      terminal.port,
      snippet(raw).slice(0, 60),
    );
  if (!json) {
    const httpError = status !== null && status !== 200;
    if (!httpError && looksBinary(raw)) throw wrongPort();
    throw new Error(
      httpError
        ? `Kamera HTTP ${status} javobini qaytardi`
        : `Kamera javobida JSON topilmadi (${raw.length} bayt${raw.length ? `: ${snippet(raw)}` : ' — kamera hech narsa yubormadi'})`,
    );
  }
  try {
    return { status, data: parseLenientJson(json) as FaceAiReply };
  } catch {
    if (looksBinary(raw)) throw wrongPort();
    throw new Error(`Kamera javobi JSON emas: ${snippet(raw)}`);
  }
}

export interface ProbeResult {
  /** Kamera JSON javob qaytardimi. */
  replied: boolean;
  status: number | null;
  /**
   * Javobdagi `result`. Ko‘pchilik so‘rovlarda 1 — muvaffaqiyat, lekin ro‘yxat so‘rovlarida (`/person/query/part` va
   * h.k.) kameradagi jami son (hujjat 1.5): 1024 — «rad etdi» degani emas.
   */
  result: number | null;
  /** Javobdagi `success` (bo‘lmasa — null). `false` — kamera so‘rovni rad etgan. */
  success: boolean | null;
  /** Javobdagi `data` massivi uzunligi (massiv bo‘lmasa — null). */
  rows: number | null;
  /** Kamera HTTP o‘rniga video oqimini (WebSocket kadrlari) yubordi. */
  stream: boolean;
  ms: number;
  bytes: number;
  error: string | null;
  /** Javob boshi (shaxsiy ma'lumotlar yashirilgan). */
  preview: string;
}

/** `success` maydoni: kamera `true`/`false` yoki 1/0 yuboradi. */
function successOf(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return null;
}

/** Diagnostika uchun: istisno tashlamaydi, nima kelgan bo‘lsa shuni qaytaradi. */
export async function probe(
  terminal: CameraTarget,
  method: 'GET' | 'POST',
  path: string,
  body: string,
  timeoutMs: number,
): Promise<ProbeResult> {
  const { raw, error, ms } = await exchange(
    terminal,
    method,
    path,
    body,
    timeoutMs,
    { streamBytes: DIAGNOSTIC_STREAM_BYTES },
  );
  const stream = startsWithStream(raw);
  const { status, body: json } = stream
    ? { status: null, body: '' }
    : extractJsonBody(raw);
  let result: number | null = null;
  let success: boolean | null = null;
  let rows: number | null = null;
  let replied = false;
  if (json) {
    try {
      const parsed = parseLenientJson(json) as FaceAiReply;
      replied = true;
      result = Number.isFinite(Number(parsed.result))
        ? Number(parsed.result)
        : null;
      success = successOf(parsed.success);
      rows = Array.isArray(parsed.data) ? parsed.data.length : null;
    } catch {
      replied = false;
    }
  }
  return {
    replied,
    status,
    result,
    success,
    rows,
    stream,
    ms,
    bytes: raw.length,
    error: error ? error.message : stream ? STREAM_REPLY_REASON : null,
    preview: stream ? describeStream(raw).join('\n') : redactForDisplay(raw),
  };
}

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
/** Sarlavha shu bayt ichida tugaydi; undan keyin rasm baytlari boshlanadi. */
const MAX_HEAD_BYTES = 8192;
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_END = Buffer.from([0xff, 0xd9]);
/**
 * JPEG tuzilmasi o‘qilmasa (nostandart rasm), `FF D9` ni oxirgi shuncha bayt ichidan qidiramiz: ba'zi kameralar rasm
 * ortiga bo‘sh joy (xotira chegarasigacha to‘ldirish) yoki o‘z ma'lumotini qo‘shadi. Brauzer `FF D9` dan keyingi
 * baytlarni e’tiborsiz qoldiradi.
 */
const JPEG_END_WINDOW = 4096;
/** Rasm oldida shuncha baytgacha matnli sarlavha (masalan, multipart bo‘lagi sarlavhasi) bo‘lishi mumkin. */
const MAX_IMAGE_PREFIX = 1024;
const MIN_IMAGE_BYTES = 100;

export interface ImageHead {
  /** Holat satri bo‘lmasa — null (kamera ba'zan uni yubormaydi). */
  status: number | null;
  chunked: boolean;
  contentLength: number | null;
  /** Rasm baytlari boshlanadigan o‘rin (sarlavhasiz javobda — JPEG boshi). */
  bodyStart: number;
}

/**
 * Javob boshidagi sarlavhani o‘qiydi. Holat satri bo‘lmasa ham, rasm sarlavhasiz kelsa ham ishlaydi.
 * Sarlavha va JPEG hali kelmagan bo‘lsa — null.
 */
export function readImageHead(raw: Buffer): ImageHead | null {
  const window = raw.subarray(0, MAX_HEAD_BYTES);
  const end = window.indexOf('\r\n\r\n');
  const photo = window.indexOf(JPEG_START);
  if (photo >= 0 && (end < 0 || photo < end)) {
    return {
      status: null,
      chunked: false,
      contentLength: null,
      bodyStart: photo,
    };
  }
  if (end < 0) return null;

  const text = window.subarray(0, end).toString('latin1');
  const status = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(text)?.[1];
  const length = /^content-length:\s*(\d+)/im.exec(text)?.[1];
  return {
    status: status ? Number(status) : null,
    chunked: /^transfer-encoding:\s*chunked/im.test(text),
    contentLength: length === undefined ? null : Number(length),
    bodyStart: end + 4,
  };
}

/**
 * `Transfer-Encoding: chunked` tanasini oddiy baytlarga aylantiradi; oxirgi (0) bo‘lak kelmagan bo‘lsa — null.
 * `partial` bo‘lsa, oxirgi bo‘lak kelmagan taqdirda ham kelgan qismni qaytaradi (rasm to‘liq bo‘lsa, shu yetarli).
 */
export function decodeChunked(body: Buffer, partial = false): Buffer | null {
  const parts: Buffer[] = [];
  const unfinished = () => (partial ? Buffer.concat(parts) : null);
  let position = 0;
  while (position < body.length) {
    const lineEnd = body.indexOf('\r\n', position);
    if (lineEnd < 0) return unfinished();
    const size = Number.parseInt(
      body.subarray(position, lineEnd).toString('latin1').split(';')[0].trim(),
      16,
    );
    if (!Number.isFinite(size) || size < 0) return unfinished();
    position = lineEnd + 2;
    if (size === 0) return Buffer.concat(parts);
    if (position + size > body.length) {
      if (partial) parts.push(body.subarray(position));
      return unfinished();
    }
    parts.push(body.subarray(position, position + size));
    position += size + 2;
  }
  return unfinished();
}

export interface ImageReply {
  status: number | null;
  /** To‘liq JPEG kadr; bo‘lmasa `reason` sababni aytadi. */
  image: Buffer | null;
  reason: string | null;
  /** Kamera rasm o‘rniga video oqimini (WebSocket kadrlari) yubordi: yangi ulanishda qayta urinish mumkin. */
  stream?: boolean;
}

/** Oxirgi bo‘laklardagi so‘nggi baytlar (bo‘lak chegarasini kesib o‘tadi). */
function lastBytes(received: Buffer[], count: number): Buffer {
  return Buffer.concat(received.slice(-8)).subarray(-count);
}

/** So‘nggi kelgan bo‘lakda (oldingi bo‘lakning oxirgi baytini ham hisobga olib) `FF D9` bormi. */
function newJpegEnd(received: Buffer[]): boolean {
  const last = received[received.length - 1];
  const before = received.length > 1 ? received[received.length - 2] : null;
  return (
    before && before.length > 0
      ? Buffer.concat([before.subarray(-1), last])
      : last
  ).includes(JPEG_END);
}

/** Faqat bosiladigan ASCII belgilar va `\t \r \n` — matnli sarlavha. UTF-8 matnda `0xFF` bayti bo‘lmaydi. */
function isPlainText(bytes: Buffer): boolean {
  for (const byte of bytes) {
    if (byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
    if (byte < 0x20 || byte > 0x7e) return false;
  }
  return true;
}

/**
 * JPEG boshi (`FF D8 FF`) tana boshidanmi yoki undan oldin faqat matnli sarlavha (multipart bo‘lagi, takrorlangan
 * `Content-Type:` va h.k.) bormi. Ikkilik prefiks (masalan, WebSocket kadr sarlavhasi) rasmni buzadi — rad etiladi.
 * Topilmasa −1, aks holda JPEG boshlanadigan o‘rin.
 */
function findJpegStart(body: Buffer): number {
  const at = body.subarray(0, MAX_IMAGE_PREFIX).indexOf(JPEG_START);
  if (at <= 0) return at;
  return isPlainText(body.subarray(0, at)) ? at : -1;
}

/** Skan (entropiya bilan kodlangan) ma'lumotni keyingi haqiqiy markergacha o‘tkazadi; kelmagan bo‘lsa −1. */
function skipScan(buffer: Buffer, from: number): number {
  let position = from;
  for (;;) {
    const ff = buffer.indexOf(0xff, position);
    if (ff < 0 || ff + 1 >= buffer.length) return -1;
    const next = buffer[ff + 1];
    // `FF 00` — to‘ldirilgan bayt, `FF D0..D7` — restart belgisi: ikkalasi ham skan ichida.
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
      position = ff + 2;
    } else if (next === 0xff) {
      position = ff + 1;
    } else {
      return ff;
    }
  }
}

export interface JpegScan {
  /** Rasm tugagan o‘rin (EOI dan keyingi bayt). Rasm hali to‘liq kelmagan yoki tuzilma buzilgan bo‘lsa — null. */
  end: number | null;
  /** Tuzilma JPEG qoidalariga zid (marker o‘rnida boshqa bayt va h.k.): nostandart rasm yoki rasm emas. */
  broken: boolean;
}

/**
 * JPEG tuzilmasini (SOI → segmentlar → skan → EOI) bosib o‘tib, rasm tugaydigan o‘rinni (EOI dan keyingi bayt) topadi.
 * EOI dan keyingi baytlar (to‘ldiruvchi, qo‘shimcha ma'lumot) hisobga olinmaydi: Content-Length yo‘q, noto‘g‘ri yoki
 * oxirida ortiqcha baytlar bo‘lgan javobda ham rasmning o‘zi aniq ajratiladi. Uzilgan rasm (hatto ichida EXIF eskizining
 * `FF D9` si bo‘lsa ham) to‘liq deb hisoblanmaydi: `end` null, `broken` esa false (rasm shunchaki hali tugamagan).
 */
export function scanJpeg(buffer: Buffer, start = 0): JpegScan {
  const incomplete: JpegScan = { end: null, broken: false };
  const broken: JpegScan = { end: null, broken: true };
  let position = start + 2; // SOI (`FF D8`) dan keyin
  while (position + 1 < buffer.length) {
    if (buffer[position] !== 0xff) return broken; // marker kutilgan edi
    const marker = buffer[position + 1];
    if (marker === 0xff) {
      position++; // marker oldidagi to‘ldiruvchi `FF`
    } else if (marker === 0xd9) {
      return { end: position + 2, broken: false }; // EOI
    } else if (marker === 0x00) {
      return broken; // `FF 00` faqat skan ichida uchraydi
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      position += 2; // uzunliksiz markerlar
    } else {
      if (position + 3 >= buffer.length) return incomplete; // uzunlik maydoni kelmagan
      const segment = buffer.readUInt16BE(position + 2);
      if (segment < 2) return broken;
      position += 2 + segment;
      if (marker === 0xda) {
        position = skipScan(buffer, position); // SOS: undan keyin skan ma'lumoti
        if (position < 0) return incomplete;
      }
    }
  }
  return incomplete;
}

/** Rasm tugaydigan o‘rin (EOI dan keyingi bayt); to‘liq kelmagan yoki buzilgan bo‘lsa — null. */
export function jpegEnd(buffer: Buffer, start = 0): number | null {
  return scanJpeg(buffer, start).end;
}

/**
 * Rasm javobi to‘liq keldimi (ulanish yopilishini kutmasdan tugatish uchun). Har so‘rovga alohida yaratiladi:
 * sarlavhani bir marta o‘qib eslab qoladi. Rasm uchun JPEG tuzilmasi SOI dan EOI gacha to‘liq kelishi yetarli:
 * Content-Length yo‘q, noto‘g‘ri yoki oxirida ortiqcha baytlar bo‘lsa ham kutib o‘tirilmaydi.
 */
export function imageComplete(): CompletenessCheck {
  let head: ImageHead | null = null;
  return (received, size) => {
    head ??= readImageHead(Buffer.concat(received));
    if (!head) return false;

    if (
      head.chunked &&
      lastBytes(received, 5).toString('latin1') === '0\r\n\r\n'
    ) {
      return true;
    }
    if (head.status !== null && head.status !== 200) {
      // Xato javobi (404 va h.k.): tana to‘liq kelishi bilan; hajmi noma'lum bo‘lsa — ulanish yopilguncha.
      return (
        !head.chunked &&
        head.contentLength !== null &&
        size - head.bodyStart >= head.contentLength
      );
    }
    if (!newJpegEnd(received)) return false;
    const body = Buffer.concat(received).subarray(head.bodyStart);
    const payload = head.chunked
      ? (decodeChunked(body, true) ?? Buffer.alloc(0))
      : body;
    const start = findJpegStart(payload);
    return start >= 0 && jpegEnd(payload, start) !== null;
  };
}

/** Kamera javobidan JPEG kadrni ajratadi (to‘liq bo‘lmasa yoki rasm emas bo‘lsa — sabab bilan). */
export function extractImage(raw: Buffer): ImageReply {
  if (raw.length === 0) {
    return { status: null, image: null, reason: 'Kamera hech narsa yubormadi' };
  }
  if (startsWithStream(raw)) {
    return {
      status: null,
      image: null,
      reason: STREAM_IMAGE_REASON,
      stream: true,
    };
  }

  const head = readImageHead(raw);
  const status = head?.status ?? null;
  if (status !== null && status !== 200) {
    return {
      status,
      image: null,
      reason:
        status === 404
          ? 'Kamera kadr olishni qo‘llab-quvvatlamaydi (HTTP 404)'
          : status === 401
            ? 'Kamera kadr uchun login va parol so‘rayapti (HTTP 401)'
            : `Kamera HTTP ${status} javobini qaytardi`,
    };
  }

  const wire = head ? raw.subarray(head.bodyStart) : raw;
  // chunked: oxirgi (0) bo‘lak kelmasa ham kelgan qismi o‘qiladi — rasm to‘liq bo‘lsa shu yetarli.
  const chunkedDone = head?.chunked ? decodeChunked(wire) !== null : true;
  const body = head?.chunked
    ? (decodeChunked(wire, true) ?? Buffer.alloc(0))
    : wire;

  const start = findJpegStart(body);
  if (start < 0 || body.length - start < MIN_IMAGE_BYTES) {
    return {
      status,
      image: null,
      reason: `Kamera JPEG kadr qaytarmadi (${raw.length} bayt: ${snippet(raw)})`,
    };
  }

  // Asosiy tekshiruv — JPEG tuzilmasi: rasm SOI dan EOI gacha to‘liq bo‘lsa, undan keyingi baytlar tashlanadi.
  const scan = scanJpeg(body, start);
  if (scan.end !== null) {
    return { status, image: body.subarray(start, scan.end), reason: null };
  }
  // Tuzilma to‘g‘ri, lekin rasm hali tugamagan (uzilgan kadr): ichidagi eskiz `FF D9` si uni to‘liq qilmaydi.
  if (!scan.broken) {
    return { status, image: null, reason: 'Kamera kadri to‘liq kelmadi' };
  }

  // Tuzilma o‘qilmadi (nostandart JPEG bo‘lishi mumkin): HTTP to‘liq kelganini aytsa (Content-Length to‘lgan yoki
  // chunked tugagan) va `FF D9` oxirida bo‘lsa — qabul qilamiz.
  const image = body.subarray(start);
  const shortBody =
    head?.contentLength !== null &&
    head?.contentLength !== undefined &&
    !head.chunked &&
    body.length < head.contentLength;
  if (
    !shortBody &&
    chunkedDone &&
    image.subarray(-JPEG_END_WINDOW).includes(JPEG_END)
  ) {
    return { status, image, reason: null };
  }
  return { status, image: null, reason: 'Kamera kadri to‘liq kelmadi' };
}

interface ImageFetch {
  /** Kameradan kelgan xom baytlar. */
  raw: Buffer;
  error: Error | null;
  ms: number;
  reply: ImageReply;
}

/**
 * Rasm so‘rovi. Rasm to‘liq kelsa, ulanish xatosi bo‘lsa ham (masalan, timeout) qabul qilinadi;
 * hajm chegarasidan oshgan javob esa (xato bilan keladi) so‘nggi bo‘lagi rasm oxiri bo‘lsa ham qabul qilinmaydi.
 */
async function fetchImage(
  terminal: CameraTarget,
  path: string,
  timeoutMs: number,
  streamBytes = 0,
): Promise<ImageFetch> {
  const { raw, error, ms } = await exchange(
    terminal,
    'GET',
    path,
    '',
    timeoutMs,
    {
      isComplete: imageComplete(),
      maxBytes: MAX_IMAGE_BYTES,
      streamBytes,
    },
  );
  const reply: ImageReply =
    error && raw.length > MAX_IMAGE_BYTES
      ? { status: null, image: null, reason: error.message }
      : extractImage(raw);
  return { raw, error, ms, reply };
}

/**
 * Kameradan rasm (JPEG) oladi: `GET path`. Rasm kelmasa ulanish xatosini yoki javobdagi sababni
 * istisno qilib tashlaydi. Kamera rasm o‘rniga video oqimini yuborsa — `FaceAiStreamReplyError` (yangi ulanishda
 * qayta urinish mumkin).
 */
export async function getImage(
  terminal: CameraTarget,
  path: string,
  timeoutMs: number,
): Promise<Buffer> {
  const { raw, error, reply } = await fetchImage(terminal, path, timeoutMs);
  if (reply.image) return reply.image;
  if (reply.stream) {
    throw new FaceAiStreamReplyError(
      STREAM_IMAGE_REASON,
      1,
      snippet(raw).slice(0, 60),
    );
  }
  throw error ?? new Error(reply.reason ?? 'Kamera kadri olinmadi');
}

/**
 * Rasm kelmagan javobning tavsifi: boshi o‘n oltilik ko‘rinishda (format shundan aniqlanadi: `FF D8` — JPEG, `89 50` —
 * PNG, `42 4D` — BMP, `82 7E` — WebSocket kadri, `3C` — HTML) va matn ko‘rinishida (sarlavhalar ham shu yerda).
 * Video oqimi bo‘lsa — uning tuzilmasi (WebSocket kadrlari, `$` paketi, RTP maydonlari).
 */
function describeNonImage(raw: Buffer): string {
  if (raw.length === 0) return '';
  if (startsWithStream(raw)) {
    return [`Javob boshi (hex): ${hexHead(raw)}`, ...describeStream(raw)].join(
      '\n',
    );
  }
  const head = readImageHead(raw);
  return [
    `Javob boshi (hex): ${hexHead(raw)}`,
    head && head.bodyStart > 0 && head.bodyStart < raw.length
      ? `Tana boshi (hex): ${hexHead(raw.subarray(head.bodyStart))}`
      : '',
    redactForDisplay(raw.subarray(0, 4096)),
  ]
    .filter(Boolean)
    .join('\n');
}

/** Diagnostika uchun: istisno tashlamaydi. `replied` — to‘liq JPEG kadr keldi. */
export async function probeImage(
  terminal: CameraTarget,
  path: string,
  timeoutMs: number,
): Promise<ProbeResult> {
  const { raw, error, ms, reply } = await fetchImage(
    terminal,
    path,
    timeoutMs,
    DIAGNOSTIC_STREAM_BYTES,
  );
  return {
    replied: reply.image !== null,
    status: reply.status,
    result: null,
    success: null,
    rows: null,
    stream: reply.stream === true,
    ms,
    bytes: raw.length,
    error: reply.image ? null : (error?.message ?? reply.reason),
    preview: reply.image
      ? `JPEG kadr, ${reply.image.length} bayt`
      : describeNonImage(raw),
  };
}
