import { ParentBroadcastReportService } from './parent-broadcast-report.service';
import { renderNotification } from '../notifications/telegram-texts';

function build(options: {
  broadcasts: Record<string, unknown>[];
  counts: Record<string, unknown>[];
}) {
  const notified: unknown[][] = [];
  const queries: string[] = [];
  const dataSource = {
    query: (sql: string) => {
      queries.push(sql);
      return Promise.resolve(
        sql.includes('FROM parent_broadcasts')
          ? options.broadcasts
          : options.counts,
      );
    },
  };
  const notifications = {
    notify: (items: unknown[]) => {
      notified.push(items);
      return Promise.resolve();
    },
  };
  const service = new ParentBroadcastReportService(
    dataSource as never,
    notifications as never,
  );
  return { service, notified, queries };
}

const broadcast = {
  id: 7,
  createdByUserId: 3,
  texts: JSON.stringify({ uz: { title: 'Ertaga dars yo‘q', body: 'Matn' } }),
};

describe('ParentBroadcastReportService', () => {
  it('hammasi ketgach, yuborgan administratorga natijani bildiradi', async () => {
    const { service, notified } = build({
      broadcasts: [broadcast],
      counts: [
        { dedupeKey: 'bc:7', status: 'SENT', n: 40 },
        { dedupeKey: 'bc:7', status: 'FAILED', n: 2 },
        { dedupeKey: 'bc:7', status: 'SKIPPED', n: 1 },
      ],
    });
    await expect(service.reportFinished()).resolves.toBe(1);
    expect(notified[0]).toEqual([
      {
        userId: 3,
        type: 'BROADCAST_DONE',
        payload: {
          broadcastId: 7,
          title: 'Ertaga dars yo‘q',
          sent: 40,
          failed: 2,
          skipped: 1,
          total: 43,
        },
        dedupeKey: 'bcdone:7',
      },
    ]);
  });

  it('navbatda qolgan xabar bo‘lsa kutadi; keyin bir marta bildiradi', async () => {
    const pending = build({
      broadcasts: [broadcast],
      counts: [
        { dedupeKey: 'bc:7', status: 'SENT', n: 10 },
        { dedupeKey: 'bc:7', status: 'PENDING', n: 5 },
      ],
    });
    await expect(pending.service.reportFinished()).resolves.toBe(0);
    expect(pending.notified).toHaveLength(0);

    const done = build({
      broadcasts: [broadcast],
      counts: [{ dedupeKey: 'bc:7', status: 'SENT', n: 15 }],
    });
    await done.service.reportFinished();
    await done.service.reportFinished();
    expect(done.notified).toHaveLength(1);
  });

  it('qabul qiluvchilari hali yozilmagan e’lon haqida hisobot yubormaydi', async () => {
    const { service, notified } = build({
      broadcasts: [broadcast],
      counts: [],
    });
    await expect(service.reportFinished()).resolves.toBe(0);
    expect(notified).toHaveLength(0);
  });

  it('matnlar: nosozlik soni faqat bo‘lsa ko‘rsatiladi', () => {
    const base = { title: 'X', sent: 5, failed: 0, skipped: 0 };
    expect(renderNotification('BROADCAST_DONE', base, 'uz')).toBe(
      '📣 E’lon yuborildi: «X». Yetkazildi: 5.',
    );
    expect(
      renderNotification('BROADCAST_DONE', { ...base, failed: 2 }, 'ru'),
    ).toContain('Не доставлено: 2.');
  });

  it('tizim ogohlantirishi telegram holati sababini qo‘shadi', () => {
    const text = renderNotification(
      'SYSTEM_ALERT',
      { check: 'telegram', status: 'crit', state: 'broadcastLate' },
      'uz',
    );
    expect(text).toContain('Rejalashtirilgan e’lon vaqti o‘tdi');
    expect(
      renderNotification(
        'SYSTEM_ALERT',
        { check: 'disk', status: 'warn' },
        'uz',
      ),
    ).not.toContain('\n');
  });
});
