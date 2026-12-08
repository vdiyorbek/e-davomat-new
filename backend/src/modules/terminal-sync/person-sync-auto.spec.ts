jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  InjectQueue: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { UnrecoverableError } from 'bullmq';

import { TerminalBrand } from '../terminals/enums/terminal-brand.enum';
import { UserRole } from '../users/enums/user-role.enum';
import { PersonSyncBatchItemStatus } from './person-sync-batch-item.entity';
import { PersonSyncProcessor } from './person-sync.processor';

interface TerminalRow {
  id: number;
  brand: TerminalBrand;
  isActive: boolean;
  archivedAt: Date | null;
  autoPersonSync: boolean;
}

function build(
  options: {
    enabled?: boolean;
    terminal?: Partial<TerminalRow> | null;
    hikvisionResult?: Record<string, unknown>;
    syncError?: Error;
  } = {},
) {
  const terminal: TerminalRow | null =
    options.terminal === null
      ? null
      : {
          id: 7,
          brand: TerminalBrand.FACEAI,
          isActive: true,
          archivedAt: null,
          autoPersonSync: true,
          ...options.terminal,
        };

  const history = {
    markRunning: jest.fn(() => Promise.resolve()),
    markFinished: jest.fn(() => Promise.resolve()),
    isCancelled: jest.fn(() => Promise.resolve(false)),
  };

  const syncPerson = jest.fn(() => {
    if (options.syncError) return Promise.reject(options.syncError);
    return Promise.resolve(
      options.hikvisionResult ?? { action: 'CREATED', status: 'VERIFIED' },
    );
  });

  const faceAiSyncPerson = jest.fn(() => Promise.resolve('SYNCED'));

  const usersFindOneBy = jest.fn(() => Promise.resolve(null));

  const dispatcher = { kick: jest.fn() };

  const settings = {
    getBool: jest.fn((key: string) =>
      key === 'autoPersonSyncEnabled' ? (options.enabled ?? true) : false,
    ),
    getInt: () => 3,
  };

  const processor = new PersonSyncProcessor(
    { syncPerson } as never,
    { syncPerson: faceAiSyncPerson } as never,
    {} as never,
    { findOne: jest.fn(() => Promise.resolve(terminal)) } as never,
    {
      run: jest.fn(
        async (_terminalId: number, action: () => Promise<unknown>) => ({
          acquired: true,
          result: await action(),
        }),
      ),
    } as never,
    { findOneBy: usersFindOneBy } as never,
    history as never,
    dispatcher as never,
    {} as never,
    {} as never,
    settings as never,
  );

  return {
    processor,
    history,
    syncPerson,
    faceAiSyncPerson,
    usersFindOneBy,
    dispatcher,
    settings,
  };
}

function job(data: Record<string, unknown>) {
  return {
    name: 'sync-person',
    data: { terminalId: 7, personId: 55, historyItemId: 'h1', ...data },
    attemptsMade: 0,
    opts: { attempts: 3 },
  };
}

describe('Terminalga yuklash: avto-yuklash vazifalari', () => {
  describe('Hikvision', () => {
    const hikvision = { brand: TerminalBrand.HIKVISION };

    it('so‘rovchisiz AVTO vazifa tizim foydalanuvchisi nomidan ishlaydi (foydalanuvchi bazadan qidirilmaydi)', async () => {
      const { processor, syncPerson, usersFindOneBy, history } = build({
        terminal: hikvision,
      });

      await processor.process(job({ auto: true }) as never, 't');

      expect(usersFindOneBy).not.toHaveBeenCalled();
      expect(syncPerson).toHaveBeenCalledTimes(1);

      const [terminalId, personId, actor] = (
        syncPerson.mock.calls as unknown[][]
      )[0] as [number, number, { id: number; role: UserRole; login: string }];
      expect(terminalId).toBe(7);
      expect(personId).toBe(55);
      expect(actor.id).toBe(0);
      expect(actor.login).toBe('system.auto-sync');
      expect(actor.role).toBe(UserRole.SUPER_ADMIN);

      expect(history.markFinished).toHaveBeenCalledWith(
        'h1',
        PersonSyncBatchItemStatus.SUCCESS,
      );
    });

    it('AVTO vazifa: Hikvision natijasi tasdiqlanmasa — «noaniq» (qayta yuborilmaydi)', async () => {
      const { processor, history } = build({
        terminal: hikvision,
        hikvisionResult: { action: 'CREATED', status: 'UNKNOWN' },
      });

      await processor.process(job({ auto: true }) as never, 't');

      expect(history.markFinished).toHaveBeenCalledWith(
        'h1',
        PersonSyncBatchItemStatus.UNCERTAIN,
        'NOT_VERIFIED',
      );
    });

    it('AVTO vazifa: xato yakuniy urinishda tarixga FAILED sifatida yoziladi', async () => {
      const { processor, history } = build({
        terminal: hikvision,
        syncError: new Error('connect ECONNREFUSED 10.10.13.5:80'),
      });
      const j = job({ auto: true });
      j.attemptsMade = 2; // 3-urinish — oxirgisi

      await expect(processor.process(j as never, 't')).rejects.toThrow(
        'ECONNREFUSED',
      );

      expect(history.markFinished).toHaveBeenCalledWith(
        'h1',
        PersonSyncBatchItemStatus.FAILED,
        'CONNECTION_ERROR',
      );
    });
  });

  describe('FaceAI', () => {
    it('so‘rovchisiz AVTO vazifa FaceAI kamerasiga yuklaydi va muvaffaqiyat yoziladi', async () => {
      const { processor, faceAiSyncPerson, history, usersFindOneBy } = build();

      const result = await processor.process(job({ auto: true }) as never, 't');

      expect(usersFindOneBy).not.toHaveBeenCalled();
      expect(faceAiSyncPerson).toHaveBeenCalledWith(7, 55);
      expect(history.markFinished).toHaveBeenCalledWith(
        'h1',
        PersonSyncBatchItemStatus.SUCCESS,
        undefined,
      );
      expect(result).toMatchObject({ brand: 'FACEAI', outcome: 'SYNCED' });
    });
  });

  describe('o‘chirgichlar', () => {
    it('global o‘chirgich o‘chiq: hech narsa yuklanmaydi, tarixda SKIPPED/AUTO_DISABLED', async () => {
      const { processor, faceAiSyncPerson, syncPerson, history } = build({
        enabled: false,
      });

      const result = await processor.process(job({ auto: true }) as never, 't');

      expect(faceAiSyncPerson).not.toHaveBeenCalled();
      expect(syncPerson).not.toHaveBeenCalled();
      expect(history.markFinished).toHaveBeenCalledWith(
        'h1',
        PersonSyncBatchItemStatus.SKIPPED,
        'AUTO_DISABLED',
      );
      expect(result).toMatchObject({ skipped: true, reason: 'AUTO_DISABLED' });
    });

    it.each([
      ['terminal tumbleri o‘chirilgan', { autoPersonSync: false }],
      ['terminal nofaol', { isActive: false }],
      ['terminal arxivlangan', { archivedAt: new Date('2026-12-01') }],
      ['terminal topilmadi', null],
    ])(
      '%s: hech narsa yuklanmaydi (SKIPPED/AUTO_DISABLED)',
      async (_name, terminal) => {
        const { processor, faceAiSyncPerson, syncPerson, history } = build({
          terminal,
        });

        await processor.process(job({ auto: true }) as never, 't');

        expect(faceAiSyncPerson).not.toHaveBeenCalled();
        expect(syncPerson).not.toHaveBeenCalled();
        expect(history.markFinished).toHaveBeenCalledWith(
          'h1',
          PersonSyncBatchItemStatus.SKIPPED,
          'AUTO_DISABLED',
        );
      },
    );

    it('tarixsiz AVTO vazifa o‘chirilgan bo‘lsa ham xatosiz o‘tadi (tarixga yozilmaydi)', async () => {
      const { processor, history, faceAiSyncPerson } = build({
        enabled: false,
      });

      await processor.process(
        job({ auto: true, historyItemId: undefined }) as never,
        't',
      );

      expect(history.markFinished).not.toHaveBeenCalled();
      expect(faceAiSyncPerson).not.toHaveBeenCalled();
    });

    it('QO‘LDA vazifa avto-yuklash o‘chirgichlariga bog‘liq emas (global o‘chiq bo‘lsa ham ishlaydi)', async () => {
      const { processor, faceAiSyncPerson, usersFindOneBy, settings } = build({
        enabled: false,
        terminal: { autoPersonSync: false },
      });
      usersFindOneBy.mockResolvedValueOnce({
        id: 3,
        login: 'admin',
        isActive: true,
        role: UserRole.SUPER_ADMIN,
      } as never);

      await processor.process(job({ requestedByUserId: 3 }) as never, 't');

      expect(faceAiSyncPerson).toHaveBeenCalledWith(7, 55);
      expect(settings.getBool).not.toHaveBeenCalledWith(
        'autoPersonSyncEnabled',
      );
    });
  });

  describe('tekshiruvlar', () => {
    it('so‘rovchisi ham, auto belgisi ham yo‘q vazifa — yakuniy xato (eski xatti-harakat)', async () => {
      const { processor, faceAiSyncPerson } = build();

      await expect(
        processor.process(job({}) as never, 't'),
      ).rejects.toBeInstanceOf(UnrecoverableError);
      expect(faceAiSyncPerson).not.toHaveBeenCalled();
    });

    it.each([false, 'true', 1, null])(
      'auto=%p qat’iy true emas — so‘rovchisiz vazifa rad etiladi',
      async (auto) => {
        const { processor, faceAiSyncPerson } = build();

        await expect(
          processor.process(job({ auto }) as never, 't'),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(faceAiSyncPerson).not.toHaveBeenCalled();
      },
    );

    it('AVTO vazifada ham shaxs ID noto‘g‘ri bo‘lsa — rad etiladi', async () => {
      const { processor, faceAiSyncPerson } = build();

      await expect(
        processor.process(job({ auto: true, personId: 0 }) as never, 't'),
      ).rejects.toBeInstanceOf(UnrecoverableError);
      expect(faceAiSyncPerson).not.toHaveBeenCalled();
    });

    it('vazifa tugagach dispetcher keyingi yozuv uchun uyg‘otiladi (AVTO ham)', async () => {
      const { processor, dispatcher } = build();

      await processor.process(job({ auto: true }) as never, 't');

      expect(dispatcher.kick).toHaveBeenCalledTimes(1);
    });
  });
});
