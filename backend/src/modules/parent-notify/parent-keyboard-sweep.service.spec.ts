import type { DataSource } from 'typeorm';

import { ParentKeyboardSweepService } from './parent-keyboard-sweep.service';

describe('ParentKeyboardSweepService', () => {
  it('tozalangan chatlarni o‘tkazib yuboradi, qolganlarga jim xabar yuboradi va o‘chiradi', async () => {
    const store = new Map<string, string>([
      ['edavomat:bot:kbd-cleared:111', '1'],
    ]);
    const redis = {
      getClient: () => ({
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        set: jest.fn((key: string, value: string) => {
          store.set(key, value);
          return Promise.resolve('OK');
        }),
        exists: jest.fn((key: string) =>
          Promise.resolve(store.has(key) ? 1 : 0),
        ),
      }),
    };
    let batchCall = 0;
    const dataSource = {
      query: jest.fn((sql: string) => {
        if (sql.startsWith('SELECT COUNT'))
          return Promise.resolve([{ total: '2' }]);
        // Birinchi partiya: ikkita chat; ikkinchi chaqiruv — bo‘sh.
        batchCall += 1;
        if (batchCall === 1)
          return Promise.resolve([
            { id: 1, chatId: '111' },
            { id: 2, chatId: '222' },
          ]);
        return Promise.resolve([]);
      }),
    } as unknown as DataSource;
    const telegram = {
      sendMessage: jest.fn(() => Promise.resolve({ message_id: 9 })),
      call: jest.fn(() => Promise.resolve(true)),
    };
    const service = new ParentKeyboardSweepService(
      dataSource,
      telegram as never,
      redis as never,
    );
    await (
      service as unknown as { run: (s: unknown, d: number) => Promise<void> }
    ).run(
      {
        state: 'RUNNING',
        total: 2,
        done: 0,
        skipped: 0,
        failed: 0,
        startedAt: null,
        finishedAt: null,
      },
      0,
    );
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      '222',
      '✅',
      expect.objectContaining({ disable_notification: true }),
    );
    expect(telegram.call).toHaveBeenCalledWith('deleteMessage', {
      chat_id: '222',
      message_id: 9,
    });
    expect(store.get('edavomat:bot:kbd-cleared:222')).toBe('1');
  });
});
