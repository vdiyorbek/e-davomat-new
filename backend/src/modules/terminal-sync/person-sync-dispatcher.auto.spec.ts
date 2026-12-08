jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import {
  PersonSyncBatchSource,
  PersonSyncBatchStatus,
} from './person-sync-batch.entity';
import { PersonSyncBatchItemStatus } from './person-sync-batch-item.entity';
import { PersonSyncDispatcherService } from './person-sync-dispatcher.service';

interface FakeItem {
  id: string;
  batchId: string;
  terminalId: number;
  personId: number;
  status: PersonSyncBatchItemStatus;
}

interface FakeBatch {
  id: string;
  source: PersonSyncBatchSource;
  status: PersonSyncBatchStatus;
  requestedByUserId: number | null;
}

interface Heads {
  /** Barcha paketlar bo‘yicha har terminalning eng eski PENDING yozuvi. */
  all: Array<{ terminalId: number; itemId: string }>;
  /** Faqat AVTO paketlar bo‘yicha. */
  auto: Array<{ terminalId: number; itemId: string }>;
}

function build(options: {
  items: FakeItem[];
  batches: FakeBatch[];
  heads: Heads;
  inFlight?: Record<number, number>;
  existingJob?: unknown;
  lockAcquired?: boolean;
}) {
  const builderCalls: Array<{ autoOnly: boolean }> = [];
  const andWhere: Array<[string, Record<string, unknown> | undefined]> = [];

  const createQueryBuilder = jest.fn(() => {
    let autoOnly = false;
    const builder = {
      innerJoin: () => builder,
      select: () => builder,
      addSelect: () => builder,
      where: () => builder,
      andWhere: (sql: string, params?: Record<string, unknown>) => {
        andWhere.push([sql, params]);
        if (sql.includes('batch.source')) autoOnly = true;
        return builder;
      },
      groupBy: () => builder,
      getRawMany: () => {
        builderCalls.push({ autoOnly });
        return Promise.resolve(
          autoOnly ? options.heads.auto : options.heads.all,
        );
      },
    };
    return builder;
  });

  const find = jest.fn(({ where }: { where: { id: { _value: string[] } } }) => {
    const ids = new Set(where.id._value);
    return Promise.resolve(
      options.items
        .filter((item) => ids.has(item.id))
        .sort((a, b) => Number(a.id) - Number(b.id)),
    );
  });

  const count = jest.fn(({ where }: { where: { terminalId: number } }) =>
    Promise.resolve(options.inFlight?.[where.terminalId] ?? 0),
  );

  const findOneBy = jest.fn((_entity: unknown, where: { id: string }) =>
    Promise.resolve(options.batches.find((batch) => batch.id === where.id)),
  );

  const items = {
    createQueryBuilder,
    find,
    count,
    manager: { findOneBy },
  };

  const queue = {
    getJob: jest.fn(() => Promise.resolve(options.existingJob)),
    add: jest.fn(() => Promise.resolve(undefined)),
  };

  const history = {
    markQueued: jest.fn(() => Promise.resolve()),
    markFinished: jest.fn(() => Promise.resolve()),
    refreshBatch: jest.fn(() => Promise.resolve()),
  };

  const runner = {
    connect: jest.fn(() => Promise.resolve()),
    release: jest.fn(() => Promise.resolve()),
    query: jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes('GET_LOCK')
          ? [{ acquired: options.lockAcquired === false ? 0 : 1 }]
          : [],
      ),
    ),
  };

  const service = new PersonSyncDispatcherService(
    { createQueryRunner: () => runner } as never,
    queue as never,
    items as never,
    history as never,
  );

  return {
    service,
    queue,
    history,
    runner,
    builderCalls,
    andWhere,
    createQueryBuilder,
  };
}

const item = (
  id: string,
  batchId: string,
  terminalId: number,
  personId: number,
): FakeItem => ({
  id,
  batchId,
  terminalId,
  personId,
  status: PersonSyncBatchItemStatus.PENDING,
});

const batch = (
  id: string,
  source: PersonSyncBatchSource,
  requestedByUserId: number | null,
  status = PersonSyncBatchStatus.QUEUED,
): FakeBatch => ({ id, source, status, requestedByUserId });

/** `In([...])` qiymatini testda o‘qish uchun: TypeORM FindOperator `_value` maydoniga ega. */
describe('Terminalga yuklash dispetcheri: avto-yuklash paketlari', () => {
  it('AVTO yozuv so‘rovchisiz yuboriladi: auto=true, requestedByUserId yo‘q', async () => {
    const { service, queue, history } = build({
      items: [item('20', 'b-auto', 7, 55)],
      batches: [batch('b-auto', PersonSyncBatchSource.AUTO, null)],
      heads: {
        all: [{ terminalId: 7, itemId: '20' }],
        auto: [{ terminalId: 7, itemId: '20' }],
      },
    });

    await service.dispatch();

    expect(queue.add).toHaveBeenCalledTimes(1);
    const calls = queue.add.mock.calls as unknown[][];
    const [name, data, opts] = calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(name).toBe('sync-person');
    expect(data).toEqual({
      terminalId: 7,
      personId: 55,
      requestedByUserId: undefined,
      auto: true,
      historyItemId: '20',
    });
    expect(opts.jobId).toBe('psh-20');
    expect(opts.attempts).toBe(3);
    expect(history.markQueued).toHaveBeenCalledWith('20', 'psh-20');
    expect(history.refreshBatch).toHaveBeenCalledWith('b-auto');
  });

  it('qo‘lda yaratilgan paket: foydalanuvchi ID bilan, auto belgisisiz', async () => {
    const { service, queue } = build({
      items: [item('10', 'b-man', 7, 55)],
      batches: [batch('b-man', PersonSyncBatchSource.MANUAL, 3)],
      heads: {
        all: [{ terminalId: 7, itemId: '10' }],
        auto: [],
      },
    });

    await service.dispatch();

    const calls = queue.add.mock.calls as unknown[][];
    const data = calls[0][1] as Record<string, unknown>;
    expect(data.requestedByUserId).toBe(3);
    expect(data.auto).toBeUndefined();
  });

  it('so‘rovchisi yo‘q QO‘LDA paket (eski xatti-harakat) hanuz o‘tkazib yuboriladi', async () => {
    const { service, queue, history } = build({
      items: [item('10', 'b-man', 7, 55)],
      batches: [batch('b-man', PersonSyncBatchSource.MANUAL, null)],
      heads: {
        all: [{ terminalId: 7, itemId: '10' }],
        auto: [],
      },
    });

    await service.dispatch();

    expect(queue.add).not.toHaveBeenCalled();
    expect(history.markQueued).not.toHaveBeenCalled();
  });

  it('bir terminalda uzun qo‘lda paket va AVTO yozuv bor: avval AVTO yuboriladi', async () => {
    const { service, queue } = build({
      items: [
        item('10', 'b-man', 7, 1), // qo‘lda paketning boshi (eski)
        item('99', 'b-auto', 7, 55), // avto-paket (yangi)
      ],
      batches: [
        batch('b-man', PersonSyncBatchSource.MANUAL, 3),
        batch('b-auto', PersonSyncBatchSource.AUTO, null),
      ],
      heads: {
        all: [{ terminalId: 7, itemId: '10' }],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
    });

    await service.dispatch();

    expect(queue.add).toHaveBeenCalledTimes(1);
    const calls = queue.add.mock.calls as unknown[][];
    expect((calls[0][1] as Record<string, unknown>).historyItemId).toBe('99');
  });

  it('boshqa terminalda AVTO yozuv bo‘lmasa, uning qo‘lda paketi o‘z navbati bilan ketadi', async () => {
    const { service, queue } = build({
      items: [item('10', 'b-man', 8, 1), item('99', 'b-auto', 7, 55)],
      batches: [
        batch('b-man', PersonSyncBatchSource.MANUAL, 3),
        batch('b-auto', PersonSyncBatchSource.AUTO, null),
      ],
      heads: {
        all: [
          { terminalId: 7, itemId: '5' },
          { terminalId: 8, itemId: '10' },
        ],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
    });

    await service.dispatch();

    const dispatched = (queue.add.mock.calls as unknown[][])
      .map((call) => (call[1] as Record<string, unknown>).historyItemId)
      .sort();
    expect(dispatched).toEqual(['10', '99']);
  });

  it('boshlar ikki marta so‘raladi: umumiy va faqat batch.source = AUTO', async () => {
    const { service, builderCalls, andWhere } = build({
      items: [],
      batches: [],
      heads: { all: [], auto: [] },
    });

    await service.dispatch();

    expect(builderCalls).toEqual([{ autoOnly: false }, { autoOnly: true }]);
    const sourceFilters = andWhere.filter(([sql]) =>
      sql.includes('batch.source'),
    );
    expect(sourceFilters).toHaveLength(1);
    expect(sourceFilters[0][1]).toEqual({
      source: PersonSyncBatchSource.AUTO,
    });
  });

  it('terminalda allaqachon yuborilgan yozuv bo‘lsa, AVTO yozuv ham navbat kutadi', async () => {
    const { service, queue } = build({
      items: [item('99', 'b-auto', 7, 55)],
      batches: [batch('b-auto', PersonSyncBatchSource.AUTO, null)],
      heads: {
        all: [{ terminalId: 7, itemId: '99' }],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
      inFlight: { 7: 1 },
    });

    await service.dispatch();

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('bekor qilingan AVTO paket yuborilmaydi', async () => {
    const { service, queue } = build({
      items: [item('99', 'b-auto', 7, 55)],
      batches: [
        batch(
          'b-auto',
          PersonSyncBatchSource.AUTO,
          null,
          PersonSyncBatchStatus.CANCELLED,
        ),
      ],
      heads: {
        all: [{ terminalId: 7, itemId: '99' }],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
    });

    await service.dispatch();

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('boshqa dispetcher ishlayotgan bo‘lsa (qulf band) hech narsa yuborilmaydi', async () => {
    const { service, queue, createQueryBuilder } = build({
      items: [item('99', 'b-auto', 7, 55)],
      batches: [batch('b-auto', PersonSyncBatchSource.AUTO, null)],
      heads: {
        all: [{ terminalId: 7, itemId: '99' }],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
      lockAcquired: false,
    });

    await service.dispatch();

    expect(createQueryBuilder).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('navbatda boshqa yozuvning vazifasi turgan bo‘lsa: UNCERTAIN, yangi vazifa qo‘shilmaydi', async () => {
    const { service, queue, history } = build({
      items: [item('99', 'b-auto', 7, 55)],
      batches: [batch('b-auto', PersonSyncBatchSource.AUTO, null)],
      heads: {
        all: [{ terminalId: 7, itemId: '99' }],
        auto: [{ terminalId: 7, itemId: '99' }],
      },
      existingJob: {
        name: 'sync-person',
        data: { historyItemId: '1', terminalId: 7, personId: 55 },
      },
    });

    await service.dispatch();

    expect(queue.add).not.toHaveBeenCalled();
    expect(history.markFinished).toHaveBeenCalledWith(
      '99',
      PersonSyncBatchItemStatus.UNCERTAIN,
      'JOB_IDENTITY_MISMATCH',
    );
  });
});
