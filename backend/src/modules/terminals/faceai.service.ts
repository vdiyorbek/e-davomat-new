import { Injectable, Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  measureClock,
  parseCameraEpoch,
  type CameraEpochUnit,
} from './faceai-clock.rules';
import {
  FaceAiConnectError,
  FaceAiStreamReplyError,
  FaceAiWrongPortError,
  getImage,
  probe,
  probeImage,
  request,
  type CameraTarget,
  type FaceAiReply,
  type ProbeResult,
} from './faceai.http';
import type { Terminal } from './terminal.entity';

// Transport yordamchilari alohida faylda; eski import yo‘llari buzilmasligi uchun qayta eksport qilinadi.
export {
  extractJsonBody,
  firstJsonObject,
  parseLenientJson,
} from './faceai.http';

export interface FaceAiPerson {
  /** Kamerada saqlanadigan ID. Biz PNFL'ni ishlatamiz (14 raqam). */
  faceId: string;
  name: string;
  /** JPEG fayl (≤256 KB). */
  photo: Buffer;
  /** 1 — erkak, 2 — ayol. */
  sex?: 1 | 2;
}

const TIMEOUT_MS = 10_000;
/** «Tirikmi» tekshiruvi tez bo‘lishi kerak: sog‘lom kamera bir necha yuz millisekundda javob beradi. */
const PING_TIMEOUT_MS = 5_000;
const DIAGNOSE_TIMEOUT_MS = 3_500;
/** Jonli efirdagi kadr: sahifa 8 soniyada javob kutadi, kadr undan oldin kelishi kerak. */
const SNAPSHOT_TIMEOUT_MS = 4_000;
/** Hujjat 2.16: kameradan joriy kadr (JPEG), parametrsiz GET. */
const SNAPSHOT_PATH = '/cgi-bin/snapshot.cgi';
/**
 * 80-portda ba'zi ulanishlar API serveriga emas, kameraning video oqimi serveriga tushadi (u so‘rovga qaramay darhol
 * WebSocket kadrlarini yuboradi, so‘rov bajarilmaydi). Bunday javob kelsa, yangi ulanishda shuncha marta qayta uriniladi.
 */
const STREAM_RETRIES = 5;
/**
 * Portdan hali JSON kelmagan bo‘lsa, «port noto‘g‘ri» deyishdan oldin ko‘proq sinaladi: aks holda server qayta
 * ishga tushgandan keyingi birinchi so‘rov (kamera hali tanilmagan) tasodifan ketma-ket oqimga tushib, to‘g‘ri portni
 * noto‘g‘ri deb belgilashi mumkin.
 */
const UNPROVEN_STREAM_RETRIES = 9;
const STREAM_RETRY_DELAY_MS = 150;
/** Qayta urinish kutishi shu urinish raqamigacha o‘sadi (undan keyin o‘zgarmaydi). */
const STREAM_RETRY_DELAY_STEPS = 3;
/**
 * «Port noto‘g‘ri» hukmi chiqarilgach, shuncha vaqt davomida shu portga bitta urinish qilinadi (har bir so‘rovga o‘n
 * marta emas): noto‘g‘ri sozlangan terminalning yuzlab shaxsi navbatni to‘sib qo‘ymaydi. JSON kelsa hukm bekor bo‘ladi.
 */
const WRONG_PORT_VERDICT_MS = 60_000;
/**
 * Kadr uchun qayta urinishlar. Oqimga tushish aniqlanishi bir necha millisekund (so‘rov kutib o‘tirilmaydi), shuning uchun
 * ko‘p urinish jonli efirni sekinlashtirmaydi; ular kartada tasodifiy «xato» chaqnashini deyarli yo‘qotadi
 * (oqim ehtimoli 40% bo‘lsa, 7 urinishda xato ≈ 0,16%).
 */
const SNAPSHOT_STREAM_RETRIES = 6;
/** Shu portdan JSON kelganiga shuncha vaqt o‘tmagan bo‘lsa — port to‘g‘ri, ikkilik javob vaqtinchalik hodisa. */
const API_SEEN_TTL_MS = 6 * 60 * 60 * 1000;
/** Oqim hodisalari statistikasi logga shuncha ms da bir marta yoziladi. */
const STREAM_LOG_INTERVAL_MS = 60_000;
/** Diagnostika: ketma-ket shuncha yengil so‘rov yuborib, nechtasi JSON, nechtasi video oqimi ekanini sanaydi. */
const STABILITY_ATTEMPTS = 8;
/**
 * Diagnostika: kadr so‘rovi jonli efirdagidek urinadi (oqimga tushsa — yangi ulanishda). Aks holda hisobot jonli efirdan
 * pessimistik chiqadi: kadr aslida olinayotgan bo‘lsa ham «video oqimi keldi» ko‘rinib qolardi.
 */
const SNAPSHOT_DIAG_ATTEMPTS = SNAPSHOT_STREAM_RETRIES + 1;
/** Diagnostika: JSON so‘rovi video oqimiga tushsa, ilovadagidek yangi ulanishda shuncha marta qayta uriniladi. */
const DIAGNOSE_STREAM_RETRIES = STREAM_RETRIES;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Hujjatdagi misolda `snapshot.cgi` portsiz (ya'ni standart veb port, 80) manzilda ochilgan, JSON API esa
 * (bizning kameralarda 8200) boshqa portda ishlaydi. Haqiqiy proshivkada kadr qaysi portda berilishi oldindan
 * noma'lum, shuning uchun ikkalasi ham sinaladi.
 */
const WEB_PORT = 80;
/** `/person/query/part`: bir sahifada ≤50 shaxs (hujjat). */
const LIST_PAGE_SIZE = 50;
const LIST_MAX_PAGES = 400;
const LIST_DEADLINE_MS = 45_000;
/** `/person/delete/part` bir so‘rovda nechta ID. */
const DELETE_CHUNK = 50;
/** `/person/record/query/time`: bir sahifada ≤100 yozuv (hujjat). */
const RECORD_PAGE_SIZE = 100;
const RECORD_TIMEOUT_MS = 30_000;
const RECORD_DEADLINE_MS = 40_000;

/** Kameradagi ID: PNFL oldiga harf qo‘yiladi (sof raqamli uzun ID ni ba'zi proshivkalar songa aylantiradi). */
export const toCameraFaceId = (pnfl: string): string => `P${pnfl}`;
export const fromCameraFaceId = (faceId: string): string =>
  faceId.replace(/^P/i, '');

/** Tizim yuklagan ID (`P`+14 raqam yoki eski, harfsiz 14 raqam) bo‘lsa PNFL, aks holda `null`. */
export function pnflFromCameraFaceId(faceId: string): string | null {
  return /^P?(\d{14})$/i.exec(faceId.trim())?.[1] ?? null;
}

/** Kameradagi bitta yozuv: ID aynan kamerada saqlangandek va ism. */
export interface FaceAiCameraPerson {
  faceId: string;
  name: string | null;
}

export interface FaceAiPersonList {
  /** Kamera o‘zi hisoblagan jami (`result`). */
  total: number;
  persons: FaceAiCameraPerson[];
  /** Hammasi o‘qildimi (vaqt yoki sahifa chegarasiga yetmadimi). */
  complete: boolean;
}

/** Kameraning kirish-chiqish yozuvi (`/person/record/query/*`). */
export interface FaceAiRecord {
  /** Kameradagi yozuv raqami (bo‘lmasa — null). */
  id: string | null;
  /** Kameradagi shaxs ID'si (`P`+PNFL; begona yuz uchun bo‘sh bo‘lishi mumkin). */
  faceId: string;
  /** Kamera yozgan mahalliy vaqt matni (`YYYY-MM-DD hh:mm:ss`, vaqt zonasi ko‘rsatilmaydi). */
  datetime: string;
  /** 1 — yuz bazadagi shaxs bilan mos; boshqa qiymatlar — karta/ID bilan tekshiruv. */
  recgType: number | null;
  name: string | null;
}

export interface FaceAiRecordList {
  /** Kamera o‘zi hisoblagan jami (ishonchsiz bo‘lsa ham qaytariladi). */
  total: number;
  records: FaceAiRecord[];
  /** Hammasi o‘qildimi (vaqt yoki sahifa chegarasiga yetmadimi). */
  complete: boolean;
}

export interface FaceAiDeleteOutcome {
  /** Kamera «o‘chirildi» deb tasdiqlagan ID'lar soni. */
  deleted: number;
  failed: Array<{ faceId: string; message: string }>;
}

/** Kamera soati (`/device/time/get`) va uni olgan paytdagi server soati. */
export interface FaceAiClock {
  /** Kamera soati (unix ms, UTC deb talqin qilingan). */
  cameraMs: number;
  /** Kamera yuborgan xom qiymat (tashxis uchun). */
  raw: string;
  unit: CameraEpochUnit;
  /** So‘rovning o‘rtasi — server soati (unix ms). */
  serverMs: number;
  roundTripMs: number;
  /** Kamera − server (ms). Musbat — kamera oldinda. */
  driftMs: number;
}

/** `/linmu/setup` dagi bitta rol (begona, oq ro‘yxat, qora ro‘yxat, VIP) uchun signal sozlamasi. */
export interface FaceAiRoleAlarm {
  /** 1 — o‘tishda rele ishlaydi (eshik/turniket). */
  sensorOut: number;
  /** 1 — ovozli xabar. */
  voiceOut: number;
  voiceIndex: number;
}

/** Yuzni tanish sozlamalari (hujjat 3.11). Raqamlar kamera qaytargandek: 1 — yoqilgan, 2 — o‘chirilgan. */
export interface FaceAiRecognitionSetup {
  livedetect: number | null;
  showface: number | null;
  checktemp: number | null;
  checkmask: number | null;
  checkhat: number | null;
  /** Tanish chegarasi (21…100). */
  frthreshold: number | null;
  faceMaxTemp: number | null;
  /** Birinchi 4 tasi: begona, oq ro‘yxat, qora ro‘yxat, VIP. */
  alarmOut: FaceAiRoleAlarm[];
}

const MAC_PATTERN = /^[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}$/i;

/** `00-1F-AA-02-BB-26` / `00:1f:aa:02:bb:26` → `00:1f:aa:02:bb:26`; MAC bo‘lmasa `null`. */
export function normalizeMac(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return MAC_PATTERN.test(text) ? text.toLowerCase().replace(/-/g, ':') : null;
}

const MAX_PHOTO_BYTES = 256 * 1024;

export interface FaceAiPingResult {
  /** Qaysi so‘rov javob berdi: MAC (yengil) yoki shaxslar soni (zaxira). */
  via: 'mac' | 'count';
  mac: string | null;
  personsOnCamera: number | null;
}

export interface FaceAiDiagnosticItem {
  key: string;
  method: 'GET' | 'POST';
  path: string;
  body: string;
  /** So‘rov yuborilgan port: JSON so‘rovlar — terminal porti, kadr (`snapshot`) — ulanish mumkin bo‘lgan har bir port. */
  port: number;
  probe: ProbeResult;
}

export interface FaceAiDiagnostics {
  host: string;
  port: number;
  startedAt: string;
  durationMs: number;
  /** Sozlangan va standart portlarda `GET /device/info/mac` natijasi. */
  ports: Array<{ port: number; configured: boolean; probe: ProbeResult }>;
  /** JSON javob bergan birinchi port (sozlangani ustuvor). */
  apiPort: number | null;
  /** Kadr (JPEG) kelgan birinchi port (sozlangani ustuvor): Jonli efir kadrni shundan oladi. */
  snapshotPort: number | null;
  items: FaceAiDiagnosticItem[];
}

/**
 * Form tanasi. Bo‘sh joy `+` emas `%20` bilan yuboriladi: kamera dekoderi `+` ni bo‘sh joyga aylantirmasligi mumkin
 * (vaqt maydonlari: `2026-12-05 00:00:00`). `%20` ni har qanday dekoder tushunadi.
 */
const formBody = (form: Record<string, string>): string =>
  new URLSearchParams(form).toString().replace(/\+/g, '%20');

/** Faqat-o‘qish so‘rovlari: hech narsani o‘zgartirmaydi. */
const DIAGNOSTIC_PROBES: Array<{
  key: string;
  method: 'GET' | 'POST';
  path: string;
  body: string;
}> = [
  { key: 'mac', method: 'GET', path: '/device/info/mac', body: '' },
  { key: 'macPost', method: 'POST', path: '/device/info/mac', body: '' },
  { key: 'countEmpty', method: 'POST', path: '/person/totalCount', body: '' },
  { key: 'countBody', method: 'POST', path: '/person/totalCount', body: 'a=1' },
  { key: 'faceCount', method: 'POST', path: '/person/face/count', body: '' },
  {
    key: 'persons',
    method: 'POST',
    path: '/person/query/part',
    body: 'index=0&count=3',
  },
  { key: 'time', method: 'POST', path: '/device/time/get', body: '' },
  {
    key: 'records',
    method: 'POST',
    path: '/person/record/query/part',
    body: 'index=0&count=2',
  },
  {
    // Voqealarni tiklash (backfill) aynan shu so‘rovdan foydalanadi: kamera uni qabul qilishini oldindan ko‘rsatadi.
    key: 'recordsTime',
    method: 'POST',
    path: '/person/record/query/time',
    body: formBody({
      start_time: '2000-01-01 00:00:00',
      end_time: '2037-12-31 23:59:59',
      page_index: '0',
      page_size: '2',
      page_count: '2',
      upload: '0',
    }),
  },
  { key: 'setup', method: 'POST', path: '/linmu/setup', body: '' },
];

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Noma’lum xatolik';

/** Diagnostika natijasi «kameraga umuman ulanib bo‘lmadi» ekanini bildiradimi. */
const cannotConnect = (probe: ProbeResult): boolean =>
  !!probe.error && /Kameraga ulanib bo‘lmadi/.test(probe.error);

/**
 * Hamma portda kadr olinmadi. Kamera HTTP javob qaytargan xato (masalan, «HTTP 404» yoki «rasm emas») video oqimidan,
 * video oqimi esa ulanish xatosidan foydaliroq: shu tartibda tanlaymiz.
 */
const snapshotFailure = (errors: unknown[]): unknown =>
  errors.find(
    (error) =>
      !(error instanceof FaceAiConnectError) &&
      !(error instanceof FaceAiStreamReplyError),
  ) ??
  errors.find((error) => !(error instanceof FaceAiConnectError)) ??
  errors[0];

/** Kamera ba’zan raqamni matn, ba’zan son qilib qaytaradi. */
const scalarText = (value: unknown): string =>
  typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : '';

const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/** `/linmu/setup` ning ortiqcha (javob) maydonlari: kameraga qaytarib yuborilmaydi. */
const SETUP_REPLY_KEYS = new Set(['result', 'success', 'msg', 'mac']);
/** Hujjat 3.11: `alarm_out` — 4 ta massiv (begona, oq ro‘yxat, qora ro‘yxat, VIP). */
const ALARM_ROLES = 4;

function toSetup(raw: Record<string, unknown>): FaceAiRecognitionSetup {
  const alarm = Array.isArray(raw.alarm_out) ? raw.alarm_out : [];
  return {
    livedetect: numberOrNull(raw.livedetect),
    showface: numberOrNull(raw.showface),
    checktemp: numberOrNull(raw.checktemp),
    checkmask: numberOrNull(raw.checkmask),
    checkhat: numberOrNull(raw.checkhat),
    frthreshold: numberOrNull(raw.frthreshold),
    faceMaxTemp: numberOrNull(raw.faceMaxTemp),
    alarmOut: alarm.slice(0, ALARM_ROLES).map((entry: unknown) => {
      const item =
        entry && typeof entry === 'object'
          ? (entry as Record<string, unknown>)
          : {};
      return {
        sensorOut: numberOrNull(item.sensor_out) ?? 0,
        voiceOut: numberOrNull(item.voice_out) ?? 0,
        voiceIndex: numberOrNull(item.voice_index) ?? 0,
      };
    }),
  };
}

/**
 * FaceAI yuz kamerasi (HTTP interfeys V4.6.5): autentifikatsiyasiz.
 * Kamera biz bilan VPN orqali bog‘langan, shuning uchun to‘g‘ridan-to‘g‘ri
 * `http://<host>:<port>` ga murojaat qilamiz.
 */
@Injectable()
export class FaceAiService {
  private readonly logger = new Logger(FaceAiService.name);

  /** Kameraning veb-interfeys porti (standart 80). Faqat sinovlarda boshqa portga almashtiriladi. */
  protected readonly webPort: number = WEB_PORT;

  /** Kadr qaysi portda berilganini eslab qoladi: `host:sozlangan port` → port. */
  private readonly snapshotPorts = new Map<string, number>();

  /** Qaysi `host:port` dan oxirgi marta JSON javob kelgan (port API porti ekanini isbotlaydi). */
  private readonly apiSeen = new Map<string, number>();

  /** `host:port` → «port noto‘g‘ri» hukmi chiqarilgan vaqt (JSON hech qachon kelmagan portlar uchun). */
  private readonly wrongPortVerdicts = new Map<string, number>();

  /** Video oqimiga tushgan so‘rovlar statistikasi (logga daqiqada bir marta yoziladi). */
  private readonly streamStats = new Map<
    string,
    { requests: number; hits: number; since: number }
  >();

  /** Qayta urinishlar orasidagi kutish (ms). Faqat sinovlarda qisqartiriladi. */
  protected readonly streamRetryDelayMs: number = STREAM_RETRY_DELAY_MS;

  private async call(
    terminal: CameraTarget,
    method: 'GET' | 'POST',
    path: string,
    body: string,
    timeoutMs: number,
  ): Promise<FaceAiReply> {
    const response = await this.send(terminal, method, path, body, timeoutMs);
    if (response.status !== null && response.status !== 200) {
      throw new Error(`Kamera HTTP ${response.status} javobini qaytardi`);
    }
    return response.data;
  }

  /**
   * `request()` + video oqimiga tushganda qayta urinish. Kameraning 80-portida API serveri va video oqimi serveri
   * birga ishlaydi, yangi ulanish ularga tasodifan taqsimlanadi. Oqim serveriga tushgan so‘rovni kamera umuman
   * bajarmaydi (u HTTP o‘qimaydi, faqat kadrlarni yuboradi), shuning uchun uni yangi ulanishda qayta yuborish xavfsiz.
   *
   * Hamma urinish ikkilik bo‘lsa: portdan JSON hech qachon kelmagan bo‘lsa — port noto‘g‘ri (`FaceAiWrongPortError`),
   * aks holda port to‘g‘ri, kamera vaqtincha oqim yuboryapti (`FaceAiStreamReplyError`, keyinroq qayta uriniladi).
   * JSON hech kelmagan portda avval ko‘proq urinib ko‘riladi; hukm chiqarilgach esa qisqa muddat bitta urinish qilinadi.
   */
  private async send(
    terminal: CameraTarget,
    method: 'GET' | 'POST',
    path: string,
    body: string,
    timeoutMs: number,
  ): ReturnType<typeof request> {
    const key = `${terminal.host}:${terminal.port}`;
    const retries = this.streamRetriesFor(key);
    let streamed: FaceAiWrongPortError | null = null;
    let hits = 0;
    try {
      for (let attempt = 0; attempt <= retries; attempt++) {
        if (attempt > 0) {
          await sleep(
            this.streamRetryDelayMs *
              Math.min(attempt, STREAM_RETRY_DELAY_STEPS),
          );
        }
        try {
          const response = await request(
            terminal,
            method,
            path,
            body,
            timeoutMs,
          );
          this.apiSeen.set(key, Date.now());
          this.wrongPortVerdicts.delete(key);
          return response;
        } catch (error: unknown) {
          if (!(error instanceof FaceAiWrongPortError)) throw error;
          streamed = error;
          hits++;
        }
      }
    } finally {
      this.noteStream(key, hits);
    }

    if (this.isApiProven(key)) {
      throw new FaceAiStreamReplyError(
        `Kamera ${key} ketma-ket ${hits} marta JSON o‘rniga video oqimi yubordi. Port to‘g‘ri (shu portdan avval ` +
          `JSON javob kelgan): kamera 80-portda API va video oqimini birga ishlatadi, ulanishlar tasodifan ` +
          `taqsimlanadi. Birozdan keyin qayta uriniladi.`,
        hits,
        streamed?.sample ?? '',
      );
    }
    // JSON hech qachon kelmagan port: noto‘g‘ri. Hukm eslab qolinadi (keyingi so‘rovlar tezroq to‘xtaydi).
    this.wrongPortVerdicts.set(key, Date.now());
    throw streamed ?? new Error('Kamera javobi olinmadi');
  }

  /** Portdan yaqinda JSON kelganmi, ya'ni port API porti ekani isbotlanganmi. */
  private isApiProven(key: string): boolean {
    const seen = this.apiSeen.get(key);
    return seen !== undefined && Date.now() - seen < API_SEEN_TTL_MS;
  }

  /** Oqimga tushgan so‘rovni shu portga nechta marta qayta yuborish mumkin. */
  private streamRetriesFor(key: string): number {
    if (this.isApiProven(key)) return STREAM_RETRIES;
    const verdictAt = this.wrongPortVerdicts.get(key);
    const recentVerdict =
      verdictAt !== undefined && Date.now() - verdictAt < WRONG_PORT_VERDICT_MS;
    return recentVerdict ? 0 : UNPROVEN_STREAM_RETRIES;
  }

  /** Video oqimiga tushgan so‘rovlar statistikasini yig‘adi; daqiqada bir marta logga yozadi. */
  private noteStream(key: string, hits: number): void {
    const now = Date.now();
    const stat = this.streamStats.get(key) ?? {
      requests: 0,
      hits: 0,
      since: now,
    };
    stat.requests++;
    stat.hits += hits;
    if (now - stat.since >= STREAM_LOG_INTERVAL_MS) {
      if (stat.hits > 0) {
        this.logger.warn(
          `FaceAI ${key}: oxirgi ${Math.round((now - stat.since) / 1000)} soniyada ${stat.requests} ta so‘rov ` +
            `uchun ${stat.hits} marta JSON o‘rniga video oqimi keldi (yangi ulanishda qayta urinildi)`,
        );
      }
      stat.requests = 0;
      stat.hits = 0;
      stat.since = now;
    }
    this.streamStats.set(key, stat);
  }

  private post(
    terminal: CameraTarget,
    path: string,
    form: Record<string, string> = {},
    timeoutMs = TIMEOUT_MS,
  ): Promise<FaceAiReply> {
    return this.call(terminal, 'POST', path, formBody(form), timeoutMs);
  }

  /** Kamera MAC manzili (hujjat 2.1: tanasiz GET). Yengil «tirikmi» tekshiruvi. */
  async getDeviceInfo(
    terminal: CameraTarget,
    timeoutMs = PING_TIMEOUT_MS,
  ): Promise<{ mac: string | null }> {
    const reply = await this.call(
      terminal,
      'GET',
      '/device/info/mac',
      '',
      timeoutMs,
    );
    if (reply.result !== undefined && Number(reply.result) !== 1) {
      throw new Error(reply.msg || 'Kamera MAC so‘rovini rad etdi');
    }
    const inner =
      reply.data && typeof reply.data === 'object'
        ? (reply.data as Record<string, unknown>)
        : {};
    return {
      mac:
        normalizeMac(inner.NET_MAC) ??
        normalizeMac(reply.mac) ??
        normalizeMac(inner.WLAN_MAC),
    };
  }

  /**
   * Kameraning joriy kadri (hujjat 2.16: `GET /cgi-bin/snapshot.cgi`, parametrsiz) — JPEG.
   * Jonli efir sahifasi shuni ketma-ket so‘raydi.
   *
   * Kadr terminalning (API) portida ham, kameraning veb portida (80) ham berilishi mumkin. Birinchi so‘rovda ikkalasi
   * birdan sinaladi (biri javob bermay osilib qolsa ham ikkinchisi kutmaydi), kadr kelgan port eslab qolinadi va keyingi
   * kadrlar to‘g‘ridan-to‘g‘ri shu portdan olinadi. Eslab qolingan port xato bersa, u unutiladi: keyingi so‘rov
   * portlarni qaytadan sinaydi (kamera qayta ishga tushgan yoki sozlamasi o‘zgargan bo‘lishi mumkin).
   */
  async snapshot(
    terminal: CameraTarget,
    timeoutMs = SNAPSHOT_TIMEOUT_MS,
  ): Promise<Buffer> {
    const { host } = terminal;
    const key = `${host}:${terminal.port}`;
    const remembered = this.snapshotPorts.get(key);

    if (remembered !== undefined) {
      try {
        return await this.snapshotFrom({ host, port: remembered }, timeoutMs);
      } catch (error: unknown) {
        // Video oqimi — vaqtinchalik hodisa: port to‘g‘ri, uni unutmaymiz.
        if (!(error instanceof FaceAiStreamReplyError)) {
          this.snapshotPorts.delete(key);
        }
        throw error;
      }
    }

    const ports = [...new Set([terminal.port, this.webPort])];
    try {
      const { port, image } = await Promise.any(
        ports.map(async (candidate) => ({
          port: candidate,
          image: await this.snapshotFrom({ host, port: candidate }, timeoutMs),
        })),
      );
      this.snapshotPorts.set(key, port);
      if (port !== terminal.port) {
        this.logger.log(
          `FaceAI kadri ${host}:${port} portidan olinmoqda (terminal porti ${terminal.port})`,
        );
      }
      return image;
    } catch (error: unknown) {
      throw error instanceof AggregateError
        ? snapshotFailure(error.errors as unknown[])
        : error;
    }
  }

  /**
   * Bitta portdan kadr. Kamera rasm o‘rniga video oqimini yuborsa (80-portda ulanishlar tasodifan shu serverga
   * tushadi), yangi ulanishda bir necha marta qayta uriniladi; boshqa xatolar (404, ulanish yo‘q …) darhol qaytariladi.
   */
  private async snapshotFrom(
    target: CameraTarget,
    timeoutMs: number,
  ): Promise<Buffer> {
    let streamed: FaceAiStreamReplyError | null = null;
    for (let attempt = 0; attempt <= SNAPSHOT_STREAM_RETRIES; attempt++) {
      if (attempt > 0) await sleep(this.streamRetryDelayMs);
      try {
        return await getImage(target, SNAPSHOT_PATH, timeoutMs);
      } catch (error: unknown) {
        if (!(error instanceof FaceAiStreamReplyError)) throw error;
        streamed = error;
      }
    }
    throw new FaceAiStreamReplyError(
      streamed?.message ?? 'Kamera kadr o‘rniga video oqimi yubordi',
      SNAPSHOT_STREAM_RETRIES + 1,
      streamed?.sample ?? '',
    );
  }

  /**
   * Kamera ishlayaptimi: avval yengil `GET /device/info/mac`, bo‘lmasa shaxslar soni.
   * Kameraga umuman ulanib bo‘lmasa (rad etildi/marshrut yo‘q/ulanish timeout) ikkinchi so‘rov yuborilmaydi.
   */
  async ping(terminal: CameraTarget): Promise<FaceAiPingResult> {
    try {
      const { mac } = await this.getDeviceInfo(terminal);
      return { via: 'mac', mac, personsOnCamera: null };
    } catch (macError: unknown) {
      if (macError instanceof FaceAiConnectError) throw macError;
      try {
        const total = await this.getTotalCount(terminal);
        return { via: 'count', mac: null, personsOnCamera: total };
      } catch (countError: unknown) {
        const first = errorText(macError);
        const second = errorText(countError);
        throw new Error(first === second ? first : `${first} | ${second}`);
      }
    }
  }

  /** Kamera ishlayaptimi va nechta shaxs saqlangan. */
  async getTotalCount(terminal: CameraTarget): Promise<number> {
    const reply = await this.post(terminal, '/person/totalCount');
    if (reply.result !== 1) {
      throw new Error(reply.msg || 'Kamera totalCount ni rad etdi');
    }
    const total = Number(reply.data);
    return Number.isFinite(total) ? total : 0;
  }

  /**
   * Kamera soati (hujjat 2.7: `POST /device/time/get`, tanasiz). Javobdagi `data` — unix vaqt:
   * hujjat matnida millisekund, misol javobda esa soniya deyilgan, shuning uchun xonalar soniga qarab taniladi.
   */
  async getClock(
    terminal: CameraTarget,
    timeoutMs = PING_TIMEOUT_MS,
  ): Promise<FaceAiClock> {
    const startedAt = Date.now();
    const reply = await this.post(terminal, '/device/time/get', {}, timeoutMs);
    const finishedAt = Date.now();
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || 'Kamera vaqtni berishni rad etdi');
    }

    const inner =
      reply.data && typeof reply.data === 'object'
        ? (reply.data as Record<string, unknown>)
        : {};
    const candidates = [
      reply.data,
      inner.dateTime,
      inner.time,
      inner.timestamp,
      reply.dateTime,
      reply.time,
    ];
    for (const candidate of candidates) {
      const parsed = parseCameraEpoch(candidate);
      if (!parsed) continue;
      return {
        ...measureClock(parsed, startedAt, finishedAt),
        raw: scalarText(candidate),
        unit: parsed.unit,
      };
    }
    throw new Error(
      `Kamera vaqti tushunarsiz formatda (data=${JSON.stringify(reply.data ?? null).slice(0, 80)})`,
    );
  }

  /**
   * Kamera soatini o‘rnatadi (hujjat 2.6: `POST /device/time/config`, `dateTime` — unix millisekund matni).
   * Kamera «qabul qildi» deb javob berishi yetarli emas: natijani `getClock` bilan qayta o‘qib tekshiring.
   */
  async setClock(terminal: CameraTarget, epochMs: number): Promise<void> {
    const reply = await this.post(terminal, '/device/time/config', {
      dateTime: String(Math.trunc(epochMs)),
    });
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || 'Kamera vaqtni o‘rnatishni rad etdi');
    }
  }

  /**
   * Faqat-o‘qish so‘rovlari to‘plamini yuborib, kamera nimaga javob berishini ko‘rsatadi:
   * qaysi port, GET/POST, tanasiz/tanali. Natijadagi shaxsiy ma'lumotlar yashiriladi.
   */
  async diagnose(terminal: Terminal): Promise<FaceAiDiagnostics> {
    const startedAt = Date.now();
    const candidates = [...new Set([terminal.port, 8200, this.webPort])];

    const ports: FaceAiDiagnostics['ports'] = [];
    for (const port of candidates) {
      ports.push({
        port,
        configured: port === terminal.port,
        probe: await this.probeThroughStream(
          { host: terminal.host, port },
          'GET',
          '/device/info/mac',
          '',
        ),
      });
    }
    const apiPort = ports.find((entry) => entry.probe.replied)?.port ?? null;

    const items: FaceAiDiagnosticItem[] = [];
    const first = ports.find((entry) => entry.configured)?.probe;
    // Sozlangan portga umuman ulanib bo‘lmasa (yoki qayta urinishlardan keyin ham faqat video oqimi kelsa), qolgan
    // JSON so‘rovlar ham xuddi shunday tugaydi: ularni takrorlab vaqt sarflamaymiz.
    if (first && !cannotConnect(first) && !first.stream) {
      for (const spec of DIAGNOSTIC_PROBES) {
        items.push({
          ...spec,
          port: terminal.port,
          probe: await this.probeThroughStream(
            { host: terminal.host, port: terminal.port },
            spec.method,
            spec.path,
            spec.body,
          ),
        });
      }
    }

    const reachable = ports.filter((entry) => !cannotConnect(entry.probe));

    // Barqarorlik: ketma-ket yengil so‘rovlarning nechtasi JSON, nechtasi video oqimi (portda ikki xizmat bo‘lsa
    // natija aralash chiqadi). Faqat sozlangan port uchun: sinxronizatsiya aynan shu portdan ishlaydi (kadr
    // portlari esa «Urinishlar» qatorida alohida ko‘rinadi).
    if (first && !cannotConnect(first)) {
      items.push(
        await this.probeStability({ host: terminal.host, port: terminal.port }),
      );
    }

    // Jonli efir kadri: rasm (JPEG) so‘rovi, shuning uchun JSON emas, alohida tekshiriladi. Kadr API portida ham,
    // veb portda ham berilishi mumkin: ulanish bo‘ladigan har bir portda (parallel) sinab ko‘riladi.
    const snapshots = await Promise.all(
      reachable.map(async ({ port }): Promise<FaceAiDiagnosticItem> => ({
        key: 'snapshot',
        method: 'GET',
        path: SNAPSHOT_PATH,
        body: '',
        port,
        probe: await this.probeSnapshot({ host: terminal.host, port }),
      })),
    );
    items.push(...snapshots);

    return {
      host: terminal.host,
      port: terminal.port,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      ports,
      apiPort,
      snapshotPort: snapshots.find((item) => item.probe.replied)?.port ?? null,
      items,
    };
  }

  /**
   * Diagnostika so‘rovi. Kamera JSON o‘rniga video oqimini yuborsa, ilova ham shunday qiladi: yangi ulanishda qayta
   * uriniladi. Aks holda har qatorda tasodifiy «oqim» chiqib, kamera ishlamayotgandek ko‘rinardi; ulanishlarning
   * xom taqsimoti esa «Barqarorlik» qatorida alohida ko‘rsatiladi.
   */
  private async probeThroughStream(
    target: CameraTarget,
    method: 'GET' | 'POST',
    path: string,
    body: string,
  ): Promise<ProbeResult> {
    let result = await probe(target, method, path, body, DIAGNOSE_TIMEOUT_MS);
    for (
      let retry = 0;
      retry < DIAGNOSE_STREAM_RETRIES && result.stream;
      retry++
    ) {
      await sleep(this.streamRetryDelayMs);
      result = await probe(target, method, path, body, DIAGNOSE_TIMEOUT_MS);
    }
    return result;
  }

  /**
   * Ketma-ket yengil so‘rovlar: nechtasi JSON, nechtasi video oqimi. Kameraning 80-portida API serveri va video oqimi
   * serveri bo‘lsa, ulanishlar ularga tasodifan taqsimlanadi va natija aralash chiqadi (masalan, 8 tadan 5 tasi JSON).
   */
  private async probeStability(
    target: CameraTarget,
  ): Promise<FaceAiDiagnosticItem> {
    const startedAt = Date.now();
    let attempts = 0;
    let json = 0;
    let stream = 0;
    let silent = 0;
    let sample: ProbeResult | null = null;
    while (attempts < STABILITY_ATTEMPTS && silent < 2) {
      attempts++;
      const result = await probe(
        target,
        'GET',
        '/device/info/mac',
        '',
        DIAGNOSE_TIMEOUT_MS,
      );
      if (result.replied) json++;
      else if (result.stream) {
        stream++;
        sample ??= result;
      } else silent++;
    }
    return {
      key: 'stability',
      method: 'GET',
      path: '/device/info/mac',
      body: '',
      port: target.port,
      probe: {
        replied: json > 0,
        status: null,
        result: json,
        success: json === attempts,
        rows: attempts,
        stream: stream > 0,
        ms: Date.now() - startedAt,
        bytes: 0,
        error:
          json === attempts
            ? null
            : `${attempts} ta so‘rovdan: JSON — ${json}, video oqimi — ${stream}, boshqa — ${attempts - json - stream}`,
        preview: sample ? `Oqim namunasi:\n${sample.preview}` : '',
      },
    };
  }

  /**
   * Kadr so‘rovi (diagnostika). Video oqimiga tushsa, bir necha marta qayta uriniladi; har urinish natijasi
   * `Urinishlar: oqim, HTTP 404 …` qatorida ko‘rsatiladi (80-portda ikki xizmat bo‘lsa, natijalar almashadi).
   */
  private async probeSnapshot(target: CameraTarget): Promise<ProbeResult> {
    const outcomes: string[] = [];
    let best: ProbeResult | null = null;
    for (let attempt = 0; attempt < SNAPSHOT_DIAG_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep(this.streamRetryDelayMs);
      const result = await probeImage(
        target,
        SNAPSHOT_PATH,
        DIAGNOSE_TIMEOUT_MS,
      );
      outcomes.push(
        result.replied
          ? 'rasm'
          : result.stream
            ? 'oqim'
            : result.status !== null
              ? `HTTP ${result.status}`
              : 'xato',
      );
      // Rasm — eng yaxshi; HTTP javobi (404 va h.k.) oqimdan ma'lumotliroq.
      if (!best || result.replied || (best.stream && !result.stream)) {
        best = result;
      }
      if (result.replied || !result.stream) break;
    }
    const final = best as ProbeResult;
    return {
      ...final,
      preview: `Urinishlar: ${outcomes.join(', ')}\n${final.preview}`,
    };
  }

  /** Bitta sahifa: `index` — hujjatga ko‘ra sahifa raqami (0 dan), ayrim proshivkalarda — siljish. */
  private async queryPersonsPage(
    terminal: CameraTarget,
    index: number,
  ): Promise<{ total: number; rows: FaceAiCameraPerson[] }> {
    const reply = await this.post(terminal, '/person/query/part', {
      index: String(index),
      count: String(LIST_PAGE_SIZE),
    });
    if (reply.success === false) {
      throw new Error(reply.msg || 'Kamera ro‘yxatni rad etdi');
    }
    const items = Array.isArray(reply.data)
      ? (reply.data as Array<{ faceId?: unknown; username?: unknown }>)
      : [];
    const rows: FaceAiCameraPerson[] = [];
    for (const item of items) {
      const faceId =
        typeof item?.faceId === 'string' || typeof item?.faceId === 'number'
          ? String(item.faceId)
          : '';
      if (faceId) {
        rows.push({
          faceId,
          name:
            typeof item.username === 'string' && item.username
              ? item.username
              : null,
        });
      }
    }
    const total = Number(reply.result);
    return { total: Number.isFinite(total) ? total : rows.length, rows };
  }

  /**
   * Sahifalab o‘qish: `index` sahifa raqami yoki siljish ekanini o‘zi aniqlaydi — ikkinchi so‘rov
   * birinchisining deyarli o‘zini qaytarsa, `index` siljish deb olinadi. Takroriy qatorlar `keyOf` bo‘yicha tashlanadi.
   * Kamera `result` ni jami o‘rniga boshqa ma’noda qaytarsa (jami qatorlardan kam bo‘lsa), u e’tiborga olinmaydi.
   */
  private async paginate<T>(options: {
    pageSize: number;
    deadlineMs: number;
    maxRows?: number;
    keyOf: (row: T) => string;
    fetchPage: (index: number) => Promise<{ total: number; rows: T[] }>;
  }): Promise<{ total: number; rows: T[]; complete: boolean }> {
    const deadline = Date.now() + options.deadlineMs;
    const seen = new Map<string, T>();
    let total = 0;
    let totalKnown = false;
    let exhausted = false;
    let index = 0;
    let offsetMode = false;

    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      if (Date.now() > deadline) break;
      const result = await options.fetchPage(index);
      total = result.total;
      totalKnown = total >= result.rows.length;

      let added = 0;
      let repeated = 0;
      for (const row of result.rows) {
        const key = options.keyOf(row);
        if (seen.has(key)) repeated++;
        else {
          seen.set(key, row);
          added++;
        }
      }

      if (totalKnown && seen.size >= total) break;
      if (added === 0) {
        exhausted = result.rows.length === 0;
        break;
      }
      // Kamera to‘la sahifadan kam qaytarsa (oxirgi sahifa) — yana so‘rash kerak emas.
      if (result.rows.length < options.pageSize) {
        exhausted = true;
        break;
      }
      if (options.maxRows !== undefined && seen.size >= options.maxRows) break;

      if (page === 1 && !offsetMode && repeated >= result.rows.length * 0.8) {
        // `index=1` deyarli xuddi `index=0` natijasini berdi: bu sahifa raqami emas, siljish.
        offsetMode = true;
      }
      index = offsetMode ? seen.size : index + 1;
    }

    return {
      total,
      rows: [...seen.values()],
      complete: totalKnown ? seen.size >= total : exhausted,
    };
  }

  /** Kameradagi hamma shaxslar (sahifalab). */
  async listPersons(
    terminal: CameraTarget,
    options: { deadlineMs?: number } = {},
  ): Promise<FaceAiPersonList> {
    const result = await this.paginate<FaceAiCameraPerson>({
      pageSize: LIST_PAGE_SIZE,
      deadlineMs: options.deadlineMs ?? LIST_DEADLINE_MS,
      keyOf: (row) => row.faceId,
      fetchPage: (index) => this.queryPersonsPage(terminal, index),
    });
    return {
      total: result.total,
      persons: result.rows,
      complete: result.complete,
    };
  }

  /** Bitta sahifa: `/person/record/query/time` (`page_index` 0 dan, `page_size` ≤ 100). */
  private async queryRecordsPage(
    terminal: CameraTarget,
    range: { start: string; end: string },
    index: number,
  ): Promise<{ total: number; rows: FaceAiRecord[] }> {
    const reply = await this.post(
      terminal,
      '/person/record/query/time',
      {
        start_time: range.start,
        end_time: range.end,
        page_index: String(index),
        page_size: String(RECORD_PAGE_SIZE),
        // Hujjat jadvalida `page_size`, misol rasmida `page_count` — ikkalasini yuboramiz.
        page_count: String(RECORD_PAGE_SIZE),
        // 0 — hamma yozuv (1 — serverga yuklanmaganlari). Rasm so‘ralmaydi: u kamerada «yuklandi» belgisini o‘zgartiradi.
        upload: '0',
      },
      RECORD_TIMEOUT_MS,
    );
    if (reply.success === false) {
      throw new Error(reply.msg || 'Kamera yozuvlar ro‘yxatini rad etdi');
    }
    const items = Array.isArray(reply.data)
      ? (reply.data as Array<Record<string, unknown>>)
      : [];
    const rows: FaceAiRecord[] = [];
    for (const item of items) {
      const faceId = scalarText(item?.faceId);
      const datetime = scalarText(item?.datetime);
      if (!faceId && !datetime) continue;
      const recgType = Number(item.recg_type);
      rows.push({
        id: scalarText(item.id) || null,
        faceId,
        datetime,
        recgType:
          item.recg_type === undefined || !Number.isFinite(recgType)
            ? null
            : recgType,
        name:
          typeof item.username === 'string' && item.username
            ? item.username
            : null,
      });
    }
    const total = Number(reply.result);
    return { total: Number.isFinite(total) ? total : rows.length, rows };
  }

  /**
   * Kamera yozuvlari (kirish-chiqish) berilgan vaqt oralig‘ida. `start`/`end` — kameraning o‘z mahalliy
   * vaqti (`YYYY-MM-DD hh:mm:ss`). Yozuvlar kameradan o‘chmaydi va «yuklandi» belgisi o‘zgarmaydi.
   */
  async listRecords(
    terminal: CameraTarget,
    range: { start: string; end: string },
    options: { deadlineMs?: number; maxRecords?: number } = {},
  ): Promise<FaceAiRecordList> {
    const result = await this.paginate<FaceAiRecord>({
      pageSize: RECORD_PAGE_SIZE,
      deadlineMs: options.deadlineMs ?? RECORD_DEADLINE_MS,
      maxRows: options.maxRecords,
      keyOf: (row) => row.id ?? `${row.faceId}|${row.datetime}`,
      fetchPage: (index) => this.queryRecordsPage(terminal, range, index),
    });
    return {
      total: result.total,
      records: result.rows,
      complete: result.complete,
    };
  }

  /**
   * Yuzni tanish sozlamalarini o‘qiydi (hujjat 3.11: `/linmu/setup` ga tanasiz POST). Javobda `success` bo‘lmaydi:
   * u to‘g‘ridan-to‘g‘ri sozlamalar obyekti. Kamera qaytargan to‘liq obyekt `raw` da (o‘zgartirib qaytarish uchun).
   */
  async getRecognitionSetup(
    terminal: CameraTarget,
  ): Promise<{ raw: Record<string, unknown>; setup: FaceAiRecognitionSetup }> {
    const reply = await this.post(terminal, '/linmu/setup');
    if (reply.success === false) {
      throw new Error(reply.msg || 'Kamera sozlamalarini berishni rad etdi');
    }
    if (!Array.isArray(reply.alarm_out) && reply.livedetect === undefined) {
      throw new Error(
        'Kamera /linmu/setup javobida sozlamalar topilmadi (alarm_out, livedetect)',
      );
    }
    return { raw: reply, setup: toSetup(reply) };
  }

  /**
   * Ovozli xabarni hamma rollar (begona, oq/qora ro‘yxat, VIP) uchun yoqadi yoki o‘chiradi. Rele (eshik) va boshqa
   * sozlamalarga tegmaydi: avval joriy sozlamalarni o‘qib, faqat `voice_out` ni o‘zgartirib, to‘liq qaytarib yozadi
   * (hujjatda tana — xom JSON, 4 ta `alarm_out` elementi bilan). Yozilgandan keyingi sozlamalarni qaytaradi.
   */
  async setVoice(
    terminal: CameraTarget,
    enabled: boolean,
  ): Promise<FaceAiRecognitionSetup> {
    const { raw } = await this.getRecognitionSetup(terminal);
    const alarm = Array.isArray(raw.alarm_out) ? raw.alarm_out : [];
    if (alarm.length === 0) {
      throw new Error(
        'Kamera alarm_out ro‘yxatini qaytarmadi: ovozni o‘zgartirib bo‘lmaydi',
      );
    }
    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!SETUP_REPLY_KEYS.has(key)) body[key] = value;
    }
    body.alarm_out = alarm.slice(0, ALARM_ROLES).map((entry: unknown) => ({
      ...(entry && typeof entry === 'object' ? entry : {}),
      voice_out: enabled ? 1 : 0,
    }));

    const reply = await this.call(
      terminal,
      'POST',
      '/linmu/setup',
      JSON.stringify(body),
      TIMEOUT_MS,
    );
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || 'Kamera sozlamani rad etdi');
    }
    return (await this.getRecognitionSetup(terminal)).setup;
  }

  private async configure(
    terminal: CameraTarget,
    path: string,
    form: Record<string, string>,
  ): Promise<void> {
    const reply = await this.post(terminal, path, form);
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || `Kamera ${path} ni rad etdi`);
    }
  }

  /** Push rasmi turi (hujjat 1.6): 0 — kamera olgan yuz rasmi, 2 — bazadagi (yuklangan) namuna rasm. */
  setUploadType(terminal: CameraTarget, type: 0 | 2): Promise<void> {
    return this.configure(terminal, '/linmu/server/uploadType', {
      type: String(type),
    });
  }

  /** Bir odamni qayta tanish oralig‘i, soniyada (hujjat 1.7). Kamera joriy qiymatni qaytarmaydi. */
  setRecognitionInterval(
    terminal: CameraTarget,
    seconds: number,
  ): Promise<void> {
    return this.configure(terminal, '/face/recg/interval', {
      interval: String(Math.trunc(seconds)),
    });
  }

  /** Tanish natijalari yuboriladigan manzil (hujjat 3.1). */
  setPushUrl(terminal: CameraTarget, url: string): Promise<void> {
    return this.configure(terminal, '/linmu/server/url', { url });
  }

  /** Heartbeat manzili va oralig‘i (hujjat 2.2); bo‘sh manzil heartbeat'ni o‘chiradi. */
  setHeartbeat(
    terminal: CameraTarget,
    url: string,
    seconds?: number,
  ): Promise<void> {
    return this.configure(terminal, '/device/heartBeat', {
      url,
      ...(seconds ? { second: String(Math.trunc(seconds)) } : {}),
    });
  }

  /**
   * Shaxsni qo‘shadi. Mavjud faceId bo‘lsa avval o‘chirib, qaytadan yozadi:
   * `/person/add2` takroriy ID'ni rad etishi mumkin.
   */
  async upsertPerson(terminal: Terminal, person: FaceAiPerson): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,36}$/.test(person.faceId)) {
      throw new Error('faceId noto‘g‘ri (≤36 belgi, lotin harf/raqam)');
    }
    if (person.photo.length > MAX_PHOTO_BYTES) {
      throw new Error('Rasm 256 KB dan katta');
    }

    const cameraId = toCameraFaceId(person.faceId);
    await this.post(terminal, '/person/delete', { faceId: cameraId });

    const body = {
      faceId: cameraId,
      username: person.name.slice(0, 32),
      // Har kuni, 00:00:00–23:59:59 (hujjat: valid_time_type=0).
      valid_time_type: 0,
      valid_start: 0,
      valid_end: 86399,
      sex: person.sex ?? 1,
      // 1 — oq ro‘yxat. recg_mode 1 — yuz bazasi bilan solishtirish.
      state: 1,
      recg_mode: 1,
      picture: person.photo.toString('base64'),
    };

    // Hujjat (1.1): Content-Type x-www-form-urlencoded, tana esa xom JSON
    // (Postman misoli) — aynan shunday yuboramiz.
    const reply = await this.call(
      terminal,
      'POST',
      '/person/add2',
      JSON.stringify(body),
      20_000,
    );
    if (reply?.result !== 1) {
      // Hujjat: result 8 — ma’lumot tahlil qilinmadi, 9 — kamera bazasiga qo‘shilmadi.
      const code = reply?.result;
      throw new Error(
        code === 8
          ? 'Kamera ma’lumotni tahlil qila olmadi (result=8)'
          : code === 9
            ? 'Kamera bazasiga qo‘shib bo‘lmadi (result=9): rasm sifati yoki xotira'
            : reply?.msg || `Kamera rad etdi (result=${String(code)})`,
      );
    }
  }

  private static accepted(reply: FaceAiReply): boolean {
    return (
      reply.success === true ||
      reply.success === 1 ||
      (reply.success === undefined && Number(reply.result) === 1)
    );
  }

  /** Bitta ID (kameradagi ko‘rinishida: `P…`) ni o‘chiradi. */
  async deleteByFaceId(
    terminal: CameraTarget,
    cameraFaceId: string,
  ): Promise<void> {
    const reply = await this.post(terminal, '/person/delete', {
      faceId: cameraFaceId,
    });
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || 'Kamera o‘chirishni rad etdi');
    }
  }

  /** PNFL bo‘yicha o‘chirish (kamerada `P`+PNFL). */
  deletePerson(terminal: CameraTarget, pnfl: string): Promise<void> {
    return this.deleteByFaceId(terminal, toCameraFaceId(pnfl));
  }

  /**
   * ID'lar ro‘yxatini `/person/delete/part` bilan bo‘lib-bo‘lib o‘chiradi (har bir ID natijasi alohida).
   * Kamera so‘rovni rad etsa, shu ID'lar bittalab o‘chiriladi. Kameraga ulanib bo‘lmasa — to‘xtaydi.
   * `beforeChunk` har bir paketdan oldin chaqiriladi (qulf hali egasidami — tekshirish uchun).
   */
  async deleteByFaceIds(
    terminal: CameraTarget,
    faceIds: string[],
    hooks: {
      beforeChunk?: () => Promise<void>;
      /** Tashqaridan berilsa, xato bilan to‘xtaganda ham shu vaqtgacha natija saqlanib qoladi. */
      outcome?: FaceAiDeleteOutcome;
    } = {},
  ): Promise<FaceAiDeleteOutcome> {
    const outcome = hooks.outcome ?? { deleted: 0, failed: [] };

    for (let i = 0; i < faceIds.length; i += DELETE_CHUNK) {
      await hooks.beforeChunk?.();
      const chunk = faceIds.slice(i, i + DELETE_CHUNK);

      const reply = await this.post(
        terminal,
        '/person/delete/part',
        { faceIdList: JSON.stringify(chunk.map((faceId) => ({ faceId }))) },
        30_000,
      );

      const items = Array.isArray(reply.data)
        ? (reply.data as Array<{
            faceId?: unknown;
            success?: unknown;
            msg?: unknown;
          }>)
        : [];
      if (items.length > 0) {
        const byId = new Map(items.map((item) => [String(item?.faceId), item]));
        for (const faceId of chunk) {
          const item = byId.get(faceId);
          if (item && (item.success === true || item.success === 1)) {
            outcome.deleted++;
          } else {
            outcome.failed.push({
              faceId,
              message:
                typeof item?.msg === 'string' && item.msg
                  ? item.msg
                  : 'Kamera o‘chirmadi',
            });
          }
        }
      } else if (FaceAiService.accepted(reply)) {
        outcome.deleted += chunk.length;
      } else {
        // Kamera `delete/part` ni qabul qilmadi: shu paketni bittalab o‘chirib ko‘ramiz.
        for (const faceId of chunk) {
          try {
            await this.deleteByFaceId(terminal, faceId);
            outcome.deleted++;
          } catch (error: unknown) {
            if (error instanceof FaceAiConnectError) throw error;
            outcome.failed.push({ faceId, message: errorText(error) });
          }
        }
      }
    }
    return outcome;
  }

  /** Kameradagi hamma shaxslarni o‘chiradi (`/person/delete/all`). */
  async deleteAll(terminal: CameraTarget): Promise<void> {
    const reply = await this.post(terminal, '/person/delete/all', {}, 60_000);
    if (!FaceAiService.accepted(reply)) {
      throw new Error(reply.msg || 'Kamera hammasini o‘chirishni rad etdi');
    }
  }

  /** Saqlangan rasmni diskdan o‘qiydi (`uploads/persons/<uuid>.jpg`). */
  async readPersonPhoto(photoUrl: string | null): Promise<Buffer | null> {
    const version = /\?v=([0-9a-f-]{36})$/.exec(photoUrl ?? '')?.[1];
    if (!version) return null;
    try {
      return await readFile(
        join(process.cwd(), 'uploads', 'persons', `${version}.jpg`),
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Rasm o‘qilmadi (${version}): ${error instanceof Error ? error.message : 'noma’lum'}`,
      );
      return null;
    }
  }
}
