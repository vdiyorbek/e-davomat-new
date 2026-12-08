jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  InjectQueue: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { PersonAutoSyncService } from './person-auto-sync.service';
import {
  PersonSyncBatch,
  PersonSyncBatchSource,
} from './person-sync-batch.entity';
import { PersonSyncBatchItem } from './person-sync-batch-item.entity';

type Row = Record<string, unknown>;
type Handler = (params: unknown[], sql: string) => unknown;

/** SQL matnini bo‘shliqlardan tozalab, mos naqshli birinchi ishlovchiga yo‘naltiradigan soxta baza. */
function fakeDb(handlers: Array<[RegExp, Handler]>) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];

  const query = jest.fn((rawSql: string, params: unknown[] = []) => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    calls.push({ sql, params });

    for (const [pattern, handler] of handlers) {
      if (pattern.test(sql)) {
        return Promise.resolve(handler(params, sql));
      }
    }

    return Promise.resolve([]);
  });

  return { query, calls };
}

const GET_LOCK_OK: [RegExp, Handler] = [/GET_LOCK/, () => [{ acquired: 1 }]];

/** Odatiy holat: 1-shaxs (rasmi bor), 10-maktabda faol, maktabda ikkita avto-terminal. */
function planHandlers(
  over: {
    persons?: Row[];
    memberships?: Row[];
    terminals?: Row[];
    inFlight?: Row[];
    verified?: Row[];
    done?: Row[];
  } = {},
): Array<[RegExp, Handler]> {
  return [
    [/FROM persons WHERE id IN/, () => over.persons ?? [{ id: 1 }]],
    [
      /FROM school_memberships WHERE personId IN/,
      () => over.memberships ?? [{ personId: 1, schoolId: 10 }],
    ],
    [
      /SELECT id, schoolId, brand FROM terminals/,
      () =>
        over.terminals ?? [
          { id: 100, schoolId: 10, brand: 'FACEAI' },
          { id: 101, schoolId: 10, brand: 'HIKVISION' },
        ],
    ],
    [
      /FROM person_sync_batch_items i INNER JOIN person_sync_batches b/,
      () => over.inFlight ?? [],
    ],
    [/FROM terminal_person_sync/, () => over.verified ?? []],
    [
      /SELECT DISTINCT personId, terminalId FROM person_sync_batch_items/,
      () => over.done ?? [],
    ],
  ];
}

function build(
  options: {
    enabled?: boolean;
    handlers?: Array<[RegExp, Handler]>;
    failOnInsert?: boolean;
  } = {},
) {
  const db = fakeDb([...(options.handlers ?? []), GET_LOCK_OK]);

  const batchRepo = {
    create: jest.fn((value: Row) => value),
    save: jest.fn((value: Row) => Promise.resolve({ ...value, id: '77' })),
    update: jest.fn(() => Promise.resolve()),
  };

  const itemRepo = {
    insert: jest.fn(() =>
      options.failOnInsert
        ? Promise.reject(new Error('insert failed'))
        : Promise.resolve(),
    ),
  };

  const manager = {
    query: db.query,
    getRepository: jest.fn((entity: unknown) =>
      entity === PersonSyncBatch ? batchRepo : itemRepo,
    ),
  };

  let transaction = false;

  const runner = {
    manager,
    query: db.query,
    connect: jest.fn(() => Promise.resolve()),
    release: jest.fn(() => Promise.resolve()),
    startTransaction: jest.fn(() => {
      transaction = true;
      return Promise.resolve();
    }),
    commitTransaction: jest.fn(() => {
      transaction = false;
      return Promise.resolve();
    }),
    rollbackTransaction: jest.fn(() => {
      transaction = false;
      return Promise.resolve();
    }),
    get isTransactionActive() {
      return transaction;
    },
  };

  const dataSource = { createQueryRunner: jest.fn(() => runner) };
  const settings = {
    getBool: jest.fn(() => options.enabled ?? true),
  };
  const dispatcher = { kick: jest.fn() };
  const notifications = { notify: jest.fn(() => Promise.resolve()) };

  const service = new PersonAutoSyncService(
    dataSource as never,
    settings as never,
    dispatcher as never,
    notifications as never,
  );

  return {
    service,
    db,
    manager,
    runner,
    batchRepo,
    itemRepo,
    dataSource,
    settings,
    dispatcher,
    notifications,
  };
}

function pairs(result: Array<{ personId: number; terminalId: number }>) {
  return result.map((item) => `${item.personId}:${item.terminalId}`);
}

describe('Avto-yuklash: kimni qaysi terminalga yuklashni aniqlash (plan)', () => {
  it('rasmi bo‘lmagan (yoki o‘chirilgan) shaxsni yuklamaydi', async () => {
    const { service, manager, db } = build({
      handlers: planHandlers({ persons: [] }),
    });

    await expect(
      service.plan([{ personId: 1, force: false }], manager as never),
    ).resolves.toEqual([]);

    // Keyingi so‘rovlar umuman yuborilmaydi.
    expect(db.calls.some((call) => /school_memberships/.test(call.sql))).toBe(
      false,
    );
  });

  it('faol a’zolik yo‘q — yuklamaydi', async () => {
    const { service, manager } = build({
      handlers: planHandlers({ memberships: [] }),
    });

    await expect(
      service.plan([{ personId: 1, force: false }], manager as never),
    ).resolves.toEqual([]);
  });

  it('maktabda avto-yuklash yoqilgan terminal yo‘q — yuklamaydi', async () => {
    const { service, manager } = build({
      handlers: planHandlers({ terminals: [] }),
    });

    await expect(
      service.plan([{ personId: 1, force: false }], manager as never),
    ).resolves.toEqual([]);
  });

  it('maktabning barcha avto-terminallariga rejalashtiradi (FaceAI va Hikvision)', async () => {
    const { service, manager } = build({ handlers: planHandlers() });

    const result = await service.plan(
      [{ personId: 1, force: false }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:100', '1:101']);
  });

  it('terminalId berilsa — faqat shu terminal (qayta urinish)', async () => {
    const { service, manager } = build({ handlers: planHandlers() });

    const result = await service.plan(
      [{ personId: 1, force: true, terminalId: 101 }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:101']);
  });

  it('Hikvision: terminalda tasdiqlangan shaxsga tegmaydi (rasm almashtirilmaydi), rasm yangilangan bo‘lsa ham', async () => {
    const { service, manager } = build({
      handlers: planHandlers({ verified: [{ personId: 1, terminalId: 101 }] }),
    });

    const result = await service.plan(
      [{ personId: 1, force: true }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:100']);
  });

  it('FaceAI: oldin muvaffaqiyatli yuklangan va rasm o‘zgarmagan (force yo‘q) — qayta yozmaydi', async () => {
    const { service, manager } = build({
      handlers: planHandlers({ done: [{ personId: 1, terminalId: 100 }] }),
    });

    const result = await service.plan(
      [{ personId: 1, force: false }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:101']);
  });

  it('FaceAI: rasm almashgan (force) — oldin yuklangan bo‘lsa ham qayta yoziladi', async () => {
    const { service, manager } = build({
      handlers: planHandlers({ done: [{ personId: 1, terminalId: 100 }] }),
    });

    const result = await service.plan(
      [{ personId: 1, force: true }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:100', '1:101']);
  });

  it('avto-paketda kutayotgan yozuv bor — takror yaratmaydi (joriy rasmni o‘zi o‘qiydi)', async () => {
    const { service, manager } = build({
      handlers: planHandlers({
        inFlight: [
          { personId: 1, terminalId: 100, status: 'PENDING', source: 'AUTO' },
          { personId: 1, terminalId: 101, status: 'QUEUED', source: 'AUTO' },
        ],
      }),
    });

    await expect(
      service.plan([{ personId: 1, force: true }], manager as never),
    ).resolves.toEqual([]);
  });

  it('qo‘lda yaratilgan uzun paketdagi kutayotgan yozuv avto-yuklashni to‘smaydi', async () => {
    const { service, manager } = build({
      handlers: planHandlers({
        inFlight: [
          { personId: 1, terminalId: 100, status: 'PENDING', source: 'MANUAL' },
        ],
      }),
    });

    const result = await service.plan(
      [{ personId: 1, force: false }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:100', '1:101']);
  });

  it('yuklanayotgan yozuv: rasm almashmagan bo‘lsa to‘smaydi emas — kutadi; almashgan bo‘lsa yangisi yaratiladi', async () => {
    const running = [
      { personId: 1, terminalId: 100, status: 'RUNNING', source: 'MANUAL' },
    ];

    const ensure = build({ handlers: planHandlers({ inFlight: running }) });
    const withoutForce = await ensure.service.plan(
      [{ personId: 1, force: false }],
      ensure.manager as never,
    );
    expect(pairs(withoutForce)).toEqual(['1:101']);

    const refresh = build({ handlers: planHandlers({ inFlight: running }) });
    const withForce = await refresh.service.plan(
      [{ personId: 1, force: true }],
      refresh.manager as never,
    );
    expect(pairs(withForce)).toEqual(['1:100', '1:101']);
  });

  it('bir shaxsning ikki maktabi (ko‘chirilgan) — ikkala maktab terminallari', async () => {
    const { service, manager } = build({
      handlers: planHandlers({
        memberships: [
          { personId: 1, schoolId: 10 },
          { personId: 1, schoolId: 20 },
        ],
        terminals: [
          { id: 100, schoolId: 10, brand: 'FACEAI' },
          { id: 200, schoolId: 20, brand: 'FACEAI' },
        ],
      }),
    });

    const result = await service.plan(
      [{ personId: 1, force: false }],
      manager as never,
    );

    expect(pairs(result)).toEqual(['1:100', '1:200']);
  });
});

describe('Avto-yuklash: so‘rovlarni paketga aylantirish (drain)', () => {
  const dueRows: Array<[RegExp, Handler]> = [
    [
      /FROM person_auto_sync_requests WHERE updatedAt/,
      () => [
        { personId: 1, reason: 'REFRESH', version: 3 },
        { personId: 2, reason: 'ENSURE', version: 1 },
      ],
    ],
  ];

  it('global o‘chirgich o‘chiq — bazaga umuman murojaat qilmaydi', async () => {
    const { service, dataSource } = build({ enabled: false });

    await expect(service.drain()).resolves.toBe(0);
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });

  it('lock boshqa jarayonda — hech narsa qilmaydi', async () => {
    const { service, db } = build({
      handlers: [[/GET_LOCK/, () => [{ acquired: 0 }]], ...dueRows],
    });

    await expect(service.drain()).resolves.toBe(0);
    expect(
      db.calls.some((call) => /person_auto_sync_requests/.test(call.sql)),
    ).toBe(false);
  });

  it('kutayotgan so‘rov yo‘q — paket yaratilmaydi', async () => {
    const { service, runner, dispatcher } = build({
      handlers: [[/FROM person_auto_sync_requests WHERE updatedAt/, () => []]],
    });

    await expect(service.drain()).resolves.toBe(0);
    expect(runner.startTransaction).not.toHaveBeenCalled();
    expect(dispatcher.kick).not.toHaveBeenCalled();
  });

  it('AUTO paket: so‘rovchi yo‘q, manba AUTO; yozuvlar saqlanadi, so‘rovlar o‘chiriladi, navbat uyg‘otiladi', async () => {
    const { service, db, batchRepo, itemRepo, runner, dispatcher } = build({
      handlers: [
        ...dueRows,
        ...planHandlers({
          persons: [{ id: 1 }, { id: 2 }],
          memberships: [
            { personId: 1, schoolId: 10 },
            { personId: 2, schoolId: 10 },
          ],
          terminals: [{ id: 100, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    await expect(service.drain()).resolves.toBe(2);

    expect(batchRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedByUserId: null,
        source: PersonSyncBatchSource.AUTO,
        type: 'BOTH',
        terminalCount: 1,
        totalItems: 2,
        status: 'QUEUING',
      }),
    );

    expect(itemRepo.insert).toHaveBeenCalledTimes(1);
    expect(itemRepo.insert).toHaveBeenCalledWith([
      expect.objectContaining({
        batchId: '77',
        terminalId: 100,
        personId: 1,
        status: 'PENDING',
      }),
      expect.objectContaining({
        batchId: '77',
        terminalId: 100,
        personId: 2,
        status: 'PENDING',
      }),
    ]);

    // Barcha yozuvlar saqlangandan keyingina paket QUEUED bo‘ladi.
    expect(batchRepo.update).toHaveBeenCalledWith(
      { id: '77' },
      { status: 'QUEUED' },
    );

    const del = db.calls.find((call) =>
      /^DELETE FROM person_auto_sync_requests/.test(call.sql),
    );
    expect(del?.sql).toContain('(personId, version) IN ((?, ?), (?, ?))');
    // `version` bo‘yicha: qayta ishlash paytida kelgan yangi so‘rov o‘chib ketmaydi.
    expect(del?.params).toEqual([1, 3, 2, 1]);

    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(runner.rollbackTransaction).not.toHaveBeenCalled();
    expect(dispatcher.kick).toHaveBeenCalledTimes(1);
    expect(runner.release).toHaveBeenCalled();
  });

  it('hech kimni yuklash shart emas (rasm yo‘q) — paket yo‘q, lekin so‘rovlar o‘chiriladi', async () => {
    const { service, db, batchRepo, dispatcher, runner } = build({
      handlers: [...dueRows, ...planHandlers({ persons: [] })],
    });

    await expect(service.drain()).resolves.toBe(0);

    expect(batchRepo.save).not.toHaveBeenCalled();
    expect(dispatcher.kick).not.toHaveBeenCalled();
    expect(
      db.calls.some((call) =>
        /^DELETE FROM person_auto_sync_requests/.test(call.sql),
      ),
    ).toBe(true);
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('yozuvlarni saqlashda xato — tranzaksiya qaytariladi, so‘rovlar saqlanib qoladi', async () => {
    const { service, db, runner, dispatcher } = build({
      failOnInsert: true,
      handlers: [
        ...dueRows,
        ...planHandlers({
          persons: [{ id: 1 }, { id: 2 }],
          memberships: [
            { personId: 1, schoolId: 10 },
            { personId: 2, schoolId: 10 },
          ],
          terminals: [{ id: 100, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    await expect(service.drain()).resolves.toBe(0);

    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(
      db.calls.some((call) =>
        /^DELETE FROM person_auto_sync_requests/.test(call.sql),
      ),
    ).toBe(false);
    expect(dispatcher.kick).not.toHaveBeenCalled();
    // Lock bo‘shatiladi, ulanish qaytariladi.
    expect(db.calls.some((call) => /RELEASE_LOCK/.test(call.sql))).toBe(true);
    expect(runner.release).toHaveBeenCalled();
  });

  it('PersonSyncBatchItem entity yozuvlarni saqlash uchun ishlatiladi', async () => {
    const { service, manager } = build({
      handlers: [
        ...dueRows,
        ...planHandlers({
          terminals: [{ id: 100, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    await service.drain();

    expect(manager.getRepository).toHaveBeenCalledWith(PersonSyncBatch);
    expect(manager.getRepository).toHaveBeenCalledWith(PersonSyncBatchItem);
  });
});

describe('Avto-yuklash: soatlik tekshiruv (scan)', () => {
  const NOW = new Date('2026-12-07T10:00:00.000Z'); // Toshkent: 2026-12-07 15:00
  const DAY = '2026-12-07';

  function unresolved(rows: Row[]): [RegExp, Handler] {
    return [/SELECT g\.terminalId/, () => rows];
  }

  function row(over: Row = {}): Row {
    return {
      terminalId: 100,
      personId: 1,
      failures: 1,
      ageHours: 2,
      lastId: '50',
      newestId: '50',
      lastStatus: 'FAILED',
      lastErrorCode: 'TIMEOUT',
      ...over,
    };
  }

  const terminalHealth = (rows: Row[]): [RegExp, Handler] => [
    /SELECT id, isActive, archivedAt, lastCheckedAt, lastSeenAt, consecutiveFailures FROM terminals/,
    () => rows,
  ];

  const onlineTerminal = {
    id: 100,
    isActive: 1,
    archivedAt: null,
    lastCheckedAt: new Date(NOW.getTime() - 60_000),
    lastSeenAt: new Date(NOW.getTime() - 60_000),
    consecutiveFailures: 0,
  };

  const offlineTerminal = {
    ...onlineTerminal,
    id: 101,
    lastSeenAt: new Date(NOW.getTime() - 3_600_000),
    consecutiveFailures: 5,
  };

  it('global o‘chirgich o‘chiq — hech narsa qilmaydi', async () => {
    const { service, dataSource } = build({ enabled: false });

    await expect(service.scan(NOW)).resolves.toBeNull();
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });

  it('vaqtinchalik xato bilan yiqilgan juftlik qayta uriladi: yangi AUTO paket', async () => {
    const { service, batchRepo, itemRepo, dispatcher } = build({
      handlers: [
        unresolved([row()]),
        terminalHealth([onlineTerminal]),
        ...planHandlers({
          terminals: [{ id: 100, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    const result = await service.scan(NOW);

    expect(result?.retried).toBe(1);
    expect(batchRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'AUTO', totalItems: 1 }),
    );
    expect(itemRepo.insert).toHaveBeenCalledWith([
      expect.objectContaining({ terminalId: 100, personId: 1 }),
    ]);
    expect(dispatcher.kick).toHaveBeenCalled();
  });

  it.each([
    [
      'noaniq natija (UNCERTAIN) — qo‘lda tekshirish kerak',
      { lastStatus: 'UNCERTAIN' },
    ],
    [
      'undan keyin yangi yozuv bor (qayta urinish allaqachon kutmoqda)',
      { newestId: '51' },
    ],
    [
      'port noto‘g‘ri — qayta urinish foydasiz',
      { lastErrorCode: 'CAMERA_WRONG_PORT' },
    ],
    ['bekor qilingan', { lastErrorCode: 'CANCELLED' }],
    ['urinishlar limiti tugagan', { failures: 8 }],
  ])('qayta urilmaydi: %s', async (_name, over) => {
    const { service, batchRepo } = build({
      handlers: [
        unresolved([row(over)]),
        terminalHealth([onlineTerminal]),
        ...planHandlers({
          terminals: [{ id: 100, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    const result = await service.scan(NOW);

    expect(result?.retried).toBe(0);
    expect(batchRepo.save).not.toHaveBeenCalled();
  });

  it('terminal «Offline» — urinib ko‘rilmaydi (xatolar to‘planib qolmasin)', async () => {
    const { service, batchRepo } = build({
      handlers: [
        unresolved([row({ terminalId: 101 })]),
        terminalHealth([offlineTerminal]),
        ...planHandlers({
          terminals: [{ id: 101, schoolId: 10, brand: 'FACEAI' }],
        }),
      ],
    });

    const result = await service.scan(NOW);

    expect(result?.retried).toBe(0);
    expect(batchRepo.save).not.toHaveBeenCalled();
  });

  it('24 soatdan beri yuklanmagan: har bir SUPER_ADMIN ga terminal bo‘yicha bitta bildirishnoma (kuniga bir marta)', async () => {
    const { service, notifications } = build({
      handlers: [
        unresolved([
          row({ personId: 1, ageHours: 30, lastId: '1', newestId: '9' }),
          row({ personId: 2, ageHours: 49, lastId: '2', newestId: '9' }),
          // hali 24 soat bo‘lmagan va 72 soatdan oshib ketgan — eslatilmaydi
          row({ personId: 3, ageHours: 5, lastId: '3', newestId: '9' }),
          row({ personId: 4, ageHours: 80, lastId: '4', newestId: '9' }),
        ]),
        [/SELECT id, name FROM terminals/, () => [{ id: 100, name: 'KIRISH' }]],
        [/FROM users WHERE role/, () => [{ id: 7 }, { id: 8 }]],
      ],
    });

    const result = await service.scan(NOW);

    expect(result?.stalledTerminals).toBe(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith([
      {
        userId: 7,
        type: 'AUTO_SYNC_STALLED',
        payload: { terminalId: 100, terminal: 'KIRISH', count: 2, hours: 24 },
        dedupeKey: `auto-sync-stalled:100:${DAY}`,
      },
      {
        userId: 8,
        type: 'AUTO_SYNC_STALLED',
        payload: { terminalId: 100, terminal: 'KIRISH', count: 2, hours: 24 },
        dedupeKey: `auto-sync-stalled:100:${DAY}`,
      },
    ]);
  });

  it('muammo yo‘q — bildirishnoma yuborilmaydi', async () => {
    const { service, notifications } = build({
      handlers: [unresolved([])],
    });

    const result = await service.scan(NOW);

    expect(result?.stalledTerminals).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('kelajakda boshlangan a’zoliklar tekshiruvi kuniga bir marta ishlaydi', async () => {
    const { service, db } = build({ handlers: [unresolved([])] });

    const startChecks = () =>
      db.calls.filter((call) =>
        /^INSERT INTO person_auto_sync_requests/.test(call.sql),
      );

    const first = await service.scan(NOW);
    expect(first?.startChecked).toBe(true);
    expect(startChecks()).toHaveLength(1);
    // Oxirgi 3 kun ichida boshlangan a’zoliklar (bugun ham).
    expect(startChecks()[0].params).toEqual(['2026-12-04', DAY, DAY]);

    const second = await service.scan(new Date(NOW.getTime() + 3_600_000));
    expect(second?.startChecked).toBe(false);
    expect(startChecks()).toHaveLength(1);

    const nextDay = await service.scan(
      new Date(NOW.getTime() + 24 * 3_600_000),
    );
    expect(nextDay?.startChecked).toBe(true);
    expect(startChecks()).toHaveLength(2);
  });

  it('kelmay qolgan eski so‘rovlar tozalanadi', async () => {
    const { service } = build({
      handlers: [
        [/^DELETE FROM person_auto_sync_requests/, () => ({ affectedRows: 4 })],
        unresolved([]),
      ],
    });

    const result = await service.scan(NOW);

    expect(result?.purged).toBe(4);
  });
});
