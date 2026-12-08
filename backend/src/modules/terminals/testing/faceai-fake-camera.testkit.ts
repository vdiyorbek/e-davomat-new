import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

import type { Terminal } from '../terminal.entity';

export interface FakePerson {
  faceId: string;
  username: string;
  /** `/person/add2` bilan yozilganda: jins (1 — erkak, 2 — ayol). */
  sex?: number;
  /** `/person/add2` bilan yozilganda: kamera olgan rasm (JPEG). */
  photo?: Buffer;
}

/** Kameradagi kirish-chiqish yozuvi (`datetime` — kameraning mahalliy vaqti). */
export interface FakeRecord {
  id: number;
  faceId: string;
  /** `YYYY-MM-DD hh:mm:ss`, vaqt zonasisiz. */
  datetime: string;
  recg_type?: number;
  username?: string;
}

/**
 * Sinov uchun JPEG: tuzilmasi to‘g‘ri (SOI → izoh segmentlari → SOS → skan → EOI), lekin rasm emas — faqat
 * to‘ldiruvchi (`0x11`, u `FF` bayti hosil qilmaydi, shuning uchun «oxiri» aniq). Boshi `FF D8 FF`, oxiri `FF D9`,
 * uzunligi `size` (kamida 18 bayt). Haqiqiy kameralar to‘g‘ri tuzilmali JPEG yuboradi: kadr tekshiruvi shuni yuradi.
 */
export function makeFakeJpeg(size = 2048): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  // SOS: uzunlik 8 (o‘zi ham kiradi) — 1 komponent, Ss=0, Se=63, Ah/Al=0.
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ]);
  const eoi = Buffer.from([0xff, 0xd9]);
  const minScan = 4;

  const segments: Buffer[] = [];
  let rest = Math.max(size - soi.length - sos.length - eoi.length - minScan, 0);
  while (rest >= 4) {
    // COM (izoh) segmenti: `FF FE <uzunlik> <ma'lumot>`; bitta segment ≤ 65535 bayt.
    const data = Math.min(rest - 4, 65_533);
    const segment = Buffer.alloc(4 + data, 0x11);
    segment[0] = 0xff;
    segment[1] = 0xfe;
    segment.writeUInt16BE(data + 2, 2);
    segments.push(segment);
    rest -= segment.length;
  }
  const scan = Buffer.alloc(minScan + rest, 0x11);
  return Buffer.concat([soi, ...segments, sos, scan, eoi]);
}

/**
 * Kameraning video oqimi (80-portda ba'zi ulanishlar shu serverga tushadi): haqiqiy namunalardagidek WebSocket ikkilik
 * kadrlari (`82 7E <uzunlik16>`), ichida `$` paketi (`24` + 5 bayt + uzunlik16 = kadr − 8) va RTP (`80 1A seq ts ssrc`),
 * RTP/JPEG yuklama sarlavhasi bilan (1920×1080, Q=255).
 */
export function makeStreamFrames(frames = 3, packet = 1200): Buffer {
  const parts: Buffer[] = [];
  for (let index = 0; index < frames; index++) {
    const rtp = Buffer.alloc(12);
    rtp[0] = 0x80;
    rtp[1] = 0x1a;
    rtp.writeUInt16BE(0x4700 + index, 2);
    rtp.writeUInt32BE(1_000_000 + index * 3000, 4);
    rtp.writeUInt32BE(0x3a010059, 8);
    const jpeg = Buffer.from([0, 0, 0, 0, 1, 255, 240, 135]);
    const inner = Buffer.concat([rtp, jpeg, Buffer.alloc(packet, 0x55)]);
    const dollar = Buffer.from([0x24, 0, 0, 0, 0, 0, 0, 0]);
    dollar.writeUInt16BE(inner.length, 6);
    const payload = Buffer.concat([dollar, inner]);
    const header = Buffer.from([0x82, 126, 0, 0]);
    header.writeUInt16BE(payload.length, 2);
    parts.push(header, payload);
  }
  return Buffer.concat(parts);
}

export interface FakeCameraOptions {
  /** `index` sahifa raqami emas, siljish (offset) sifatida ishlaydi. */
  offsetMode?: boolean;
  /** `/person/delete/part` ni rad etadi (`result: 0`). */
  rejectPartDelete?: boolean;
  /** `/person/record/query/time` javobidagi yozuvlar (vaqt bo‘yicha o‘sish tartibida bo‘lishi shart emas). */
  records?: FakeRecord[];
  /** `result` ga jami o‘rniga muvaffaqiyat kodini (1) yozadi: ba’zi proshivkalarda shunday bo‘lishi mumkin. */
  recordsResultIsOne?: boolean;
  /** `/person/record/query/time` ni rad etadi (`success: false`). */
  rejectRecords?: boolean;
  /** Kamera soatining haqiqiy vaqtdan farqi (ms); musbat — kamera oldinda. `/device/time/config` uni o‘zgartiradi. */
  clockOffsetMs?: number;
  /** `/device/time/get` qiymatining birligi: hujjat misolidagidek soniya (standart) yoki millisekund. */
  clockUnit?: 'seconds' | 'milliseconds';
  /** `/device/time/get` doim shuncha ms qo‘shib qaytaradi (get/set formatlari mos kelmaydigan proshivka). */
  clockGetBiasMs?: number;
  /** `/device/time/config` ni rad etadi (`success: false`). */
  rejectClockSet?: boolean;
  /** `/device/time/config` ga «ok» deydi, lekin soatni o‘zgartirmaydi. */
  ignoreClockSet?: boolean;
  /** `/device/time/get` ni rad etadi (`success: false`). */
  rejectClockGet?: boolean;
  /** Shu yo‘llarga `success: false` bilan javob beradi (sozlash so‘rovlari). */
  rejectPaths?: string[];
  /** `/linmu/setup` ga yozishga «ok» deydi, lekin hech narsani o‘zgartirmaydi. */
  ignoreSetupWrite?: boolean;
  /** `GET /cgi-bin/snapshot.cgi` javobi (JPEG). `null` — kamera kadr bermaydi (404). Standart: `makeFakeJpeg()`. */
  snapshot?: Buffer | null;
  /** Kadr `Content-Length`siz, bo‘laklab (chunked) yuboriladi. */
  snapshotChunked?: boolean;
  /** Barcha `/person/add2` so‘rovlariga shu `result` kodi bilan javob beradi (hujjat: 8 — tahlil qilinmadi, 9 — bazaga qo‘shilmadi). */
  rejectAdd?: 8 | 9;
  /** Faqat shu faceId'lar (kameradagi ko‘rinishi, `P…`) uchun `/person/add2` `result: 9` qaytaradi. */
  rejectAddFaceIds?: string[];
  /** Kamerada allaqachon bor faceId'ni qayta qo‘shishni rad etadi (`result: 9`): takroriy ID'ni qabul qilmaydigan proshivka. */
  rejectDuplicateAdd?: boolean;
  /** Har bir `/person/add2` javobidan oldin shuncha ms kutadi (sekin kamera). */
  addDelayMs?: number;
  /**
   * `true` qaytarsa, shu ulanish (1 dan boshlab raqamlanadi) HTTP serveriga emas, video oqimi serveriga tushadi:
   * so‘rovni bajarmaydi, darhol WebSocket kadrlarini yuboradi (80-portdagi haqiqiy holat).
   */
  streamHits?: (connection: number) => boolean;
  /** Oqim kelgan ulanishni yopmaydi (haqiqiy video oqimi tugamaydi). */
  streamKeepOpen?: boolean;
}

/** Kameradagi sozlamalar (hujjat 3.11 misolidagi boshlang‘ich qiymatlar). */
export interface FakeConfig {
  uploadType: number | null;
  interval: number | null;
  serverUrl: string | null;
  heartbeat: { url: string; second: number | null } | null;
  setup: {
    alarm_out: Array<{
      sensor_out: number;
      voice_out: number;
      voice_index: number;
    }>;
    livedetect: number;
    showface: number;
    checktemp: number;
    checkmask: number;
    checkhat: number;
    frthreshold: number;
    faceMaxTemp: number;
  };
}

export interface FakeCamera {
  terminal: Terminal;
  persons: Map<string, FakePerson>;
  /** Kameradagi yozuvlar (testda o‘zgartirsa bo‘ladi). */
  records: FakeRecord[];
  /** Kamera soati: haqiqiy vaqtdan farq (ms). */
  clock: { offsetMs: number };
  /** Kameradagi sozlamalar (testda tekshiriladi). */
  config: FakeConfig;
  /** Ulanishlar soni va shundan nechtasi video oqimiga tushgani. */
  connections: { total: number; streamed: number };
  /** Kelgan so‘rovlar (ketma-ketlikda). */
  calls: Array<{
    path: string;
    form: Record<string, string>;
    /** Kelgan tana (dekodlanmagan). */
    raw: string;
  }>;
  close: () => Promise<void>;
}

/**
 * Sinov uchun soxta FaceAI kamerasi: shaxslar xotirada, kamera hujjatidagi javob shakllari
 * (`data[].faceId`, `result` — jami, `delete/part` — har bir ID natijasi bilan).
 */
export async function startFakeCamera(
  initial: FakePerson[],
  options: FakeCameraOptions = {},
): Promise<FakeCamera> {
  const persons = new Map(initial.map((person) => [person.faceId, person]));
  const calls: FakeCamera['calls'] = [];
  const records: FakeRecord[] = [...(options.records ?? [])];
  const clock = { offsetMs: options.clockOffsetMs ?? 0 };
  const config: FakeConfig = {
    uploadType: null,
    interval: null,
    serverUrl: null,
    heartbeat: null,
    setup: {
      // Hujjat 3.11 misoli: 4 ta rol (begona, oq ro‘yxat, qora ro‘yxat, VIP) + qolgan bo‘sh elementlar.
      alarm_out: [
        { sensor_out: 0, voice_out: 1, voice_index: 1 },
        { sensor_out: 0, voice_out: 1, voice_index: 0 },
        { sensor_out: 0, voice_out: 1, voice_index: 1 },
        { sensor_out: 1, voice_out: 1, voice_index: 0 },
        ...Array.from({ length: 12 }, () => ({
          sensor_out: 0,
          voice_out: 0,
          voice_index: 0,
        })),
      ],
      livedetect: 2,
      showface: 2,
      checktemp: 0,
      checkmask: 2,
      checkhat: 2,
      frthreshold: 50,
      faceMaxTemp: 0,
    },
  };

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const path = req.url ?? '';
      const raw = Buffer.concat(chunks).toString('utf8');
      const form = Object.fromEntries(new URLSearchParams(raw));
      calls.push({ path, form, raw });

      const reply = (payload: Record<string, unknown>) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
      };
      const ok = { result: 1, success: true, msg: 'ok' };

      if (options.rejectPaths?.includes(path)) {
        return reply({ result: 0, success: false, msg: `rejected ${path}` });
      }

      switch (path) {
        case '/device/info/mac':
          return reply({
            ...ok,
            data: { NET_MAC: '00:1F:AA:00:11:22' },
            mac: '00:1f:aa:00:11:22',
          });
        case '/cgi-bin/snapshot.cgi': {
          const image =
            options.snapshot === undefined ? makeFakeJpeg() : options.snapshot;
          if (image === null) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'text/plain');
            return res.end('Not Found');
          }
          res.setHeader('Content-Type', 'image/jpeg');
          if (options.snapshotChunked) {
            const half = Math.floor(image.length / 2);
            res.write(image.subarray(0, half));
            res.write(image.subarray(half));
            return res.end();
          }
          return res.end(image);
        }
        case '/person/totalCount':
          return reply({ ...ok, data: String(persons.size) });
        case '/person/query/part': {
          const index = Number(form.index);
          const count = Number(form.count);
          if (!(index >= 0) || !(count > 0) || count > 50) {
            return reply({ result: 0, success: false, msg: 'bad params' });
          }
          const start = options.offsetMode ? index : index * count;
          return reply({
            data: [...persons.values()]
              .slice(start, start + count)
              .map((person) => ({
                faceId: person.faceId,
                username: person.username,
                valid_time_type: 0,
                state: 1,
              })),
            result: persons.size,
            success: true,
          });
        }
        case '/person/record/query/time': {
          if (options.rejectRecords) {
            return reply({ result: 0, success: false, msg: 'no access' });
          }
          const time = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
          const index = Number(form.page_index);
          const size = Number(form.page_size);
          if (
            !time.test(form.start_time ?? '') ||
            !time.test(form.end_time ?? '') ||
            !(index >= 0) ||
            !(size > 0) ||
            size > 100
          ) {
            return reply({ result: 0, success: false, msg: 'bad params' });
          }
          const inRange = records
            .filter(
              (record) =>
                record.datetime >= form.start_time &&
                record.datetime <= form.end_time,
            )
            .sort((a, b) => a.id - b.id);
          const start = options.offsetMode ? index : index * size;
          return reply({
            data: inRange.slice(start, start + size).map((record) => ({
              id: record.id,
              faceId: record.faceId,
              datetime: record.datetime,
              recg_type: record.recg_type ?? 1,
              username: record.username ?? 'Test',
            })),
            result: options.recordsResultIsOne ? 1 : inRange.length,
            success: true,
          });
        }
        case '/device/time/get': {
          if (options.rejectClockGet) {
            return reply({ result: 0, success: false, msg: 'no time' });
          }
          const now =
            Date.now() + clock.offsetMs + (options.clockGetBiasMs ?? 0);
          return reply({
            ...ok,
            data:
              options.clockUnit === 'milliseconds'
                ? String(now)
                : String(Math.floor(now / 1000)),
            mac: '00:1f:aa:00:11:22',
          });
        }
        case '/device/time/config': {
          if (options.rejectClockSet) {
            return reply({ result: 0, success: false, msg: 'time set failed' });
          }
          // Hujjat: `dateTime` — millisekundli unix vaqt matni (13 xona).
          if (!/^\d{13}$/.test(form.dateTime ?? '')) {
            return reply({ result: 0, success: false, msg: 'bad dateTime' });
          }
          if (!options.ignoreClockSet) {
            clock.offsetMs = Number(form.dateTime) - Date.now();
          }
          return reply({ ...ok, mac: '00:1f:aa:00:11:22' });
        }
        case '/linmu/setup': {
          // Tanasiz so‘rov — joriy sozlamalar (javobda success/result yo‘q); tana bo‘lsa — yozish (`result: 0, success: true`).
          if (raw.trim() === '') return reply({ ...config.setup });
          let body: Partial<FakeConfig['setup']>;
          try {
            body = JSON.parse(raw) as Partial<FakeConfig['setup']>;
          } catch {
            return reply({ result: 1, success: false, msg: 'bad json' });
          }
          if (
            body.alarm_out !== undefined &&
            (!Array.isArray(body.alarm_out) || body.alarm_out.length > 16)
          ) {
            return reply({ result: 1, success: false, msg: 'bad alarm_out' });
          }
          if (!options.ignoreSetupWrite) {
            const { alarm_out: alarm, ...rest } = body;
            Object.assign(config.setup, rest);
            if (alarm) {
              alarm.forEach((entry, index) => {
                config.setup.alarm_out[index] = entry;
              });
            }
          }
          return reply({
            result: 0,
            success: true,
            msg: 'ok',
            mac: '00:1f:aa:00:11:22',
          });
        }
        case '/linmu/server/uploadType': {
          if (form.type !== '0' && form.type !== '2') {
            return reply({ result: 0, success: false, msg: 'bad type' });
          }
          config.uploadType = Number(form.type);
          return reply(ok);
        }
        case '/face/recg/interval': {
          if (!/^\d+$/.test(form.interval ?? '')) {
            return reply({ result: 0, success: false, msg: 'bad interval' });
          }
          config.interval = Number(form.interval);
          return reply(ok);
        }
        case '/linmu/server/url': {
          if (!form.url) {
            return reply({ result: 0, success: false, msg: 'no url' });
          }
          config.serverUrl = form.url;
          return reply(ok);
        }
        case '/device/heartBeat': {
          if (form.url === undefined) {
            return reply({ result: 0, success: false, msg: 'no url' });
          }
          config.heartbeat = form.url
            ? {
                url: form.url,
                second: form.second ? Number(form.second) : null,
              }
            : null;
          return reply(ok);
        }
        case '/person/add2': {
          const answer = () => {
            // Hujjat 1.1: tana xom JSON (sarlavha x-www-form-urlencoded bo‘lsa ham).
            let body: Record<string, unknown>;
            try {
              body = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              return reply({ result: 8, success: false, msg: 'parse failed' });
            }
            const faceId = typeof body.faceId === 'string' ? body.faceId : '';
            const username =
              typeof body.username === 'string' ? body.username : '';
            if (!faceId || !username) {
              return reply({ result: 8, success: false, msg: 'no id/name' });
            }
            if (options.rejectAdd) {
              return reply({
                result: options.rejectAdd,
                success: false,
                msg: 'rejected',
              });
            }
            const picture =
              typeof body.picture === 'string'
                ? Buffer.from(body.picture, 'base64')
                : Buffer.alloc(0);
            const isJpeg =
              picture.length > 4 &&
              picture[0] === 0xff &&
              picture[1] === 0xd8 &&
              picture[picture.length - 2] === 0xff &&
              picture[picture.length - 1] === 0xd9;
            // Kamera `username` maydoni 32 bayt (hujjat), rasm — JPEG bo‘lishi shart.
            if (
              !isJpeg ||
              Buffer.byteLength(username, 'utf8') > 32 ||
              options.rejectAddFaceIds?.includes(faceId) ||
              (options.rejectDuplicateAdd && persons.has(faceId))
            ) {
              return reply({ result: 9, success: false, msg: 'not added' });
            }
            persons.set(faceId, {
              faceId,
              username,
              sex: Number(body.sex),
              photo: picture,
            });
            return reply(ok);
          };
          if (options.addDelayMs) {
            setTimeout(answer, options.addDelayMs);
            return;
          }
          return answer();
        }
        case '/person/delete':
          persons.delete(form.faceId);
          return reply(ok);
        case '/person/delete/part': {
          if (options.rejectPartDelete) {
            return reply({ result: 0, success: false, msg: 'unsupported' });
          }
          const list = JSON.parse(form.faceIdList) as Array<{ faceId: string }>;
          return reply({
            ...ok,
            data: list.map(({ faceId }) => {
              persons.delete(faceId);
              return { faceId, msg: 'deleted', success: true };
            }),
          });
        }
        case '/person/delete/all':
          persons.clear();
          return reply(ok);
        default:
          return reply({ result: 0, success: false, msg: `unknown ${path}` });
      }
    });
  });

  // Ulanishlar HTTP serveriga yoki (`streamHits` bo‘yicha) video oqimiga taqsimlanadi.
  const sockets = new Set<Socket>();
  const connections = { total: 0, streamed: 0 };
  const front = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    connections.total++;
    if (options.streamHits?.(connections.total)) {
      connections.streamed++;
      socket.on('error', () => undefined);
      socket.write(makeStreamFrames());
      if (!options.streamKeepOpen) socket.end();
      return;
    }
    server.emit('connection', socket);
  });
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));

  return {
    terminal: {
      id: 7,
      name: 'Test kamera',
      schoolId: 3,
      protocol: 'HTTP',
      host: '127.0.0.1',
      port: (front.address() as AddressInfo).port,
    } as Terminal,
    persons,
    records,
    clock,
    config,
    connections,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        front.close(() => resolve());
      }),
  };
}
