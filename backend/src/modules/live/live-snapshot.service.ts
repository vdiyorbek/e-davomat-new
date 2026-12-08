import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import axios from 'axios';

import { TerminalBrand } from '../terminals/enums/terminal-brand.enum';
import { FaceAiService } from '../terminals/faceai.service';
import {
  FaceAiConnectError,
  FaceAiStreamReplyError,
} from '../terminals/faceai.http';
import {
  DIGEST_REJECTED_MESSAGE,
  digestRequest,
} from '../terminals/helpers/digest-auth';
import { TerminalCryptoService } from '../terminals/terminal-crypto.service';
import type { Terminal } from '../terminals/terminal.entity';

const SNAPSHOT_PATH = '/ISAPI/Streaming/channels/101/picture';
const CACHE_MS = 400;
/** FaceAI kamerasi kuchsiz protsessorli: kadrlar siyrakroq (~2 kadr/s) olinadi. */
const FACEAI_CACHE_MS = 500;
const MAX_PARALLEL = 50;
const CONNECT_FAILED = 'Terminal kamerasiga ulanib bo‘lmadi';
/** `faceai.http` `extractImage`: kamera javob berdi, lekin JPEG kadr emas. */
const NOT_IMAGE_REPLY = /^Kamera JPEG kadr qaytarmadi/;
const NOT_IMAGE_MESSAGE = 'Kamera kadr o‘rniga rasm bo‘lmagan javob qaytardi';
/** Bir terminal va bir sabab uchun logga shuncha vaqtda ko‘pi bilan bitta yozuv (sahifa soniyasiga ~3 marta so‘raydi). */
const LOG_EVERY_MS = 60_000;

export interface SnapshotFailure {
  /** Qisqa kod (logda). */
  code: string;
  /** Sahifada ko‘rsatiladigan sabab: kamera manzili (VPN IP) va parol bo‘lmaydi. */
  message: string;
}

const TLS_CODE =
  /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_[A-Z_]+|ERR_TLS_[A-Z_]+|ERR_SSL_[A-Z_]+|EPROTO)$/;

/**
 * Hikvision kadri olinmaganda sababni tushunarli matnga aylantiradi. Avval barcha xatolar bitta «ulanib bo‘lmadi»
 * bo‘lib ketardi: parol rad etilgani, timeout, VPN uzilishi va HTTPS xatosini ajratib bo‘lmasdi.
 * Kamera manzili (VPN IP) va parol matnga kirmaydi.
 */
export function describeSnapshotFailure(error: unknown): SnapshotFailure {
  const code =
    error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;

  switch (code) {
    case 'ECONNABORTED':
    case 'ETIMEDOUT':
      return {
        code: 'TIMEOUT',
        message: 'Terminal javob bermadi (vaqt tugadi)',
      };
    case 'ECONNREFUSED':
      return {
        code: 'REFUSED',
        message:
          'Terminal ulanishni rad etdi: port noto‘g‘ri yoki terminal o‘chiq',
      };
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'EADDRNOTAVAIL':
      return {
        code: 'UNREACHABLE',
        message:
          'Terminalga tarmoq orqali yetib bo‘lmadi: VPN yoki marshrutni tekshiring',
      };
    case 'ECONNRESET':
    case 'EPIPE':
      return { code: 'RESET', message: 'Terminal ulanishni uzib yubordi' };
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return {
        code: 'DNS',
        message: 'Terminal manzili topilmadi: host nomini tekshiring',
      };
  }
  if (code && TLS_CODE.test(code)) {
    return {
      code: 'TLS',
      message:
        'Terminalning HTTPS ulanishi o‘rnatilmadi (sertifikat yoki protokol): HTTP bilan sinab ko‘ring',
    };
  }
  if (code?.startsWith('HPE_')) {
    return {
      code: 'NOT_HTTP',
      message: 'Terminal HTTP javob bermadi: port noto‘g‘ri bo‘lishi mumkin',
    };
  }

  // Bizning o‘z xabarlarimiz (parol rad etilgan, Digest, parolni ochib bo‘lmadi): manzil bo‘lmasa o‘zi ko‘rsatiladi.
  const message = error instanceof Error ? error.message : '';
  if (
    /^(Terminal\S*|Digest) /.test(message) &&
    !/\d{1,3}(?:\.\d{1,3}){3}/.test(message)
  ) {
    return {
      code: message.startsWith(DIGEST_REJECTED_MESSAGE) ? 'AUTH' : 'TERMINAL',
      message,
    };
  }
  return { code: 'UNKNOWN', message: CONNECT_FAILED };
}

interface CacheEntry {
  at: number;
  image: Promise<Buffer>;
}

/**
 * Terminal kamerasidan JPEG kadr. Brauzer RTSP'ni ko‘rsata olmaydi,
 * shuning uchun sahifa kadrlarni ketma-ket so‘raydi (≈3 kadr/s).
 * Bir terminalni bir nechta kishi ko‘rsa ham, terminalga 400 ms da
 * ko‘pi bilan bitta so‘rov ketadi (FaceAI kamerasiga — 500 ms da).
 *
 * Hikvision: ISAPI `/Streaming/channels/101/picture` (Digest). FaceAI: `/cgi-bin/snapshot.cgi`.
 */
@Injectable()
export class LiveSnapshotService {
  private readonly logger = new Logger(LiveSnapshotService.name);
  private readonly cache = new Map<number, CacheEntry>();
  /** `terminal:sabab` → oxirgi marta logga yozilgan vaqt. */
  private readonly logged = new Map<string, number>();
  private active = 0;

  constructor(
    private readonly crypto: TerminalCryptoService,
    private readonly faceAi: FaceAiService,
  ) {}

  snapshot(
    terminal: Terminal & { passwordEncrypted: string },
  ): Promise<Buffer> {
    const faceAi = terminal.brand === TerminalBrand.FACEAI;
    const cached = this.cache.get(terminal.id);
    if (
      cached &&
      Date.now() - cached.at < (faceAi ? FACEAI_CACHE_MS : CACHE_MS)
    ) {
      return cached.image;
    }

    if (this.active >= MAX_PARALLEL) {
      throw new ServiceUnavailableException('Kamera so‘rovlari juda ko‘p');
    }

    const image = faceAi ? this.fetchFaceAi(terminal) : this.fetch(terminal);
    this.cache.set(terminal.id, { at: Date.now(), image });
    image.catch(() => this.cache.delete(terminal.id));

    if (this.cache.size > 1000) {
      for (const [id, entry] of this.cache) {
        if (Date.now() - entry.at > 10_000) this.cache.delete(id);
      }
    }
    return image;
  }

  /** Kadr olinmaganda sababni logga yozadi (terminal va sabab bo‘yicha daqiqasiga bir marta). */
  private report(
    terminal: Pick<Terminal, 'id' | 'name'>,
    failure: SnapshotFailure,
    error: unknown,
  ): void {
    const key = `${terminal.id}:${failure.code}`;
    const now = Date.now();
    if (now - (this.logged.get(key) ?? 0) < LOG_EVERY_MS) return;
    this.logged.set(key, now);
    if (this.logged.size > 1000) {
      for (const [entry, at] of this.logged) {
        if (now - at > 10 * LOG_EVERY_MS) this.logged.delete(entry);
      }
    }
    const raw = error instanceof Error ? error.message : String(error);
    this.logger.warn(
      `Jonli efir kadri olinmadi: terminal=${terminal.id} (${terminal.name ?? '?'}), ` +
        `sabab=${failure.code}: ${raw.slice(0, 300)}`,
    );
  }

  private async fetchFaceAi(terminal: Terminal): Promise<Buffer> {
    this.active++;
    try {
      return await this.faceAi.snapshot(terminal);
    } catch (error: unknown) {
      // Ulanish xatosida kamera manzili (VPN IP) maktab adminiga ko‘rsatilmaydi.
      const connect = error instanceof FaceAiConnectError;
      // Kamera javob berdi, lekin rasm o‘rniga boshqa narsa (veb-sahifa va h.k.) yubordi: sahifaga sarlavhalar to‘kilmaydi,
      // to‘liq javob boshi server logida va terminal diagnostikasida.
      const notImage =
        error instanceof Error && NOT_IMAGE_REPLY.test(error.message);
      const message = notImage
        ? NOT_IMAGE_MESSAGE
        : connect || !(error instanceof Error) || !error.message
          ? CONNECT_FAILED
          : error.message;
      // Kamera bir necha marta ketma-ket rasm o‘rniga video oqimi yubordi (80-portda ikki xizmat): keyingi so‘rovda
      // yana urinadi, sahifada qisqa sabab yetarli.
      const stream = error instanceof FaceAiStreamReplyError;
      this.report(
        terminal,
        {
          code: connect
            ? 'CONNECT'
            : stream
              ? 'STREAM'
              : notImage
                ? 'NOT_IMAGE'
                : 'FACEAI',
          message,
        },
        error,
      );
      throw new BadGatewayException(message);
    } finally {
      this.active--;
    }
  }

  private async fetch(
    terminal: Terminal & { passwordEncrypted: string },
  ): Promise<Buffer> {
    this.active++;
    try {
      const host = terminal.host.includes(':')
        ? `[${terminal.host}]`
        : terminal.host;
      const url = `${terminal.protocol.toLowerCase()}://${host}:${terminal.port}${SNAPSHOT_PATH}`;
      const password = this.crypto.decrypt(terminal.passwordEncrypted);

      const request = (authorization?: string) =>
        axios.get<ArrayBuffer>(url, {
          responseType: 'arraybuffer',
          timeout: 5000,
          maxRedirects: 0,
          maxContentLength: 3 * 1024 * 1024,
          proxy: false,
          headers: {
            Accept: 'image/jpeg',
            ...(authorization ? { Authorization: authorization } : {}),
          },
          validateStatus: () => true,
        });

      const response = await digestRequest(
        terminal,
        password,
        'GET',
        SNAPSHOT_PATH,
        request,
      );

      if (response.status !== 200) {
        throw new BadGatewayException(
          response.status === 404
            ? 'Terminal kamera kadrini qo‘llab-quvvatlamaydi'
            : response.status === 401 || response.status === 403
              ? DIGEST_REJECTED_MESSAGE
              : `Kamera so‘rovi HTTP ${response.status} bilan tugadi`,
        );
      }

      const buffer = Buffer.from(response.data);
      if (buffer.length < 100 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
        throw new BadGatewayException('Terminal JPEG kadr qaytarmadi');
      }
      return buffer;
    } catch (error: unknown) {
      if (error instanceof BadGatewayException) {
        this.report(
          terminal,
          { code: 'RESPONSE', message: error.message },
          error,
        );
        throw error;
      }
      const failure = describeSnapshotFailure(error);
      this.report(terminal, failure, error);
      throw new BadGatewayException(failure.message);
    } finally {
      this.active--;
    }
  }
}
