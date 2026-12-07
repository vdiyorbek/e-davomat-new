import { connect } from 'node:net';

import type { Terminal } from './terminal.entity';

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
  const end = Math.min(raw.length, 64);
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
 * Hech bir HTTP API bunday javob bermaydi: terminalda API porti o‘rniga boshqa port ko‘rsatilgan.
 * Qayta urinish foyda bermaydi — port tuzatilmaguncha har safar shunday bo‘ladi.
 */
export class FaceAiWrongPortError extends Error {
  constructor(
    readonly host: string,
    readonly port: number,
    sample: string,
  ) {
    super(
      `Kamera ${host}:${port} portidan JSON o‘rniga ikkilik ma’lumot keldi (${sample}). ` +
        `Bu kameraning veb-interfeys/oqim porti, API porti emas: terminal sozlamasida ` +
        `FaceAI API portini (odatda ${FACEAI_API_PORT}) ko‘rsating.`,
    );
    this.name = 'FaceAiWrongPortError';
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
}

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
  return new Promise((resolve) => {
    const startedAt = Date.now();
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

    const socket = connect({ host: terminal.host, port: terminal.port });
    socket.setTimeout(timeoutMs);

    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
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
  /** Javobdagi `result` (1 — muvaffaqiyat). */
  result: number | null;
  ms: number;
  bytes: number;
  error: string | null;
  /** Javob boshi (shaxsiy ma'lumotlar yashirilgan). */
  preview: string;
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
  );
  const { status, body: json } = extractJsonBody(raw);
  let result: number | null = null;
  let replied = false;
  if (json) {
    try {
      const parsed = parseLenientJson(json) as FaceAiReply;
      replied = true;
      result = Number.isFinite(Number(parsed.result))
        ? Number(parsed.result)
        : null;
    } catch {
      replied = false;
    }
  }
  return {
    replied,
    status,
    result,
    ms,
    bytes: raw.length,
    error: error ? error.message : null,
    preview: redactForDisplay(raw),
  };
}

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
/** Sarlavha shu bayt ichida tugaydi; undan keyin rasm baytlari boshlanadi. */
const MAX_HEAD_BYTES = 8192;
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_END = Buffer.from([0xff, 0xd9]);
/** JPEG oxiridagi `FF D9` ni shu oxirgi baytlar ichidan qidiramiz (ba'zi kameralar ortiga bo‘sh joy qo‘shadi). */
const JPEG_END_WINDOW = 64;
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

/** `Transfer-Encoding: chunked` tanasini oddiy baytlarga aylantiradi; oxirgi (0) bo‘lak kelmagan bo‘lsa — null. */
export function decodeChunked(body: Buffer): Buffer | null {
  const parts: Buffer[] = [];
  let position = 0;
  while (position < body.length) {
    const lineEnd = body.indexOf('\r\n', position);
    if (lineEnd < 0) return null;
    const size = Number.parseInt(
      body.subarray(position, lineEnd).toString('latin1').split(';')[0].trim(),
      16,
    );
    if (!Number.isFinite(size) || size < 0) return null;
    position = lineEnd + 2;
    if (size === 0) return Buffer.concat(parts);
    if (position + size > body.length) return null;
    parts.push(body.subarray(position, position + size));
    position += size + 2;
  }
  return null;
}

export interface ImageReply {
  status: number | null;
  /** To‘liq JPEG kadr; bo‘lmasa `reason` sababni aytadi. */
  image: Buffer | null;
  reason: string | null;
}

/** Oxirgi bo‘laklardagi so‘nggi baytlar (bo‘lak chegarasini kesib o‘tadi). */
function lastBytes(received: Buffer[], count: number): Buffer {
  return Buffer.concat(received.slice(-8)).subarray(-count);
}

function hasJpegEnd(received: Buffer[]): boolean {
  return lastBytes(received, JPEG_END_WINDOW).includes(JPEG_END);
}

/**
 * Rasm javobi to‘liq keldimi (ulanish yopilishini kutmasdan tugatish uchun). Har so‘rovga alohida yaratiladi:
 * sarlavhani bir marta o‘qib eslab qoladi. Hajmi noma'lum javob ulanish yopilguncha kutiladi.
 */
export function imageComplete(): CompletenessCheck {
  let head: ImageHead | null = null;
  return (received, size) => {
    head ??= readImageHead(Buffer.concat(received));
    if (!head) return false;

    if (head.chunked) {
      return lastBytes(received, 5).toString('latin1') === '0\r\n\r\n';
    }
    if (head.contentLength === null) return false;
    if (size - head.bodyStart < head.contentLength) return false;
    // Hajm to‘ldi. Rasm bo‘lsa JPEG oxiri ham kelgan bo‘lishi kerak (Content-Length noto‘g‘ri bo‘lsa kutamiz).
    return head.status !== null && head.status !== 200
      ? true
      : hasJpegEnd(received);
  };
}

/** Kamera javobidan JPEG kadrni ajratadi (to‘liq bo‘lmasa yoki rasm emas bo‘lsa — sabab bilan). */
export function extractImage(raw: Buffer): ImageReply {
  if (raw.length === 0) {
    return { status: null, image: null, reason: 'Kamera hech narsa yubormadi' };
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

  let body = head ? raw.subarray(head.bodyStart) : raw;
  if (head?.chunked) {
    const decoded = decodeChunked(body);
    if (!decoded) {
      return { status, image: null, reason: 'Kamera kadri to‘liq kelmadi' };
    }
    body = decoded;
  }

  const start = body.subarray(0, 64).indexOf(JPEG_START);
  if (start < 0 || body.length - start < MIN_IMAGE_BYTES) {
    return {
      status,
      image: null,
      reason: `Kamera JPEG kadr qaytarmadi (${raw.length} bayt: ${snippet(raw)})`,
    };
  }

  const image = body.subarray(start);
  const shortBody =
    head?.contentLength !== null &&
    head?.contentLength !== undefined &&
    !head.chunked &&
    image.length < head.contentLength;
  if (shortBody || !image.subarray(-JPEG_END_WINDOW).includes(JPEG_END)) {
    return { status, image: null, reason: 'Kamera kadri to‘liq kelmadi' };
  }
  return { status, image, reason: null };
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
 * istisno qilib tashlaydi.
 */
export async function getImage(
  terminal: CameraTarget,
  path: string,
  timeoutMs: number,
): Promise<Buffer> {
  const { error, reply } = await fetchImage(terminal, path, timeoutMs);
  if (reply.image) return reply.image;
  throw error ?? new Error(reply.reason ?? 'Kamera kadri olinmadi');
}

/** Diagnostika uchun: istisno tashlamaydi. `replied` — to‘liq JPEG kadr keldi. */
export async function probeImage(
  terminal: CameraTarget,
  path: string,
  timeoutMs: number,
): Promise<ProbeResult> {
  const { raw, error, ms, reply } = await fetchImage(terminal, path, timeoutMs);
  return {
    replied: reply.image !== null,
    status: reply.status,
    result: null,
    ms,
    bytes: raw.length,
    error: reply.image ? null : (error?.message ?? reply.reason),
    preview: reply.image
      ? `JPEG kadr, ${reply.image.length} bayt`
      : redactForDisplay(raw.subarray(0, 4096)),
  };
}
