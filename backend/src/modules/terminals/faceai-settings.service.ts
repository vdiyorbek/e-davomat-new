import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { Repository } from 'typeorm';

import { withCameraErrors } from './faceai-http-errors';
import { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiConnectError } from './faceai.http';
import { FaceAiService, type FaceAiRecognitionSetup } from './faceai.service';
import { Terminal } from './terminal.entity';

/** Tavsiya etilgan qiymatlar (kamera interfeysida bunday sozlamani o‘qib bo‘lmaydi: faqat yozish mumkin). */
export const FACEAI_RECOMMENDED = {
  /** Push rasmi — kamera olgan yuz (hodisa dalili). 2 bo‘lsa, bazadagi namuna rasm yuboriladi. */
  uploadType: 0,
  /** Bir odam kamera oldida turib qolganda takroriy hodisalar yaratmasligi uchun. */
  recognitionIntervalSeconds: 10,
  /** Standart 5 s: yuzlab kamerada ortiqcha. Server 3 daqiqa signal kelmasa kamerani «uzilgan» deydi. */
  heartbeatSeconds: 30,
} as const;

/** Push manzili: `<http(s)://host[:port]>/api/faceai-push/<64 hex kalit>` (kalit yaratilganda qaytadi). */
export const FACEAI_PUSH_URL =
  /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?\/api\/faceai-push\/[0-9a-f]{64}$/;

export interface FaceAiSettingsInput {
  uploadType?: 0 | 2;
  recognitionIntervalSeconds?: number;
  voice?: 'on' | 'off';
  /** Kalitli push manzili. Kalit shu terminalning joriy kaliti bo‘lishi shart. */
  pushTokenUrl?: string;
  /** Berilsa, heartbeat ham shu manzilga shu oraliqda (soniya) yuboriladi. */
  heartbeatSeconds?: number;
}

export type FaceAiSettingKey =
  'uploadType' | 'interval' | 'voice' | 'pushUrl' | 'heartbeat';

export interface FaceAiSettingStep {
  key: FaceAiSettingKey;
  ok: boolean;
  message: string;
}

export interface FaceAiSettingsResult {
  terminalId: number;
  steps: FaceAiSettingStep[];
  /** Ovoz o‘zgartirilgan bo‘lsa — yozgandan keyin qayta o‘qilgan sozlamalar. */
  setup: FaceAiRecognitionSetup | null;
}

@Injectable()
export class FaceAiSettingsService {
  constructor(
    @InjectRepository(Terminal)
    private readonly terminals: Repository<Terminal>,
    private readonly faceAi: FaceAiService,
    private readonly faceAiSync: FaceAiSyncService,
  ) {}

  /** Kameraning joriy tanish sozlamalari (faqat o‘qiydi) va tavsiya etilgan qiymatlar. */
  async read(terminalId: number) {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);
    const { setup } = await withCameraErrors(() =>
      this.faceAi.getRecognitionSetup(terminal),
    );
    return { terminalId, setup, recommended: FACEAI_RECOMMENDED };
  }

  /** Manzildagi kalit shu terminalning joriy kaliti ekanini tekshiradi (boshqa/eski kalit kameraga yozilmasin). */
  private async assertCurrentToken(
    terminalId: number,
    url: string,
  ): Promise<void> {
    const token = url.slice(url.lastIndexOf('/') + 1);
    const row = await this.terminals
      .createQueryBuilder('terminal')
      .addSelect('terminal.pushTokenHash')
      .where('terminal.id = :id', { id: terminalId })
      .getOne();
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    if (!row?.pushTokenHash || row.pushTokenHash !== hash) {
      throw new ConflictException({
        code: 'PUSH_TOKEN_MISMATCH',
        message:
          'Manzildagi kalit shu terminalning joriy kaliti emas. Yangi kalit yarating va shu manzilni qo‘llang',
      });
    }
  }

  /**
   * Tanlangan sozlamalarni kameraga yozadi. Har bir sozlama alohida (biri xato bersa, qolganlari bajariladi),
   * faqat kameraga ulanib bo‘lmasa qolganlari urinilmaydi. Rele (eshik) sozlamalariga tegilmaydi.
   */
  async apply(
    terminalId: number,
    input: FaceAiSettingsInput,
  ): Promise<FaceAiSettingsResult> {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);

    const wantsAny =
      input.uploadType !== undefined ||
      input.recognitionIntervalSeconds !== undefined ||
      input.voice !== undefined ||
      input.pushTokenUrl !== undefined;
    if (!wantsAny) {
      throw new BadRequestException('Qo‘llash uchun sozlama tanlanmagan');
    }
    if (input.heartbeatSeconds !== undefined && !input.pushTokenUrl) {
      throw new BadRequestException(
        'Heartbeat manzili uchun kalitli push manzili kerak',
      );
    }
    if (input.pushTokenUrl) {
      await this.assertCurrentToken(terminalId, input.pushTokenUrl);
    }

    const result: FaceAiSettingsResult = {
      terminalId,
      steps: [],
      setup: null,
    };
    let connectError: string | null = null;

    const run = async (
      key: FaceAiSettingKey,
      action: () => Promise<string>,
    ): Promise<void> => {
      if (connectError !== null) {
        result.steps.push({ key, ok: false, message: connectError });
        return;
      }
      try {
        result.steps.push({ key, ok: true, message: await action() });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : 'Noma’lum xatolik';
        if (error instanceof FaceAiConnectError) connectError = message;
        result.steps.push({ key, ok: false, message });
      }
    };

    const { uploadType, recognitionIntervalSeconds, voice, pushTokenUrl } =
      input;

    if (uploadType !== undefined) {
      await run('uploadType', async () => {
        await this.faceAi.setUploadType(terminal, uploadType);
        return 'Qo‘llandi';
      });
    }
    if (recognitionIntervalSeconds !== undefined) {
      await run('interval', async () => {
        await this.faceAi.setRecognitionInterval(
          terminal,
          recognitionIntervalSeconds,
        );
        return 'Qo‘llandi';
      });
    }
    if (voice !== undefined) {
      await run('voice', async () => {
        const expected = voice === 'on' ? 1 : 0;
        const setup = await this.faceAi.setVoice(terminal, voice === 'on');
        result.setup = setup;
        if (
          setup.alarmOut.length === 0 ||
          setup.alarmOut.some((role) => role.voiceOut !== expected)
        ) {
          throw new Error(
            'Kamera «qabul qildi» dedi, lekin qayta o‘qilganda ovoz sozlamasi o‘zgarmagan',
          );
        }
        return 'Qo‘llandi va qayta o‘qib tasdiqlandi';
      });
    }
    if (pushTokenUrl !== undefined) {
      await run('pushUrl', async () => {
        await this.faceAi.setPushUrl(terminal, pushTokenUrl);
        return 'Qo‘llandi';
      });
      if (input.heartbeatSeconds !== undefined) {
        const seconds = input.heartbeatSeconds;
        await run('heartbeat', async () => {
          await this.faceAi.setHeartbeat(terminal, pushTokenUrl, seconds);
          return 'Qo‘llandi';
        });
      }
    }

    return result;
  }
}
