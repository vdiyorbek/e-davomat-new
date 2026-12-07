jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  InjectQueue: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { DelayedError } from 'bullmq';

import { PersonSyncProcessor } from './person-sync.processor';

function build() {
  const history = {
    markRunning: jest.fn(() => Promise.resolve()),
    markFinished: jest.fn(() => Promise.resolve()),
    isCancelled: jest.fn(() => Promise.resolve(false)),
  };
  const processor = new PersonSyncProcessor(
    {} as never,
    {} as never,
    {} as never,
    {
      findOne: jest.fn(() => Promise.resolve({ id: 188, brand: 'HIKVISION' })),
    } as never,
    { run: jest.fn(() => Promise.resolve({ acquired: false })) } as never,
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

function job(busyRetries = 0) {
  const data = {
    terminalId: 188,
    personId: 5,
    requestedByUserId: 1,
    historyItemId: 'h1',
    busyRetries,
  };
  return {
    name: 'sync-person',
    data,
    attemptsMade: 0,
    opts: { attempts: 3 },
    updateData: jest.fn((next: Record<string, unknown>) => {
      Object.assign(data, next);
      return Promise.resolve();
    }),
    moveToDelayed: jest.fn(() => Promise.resolve()),
  };
}

describe('Terminalga yuklash: terminal band bo‘lganda', () => {
  it('urinish sarflanmaydi: kechiktiriladi (DelayedError), tarix xato deb belgilanmaydi', async () => {
    const { processor, history } = build();
    const j = job();
    await expect(
      processor.process(j as never, 'token-1'),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(j.moveToDelayed).toHaveBeenCalledTimes(1);
    expect(j.data.busyRetries).toBe(1);
    expect(history.markFinished).not.toHaveBeenCalled();
  });

  it('juda ko‘p marta band bo‘lsa — haqiqiy xato (TERMINAL_BUSY) va tarix «xato»', async () => {
    const { processor, history } = build();
    const j = job(40);
    j.opts.attempts = 1; // oxirgi urinish
    await expect(processor.process(j as never, 'token-1')).rejects.toThrow(
      'TERMINAL_BUSY',
    );
    expect(j.moveToDelayed).not.toHaveBeenCalled();
    expect(history.markFinished).toHaveBeenCalled();
  });
});
