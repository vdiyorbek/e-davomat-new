jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  InjectQueue: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { UnrecoverableError } from 'bullmq';

import {
  FaceAiStreamReplyError,
  FaceAiWrongPortError,
} from '../terminals/faceai.http';
import { PersonSyncBatchItemStatus } from './person-sync-batch-item.entity';
import {
  PersonSyncProcessor,
  STREAM_REPLY_ERROR_CODE,
} from './person-sync.processor';

function build(syncPerson: jest.Mock) {
  const history = {
    markRunning: jest.fn(() => Promise.resolve()),
    markFinished: jest.fn(() => Promise.resolve()),
    isCancelled: jest.fn(() => Promise.resolve(false)),
  };
  const processor = new PersonSyncProcessor(
    {} as never,
    { syncPerson } as never,
    {} as never,
    {
      findOne: jest.fn(() => Promise.resolve({ id: 223, brand: 'FACEAI' })),
    } as never,
    {
      run: jest.fn(
        async (_terminalId: number, action: () => Promise<unknown>) => ({
          acquired: true,
          result: await action(),
        }),
      ),
    } as never,
    {
      findOneBy: jest.fn(() =>
        Promise.resolve({
          id: 1,
          login: 'a',
          isActive: true,
          role: 'SUPER_ADMIN',
        }),
      ),
    } as never,
    history as never,
    { kick: jest.fn() } as never,
    {} as never,
    {} as never,
    { getInt: () => 3 } as never,
  );
  return { processor, history };
}

function job(attemptsMade = 0) {
  return {
    name: 'sync-person',
    data: {
      terminalId: 223,
      personId: 5,
      requestedByUserId: 1,
      historyItemId: 'h1',
    },
    attemptsMade,
    opts: { attempts: 3 },
    updateData: jest.fn(() => Promise.resolve()),
    moveToDelayed: jest.fn(() => Promise.resolve()),
  };
}

describe('Terminalga yuklash: FaceAI porti noto‘g‘ri bo‘lsa', () => {
  const wrongPort = () =>
    new FaceAiWrongPortError('10.10.13.221', 80, '.~.a$......Y...');

  it('birinchi urinishdayoq yakuniy xato: qayta urinilmaydi, tarixga CAMERA_WRONG_PORT yoziladi', async () => {
    const { processor, history } = build(
      jest.fn().mockRejectedValue(wrongPort()),
    );

    const failure: unknown = await processor
      .process(job(0) as never, 'token-1')
      .catch((error: unknown) => error);

    // BullMQ UnrecoverableError'ni qayta urinmasdan «failed» ga o‘tkazadi.
    expect(failure).toBeInstanceOf(UnrecoverableError);
    expect((failure as Error).message).toContain('10.10.13.221:80');
    expect((failure as Error).message).toContain('8200');
    expect(history.markFinished).toHaveBeenCalledTimes(1);
    expect(history.markFinished).toHaveBeenCalledWith(
      'h1',
      PersonSyncBatchItemStatus.FAILED,
      'CAMERA_WRONG_PORT',
    );
  });

  it('boshqa xatoda avvalgidek: oxirgi urinishgacha tarix «xato» deb belgilanmaydi va xato o‘zgarmaydi', async () => {
    const boom = new Error('Kamera javob bermadi (timeout)');
    const { processor, history } = build(jest.fn().mockRejectedValue(boom));

    const failure: unknown = await processor
      .process(job(0) as never, 'token-1')
      .catch((error: unknown) => error);

    expect(failure).toBe(boom);
    expect(failure).not.toBeInstanceOf(UnrecoverableError);
    expect(history.markFinished).not.toHaveBeenCalled();
  });

  it('boshqa xatoning oxirgi urinishida tarixga kod yoziladi', async () => {
    const { processor, history } = build(
      jest.fn().mockRejectedValue(new Error('Kamera javob bermadi (timeout)')),
    );

    await expect(processor.process(job(2) as never, 'token-1')).rejects.toThrow(
      'timeout',
    );
    expect(history.markFinished).toHaveBeenCalledWith(
      'h1',
      PersonSyncBatchItemStatus.FAILED,
      'TIMEOUT',
    );
  });
});

describe('Terminalga yuklash: kamera JSON o‘rniga vaqtincha video oqimi yuborsa (port to‘g‘ri)', () => {
  /** Portdan avval JSON kelgan (port to‘g‘ri), lekin shu safar ketma-ket 6 ulanish oqimga tushdi. */
  const streamReply = () =>
    new FaceAiStreamReplyError(
      'Kamera 10.10.13.221:80 ketma-ket 6 marta JSON o‘rniga video oqimi yubordi. Port to‘g‘ri.',
      6,
      '.~-T$.....-L...G.Fe%:..Y',
    );

  it('birinchi urinishda qayta urinishga qoldiriladi: yakuniy xato emas, tarixga yozilmaydi', async () => {
    const error = streamReply();
    const { processor, history } = build(jest.fn().mockRejectedValue(error));

    const failure: unknown = await processor
      .process(job(0) as never, 'token-1')
      .catch((reason: unknown) => reason);

    // «Port noto‘g‘ri» (yakuniy) bilan aralashtirilmaydi: BullMQ keyinroq qayta uradi.
    expect(failure).toBe(error);
    expect(failure).not.toBeInstanceOf(UnrecoverableError);
    expect(history.markFinished).not.toHaveBeenCalled();
  });

  it('oxirgi urinishda ham port xatosi emas: tarixga CAMERA_STREAM_REPLY yoziladi', async () => {
    const { processor, history } = build(
      jest.fn().mockRejectedValue(streamReply()),
    );

    await expect(
      processor.process(job(2) as never, 'token-1'),
    ).rejects.toBeInstanceOf(FaceAiStreamReplyError);

    expect(history.markFinished).toHaveBeenCalledTimes(1);
    expect(history.markFinished).toHaveBeenCalledWith(
      'h1',
      PersonSyncBatchItemStatus.FAILED,
      STREAM_REPLY_ERROR_CODE,
    );
    expect(STREAM_REPLY_ERROR_CODE).toBe('CAMERA_STREAM_REPLY');
  });
});
