jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { ParentEventWatcher } from './parent-event-watcher.service';

type Row = Record<string, unknown>;

function build(options: {
  pending?: number;
  last?: { exitAt: Date | null } | null;
  reentered?: boolean;
}) {
  const enqueue: jest.Mock<Promise<number>, unknown[]> = jest.fn(() =>
    Promise.resolve(1),
  );
  const parents = {
    enabledSchoolIds: () => Promise.resolve(new Set([1])),
    enqueue,
    refreshPendingLeft: jest.fn(() => Promise.resolve(options.pending ?? 0)),
    lastLeftOfDay: jest.fn(() => Promise.resolve(options.last ?? null)),
  };
  const dataSource = {
    query: jest.fn((sql: string) => {
      if (sql.includes('FROM persons p'))
        return Promise.resolve([
          {
            id: 7,
            pnfl: 'P1',
            firstName: 'Ali',
            lastName: 'Vali',
            schoolId: 1,
            classId: null,
            lateThresholdMinutes: 5,
          },
        ]);
      if (sql.includes("direction = 'IN' AND eventAt >= ?"))
        return Promise.resolve([{ ok: 1 }]);
      if (sql.includes("direction = 'IN' AND eventAt > ?"))
        return Promise.resolve(options.reentered ? [{ ok: 1 }] : []);
      return Promise.resolve([]);
    }),
  };
  const watcher = new ParentEventWatcher(
    dataSource as never,
    {} as never,
    parents as never,
    { getInt: () => 15 } as never,
  );
  const run = (events: Row[]) =>
    (watcher as unknown as { process: (e: Row[]) => Promise<void> }).process(
      events,
    );
  return { run, enqueue, parents };
}

const event = (id: number, direction: 'IN' | 'OUT', agoMs = 60_000): Row => ({
  id,
  schoolId: 1,
  pnfl: 'P1',
  direction,
  eventAt: new Date(Date.now() - agoMs),
});

describe('Ota-onalarga xabar: kirish va chiqish (kunda bittadan)', () => {
  it('kirish — kunda bir marta «keldi»', async () => {
    const { run, enqueue } = build({});
    await run([event(1, 'IN')]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]).toEqual(
      expect.arrayContaining([7, 'ARRIVED']),
    );
  });

  it('birinchi chiqish — «ketdi» kunlik kalit bilan', async () => {
    const { run, enqueue } = build({});
    await run([event(1, 'IN', 120_000), event(2, 'OUT')]);
    const left = enqueue.mock.calls.find(
      (call) => call[1] === 'LEFT',
    ) as unknown[];
    expect(String(left[2])).toMatch(/^lft:7:\d{4}-\d{2}-\d{2}$/);
  });

  it('bir necha chiqish (hatto bir xil soniyada) — yangi xabar ochilmaydi, kutilayotgani yangilanadi', async () => {
    const { run, enqueue, parents } = build({ pending: 1 });
    await run([event(2, 'OUT'), event(3, 'OUT'), event(4, 'OUT')]);
    expect(parents.refreshPendingLeft).toHaveBeenCalledTimes(3);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('«ketdi» allaqachon yuborilgan, qaytib kirmagan — takroriy skan e’tiborsiz', async () => {
    const { run, enqueue } = build({
      last: { exitAt: new Date(Date.now() - 600_000) },
      reentered: false,
    });
    await run([event(5, 'OUT')]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('«ketdi» yuborilgan, o‘quvchi qaytib kirib yana chiqdi — yangi xabar', async () => {
    const { run, enqueue } = build({
      last: { exitAt: new Date(Date.now() - 600_000) },
      reentered: true,
    });
    await run([event(6, 'OUT')]);
    const left = enqueue.mock.calls.find(
      (call) => call[1] === 'LEFT',
    ) as unknown[];
    expect(String(left[2])).toMatch(/^lft:7:\d{4}-\d{2}-\d{2}:6$/);
  });
});
