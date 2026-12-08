import { BadRequestException } from '@nestjs/common';

import { ParentBroadcastService } from './parent-broadcast.service';
import { ParentNotifyService } from './parent-notify.service';

type Call = { sql: string; params: unknown[] };

interface Script {
  reachable?: number;
  queued?: number;
  claim?: number;
  due?: number[];
  audienceRow?: Record<string, unknown>;
}

function build(script: Script = {}) {
  const calls: Call[] = [];
  const respond = ({ sql }: Call): unknown => {
    if (sql.includes('COUNT(DISTINCT g.phoneKey)'))
      return [{ phones: 3, children: 3, schools: 1 }];
    if (sql.includes('COUNT(*) AS reachable'))
      return [{ reachable: script.reachable ?? 5 }];
    if (sql.startsWith('INSERT INTO parent_broadcasts'))
      return { insertId: 11 };
    if (sql.includes('INSERT IGNORE INTO parent_messages'))
      return { affectedRows: script.queued ?? 5 };
    if (sql.startsWith('UPDATE parent_broadcasts SET queuedAt'))
      return { affectedRows: script.claim ?? 1 };
    if (sql.startsWith('SELECT audience, urgent'))
      return [
        script.audienceRow ?? {
          audience: '{"scope":"SCHOOL","schoolId":7}',
          urgent: 0,
        },
      ];
    if (sql.includes('SELECT id FROM parent_broadcasts'))
      return (script.due ?? []).map((id) => ({ id }));
    return [];
  };
  const query = (sql: string, params: unknown[] = []) => {
    const call = { sql, params };
    calls.push(call);
    return Promise.resolve(respond(call));
  };
  const dataSource = {
    query,
    transaction: <T>(work: (manager: { query: typeof query }) => Promise<T>) =>
      work({ query }),
  };
  const service = new ParentBroadcastService(
    dataSource as never,
    new ParentNotifyService(dataSource as never),
    {} as never,
  );
  jest
    .spyOn(service, 'list')
    .mockResolvedValue([{ id: 11, status: 'SCHEDULED' }]);
  return { service, calls };
}

const texts = { uz: { body: 'Ertaga ota-onalar yig‘ilishi' } };
const audience = { scope: 'SCHOOL', schoolId: 7 };
const message = (type = 'ANNOUNCEMENT') => ({
  type,
  texts: JSON.stringify(texts),
  audience: JSON.stringify(audience),
});

const insertOf = (calls: Call[]) =>
  calls.find((call) => call.sql.startsWith('INSERT INTO parent_broadcasts'));
const queuedMessages = (calls: Call[]) =>
  calls.filter((call) =>
    call.sql.includes('INSERT IGNORE INTO parent_messages'),
  );

describe('ParentBroadcastService: rejalashtirish', () => {
  // Hozir: 2026-12-08 10:00 (Toshkent) = 05:00Z
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2026-12-08T05:00:00Z') }),
  );
  afterEach(() => jest.useRealTimers());

  it('kunduzgi vaqt: e’lon saqlanadi, qabul qiluvchilar hali navbatga qo‘yilmaydi', async () => {
    const { service, calls } = build();
    await service.create(5, {
      ...message(),
      sendAt: '2026-12-09T15:00:00+05:00',
    });

    const insert = insertOf(calls);
    expect(insert?.sql).toContain('NULL)'); // queuedAt bo‘sh
    expect(insert?.params.at(-1)).toEqual(new Date('2026-12-09T10:00:00Z'));
    expect(queuedMessages(calls)).toHaveLength(0);
  });

  it('tungi tinchlik vaqti (21:00–07:00) oddiy xabarni ertalab 07:00 ga suradi', async () => {
    const night = build();
    await night.service.create(5, {
      ...message(),
      sendAt: '2026-12-09T23:30:00+05:00',
    });
    expect(insertOf(night.calls)?.params.at(-1)).toEqual(
      new Date('2026-12-10T02:00:00Z'),
    );

    const early = build();
    await early.service.create(5, {
      ...message(),
      sendAt: '2026-12-09T03:00:00+05:00',
    });
    expect(insertOf(early.calls)?.params.at(-1)).toEqual(
      new Date('2026-12-09T02:00:00Z'),
    );
  });

  it('shoshilinch xabar tunda ham aynan tanlangan vaqtda ketadi', async () => {
    const { service, calls } = build();
    await service.create(5, {
      ...message('URGENT'),
      sendAt: '2026-12-09T23:30:00+05:00',
    });
    expect(insertOf(calls)?.params.at(-1)).toEqual(
      new Date('2026-12-09T18:30:00Z'),
    );
  });

  it('noto‘g‘ri vaqtlar rad etiladi va bazaga hech narsa yozilmaydi', async () => {
    const cases: [string, RegExp][] = [
      ['2026-12-09T15:00:00', /noto‘g‘ri/], // vaqt mintaqasi yo‘q
      ['ertaga', /noto‘g‘ri/],
      ['2026-13-40T25:61:00Z', /noto‘g‘ri/],
      ['2026-12-08T09:00:00+05:00', /kamida 1 daqiqa/], // o‘tmish
      ['2026-12-08T10:00:30+05:00', /kamida 1 daqiqa/], // 30 soniyadan keyin
      ['2027-04-01T10:00:00+05:00', /90 kundan/],
    ];
    for (const [sendAt, expected] of cases) {
      const { service, calls } = build();
      await expect(service.create(5, { ...message(), sendAt })).rejects.toThrow(
        expected,
      );
      expect(insertOf(calls)).toBeUndefined();
    }
  });

  it('hozir hech kim ulanmagan bo‘lsa rejalashtirilmaydi', async () => {
    const { service, calls } = build({ reachable: 0 });
    await expect(
      service.create(5, { ...message(), sendAt: '2026-12-09T15:00:00+05:00' }),
    ).rejects.toThrow(/hech kim topilmadi/);
    expect(insertOf(calls)).toBeUndefined();
  });

  it('vaqt berilmasa darhol: navbatga qo‘yiladi va queuedAt to‘ldiriladi (avvalgidek)', async () => {
    const { service, calls } = build();
    await service.create(5, message());
    expect(insertOf(calls)?.sql).toContain('UTC_TIMESTAMP(3))');
    expect(insertOf(calls)?.params.at(-1)).toBeNull();
    expect(queuedMessages(calls)).toHaveLength(1);
    expect(queuedMessages(calls)[0]?.params.slice(0, 2)).toEqual([
      'bc:11',
      '{"broadcastId":11}',
    ]);
  });

  it('darhol yuborishda hech kim topilmasa — xato (avvalgidek)', async () => {
    const { service } = build({ queued: 0 });
    await expect(service.create(5, message())).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('ParentBroadcastService.releaseDue', () => {
  it('vaqti kelgan e’lonning qabul qiluvchilarini hozir aniqlab navbatga qo‘yadi', async () => {
    const { service, calls } = build({ due: [11] });
    await expect(service.releaseDue()).resolves.toBe(1);

    const claimIndex = calls.findIndex((call) =>
      call.sql.startsWith('UPDATE parent_broadcasts SET queuedAt'),
    );
    const queueIndex = calls.findIndex((call) =>
      call.sql.includes('INSERT IGNORE INTO parent_messages'),
    );
    expect(claimIndex).toBeGreaterThanOrEqual(0);
    expect(queueIndex).toBeGreaterThan(claimIndex);
    expect(calls[queueIndex]?.params).toContain(7); // maktab id — saqlangan «kimga» bo‘yicha
  });

  it('boshqa jarayon olgan yoki bekor qilingan e’lon qayta navbatga qo‘yilmaydi', async () => {
    const { service, calls } = build({ due: [11], claim: 0 });
    await expect(service.releaseDue()).resolves.toBe(0);
    expect(queuedMessages(calls)).toHaveLength(0);
  });

  it('vaqti kelgan e’lon yo‘q bo‘lsa hech narsa qilmaydi', async () => {
    const { service, calls } = build({ due: [] });
    await expect(service.releaseDue()).resolves.toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).toContain('queuedAt IS NULL');
    expect(calls[0]?.sql).toContain('canceledAt IS NULL');
  });

  it('bitta e’lon xatosi qolganlarini to‘xtatmaydi', async () => {
    const { service, calls } = build({ due: [11, 12] });
    let failed = false;
    const original = service as unknown as {
      release: (id: number) => Promise<boolean>;
    };
    const real = original.release.bind(service) as (
      id: number,
    ) => Promise<boolean>;
    original.release = (id: number) => {
      if (id === 11 && !failed) {
        failed = true;
        return Promise.reject(new Error('baza xatosi'));
      }
      return real(id);
    };
    await expect(service.releaseDue()).resolves.toBe(1);
    expect(queuedMessages(calls)).toHaveLength(1);
  });
});

describe('ParentBroadcastService.list: filtrlar', () => {
  async function firstQuery(...args: [number?, number?, boolean?]) {
    const calls: Call[] = [];
    const dataSource = {
      query: (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return Promise.resolve([]);
      },
    };
    const service = new ParentBroadcastService(
      dataSource as never,
      {} as never,
      {} as never,
    );
    await service.list(...args);
    return calls[0];
  }

  it('«faqat rejalashtirilgan»: yuborilmagan va bekor qilinmaganlar, eng yaqini birinchi', async () => {
    const call = await firstQuery(10, undefined, true);
    expect(call.sql).toContain(
      'WHERE queuedAt IS NULL AND scheduledAt IS NOT NULL AND canceledAt IS NULL',
    );
    expect(call.sql).toContain('ORDER BY scheduledAt ASC, id ASC');
    expect(call.params).toEqual([]);
  });

  it('oddiy ro‘yxat: filtrsiz, eng yangisi birinchi', async () => {
    const call = await firstQuery(10);
    expect(call.sql).not.toContain('WHERE');
    expect(call.sql).toContain('ORDER BY id DESC');
  });

  it('bitta e’lon (id): rejalashtirilgan filtri e’tiborga olinmaydi', async () => {
    const call = await firstQuery(1, 42, true);
    expect(call.sql).toContain('WHERE id = ?');
    expect(call.sql).toContain('ORDER BY id DESC');
    expect(call.params).toEqual([42]);
  });
});
