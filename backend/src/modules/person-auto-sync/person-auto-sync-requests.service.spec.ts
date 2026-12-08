import {
  PersonAutoSyncRequestsService,
  UPSERT_REQUEST_SQL,
} from './person-auto-sync-requests.service';
import { tashkentDate } from './person-auto-sync.rules';

function build(enabled = true) {
  const query = jest.fn(() => Promise.resolve(undefined));
  const settings = { getBool: jest.fn(() => enabled) };
  const service = new PersonAutoSyncRequestsService(
    { query } as never,
    settings as never,
  );

  return { service, query, settings };
}

describe('Avto-yuklash so‘rovlari (outbox)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-07T10:00:00.000Z') });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('global o‘chirgich o‘chiq — bazaga hech narsa yozilmaydi', async () => {
    const { service, query, settings } = build(false);

    await service.requestRefresh(5);
    await service.requestEnsure(5);

    expect(settings.getBool).toHaveBeenCalledWith('autoPersonSyncEnabled');
    expect(query).not.toHaveBeenCalled();
  });

  it('rasm yangilandi: REFRESH, bugungi (Toshkent) sana bilan', async () => {
    const { service, query } = build();

    await service.requestRefresh(5);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = (query.mock.calls as unknown[][])[0] as [
      string,
      unknown[],
    ];

    expect(params).toEqual(['REFRESH', '2026-12-07', '2026-12-07', 5]);
    // Faqat kerakli shaxslar: rasmi bor, o‘chirilmagan, faol a’zolik, avto-yuklash yoqilgan terminal.
    expect(sql).toContain('INSERT INTO person_auto_sync_requests');
    expect(sql).toContain("p.photoUrl IS NOT NULL AND p.photoUrl <> ''");
    expect(sql).toContain('p.deletedAt IS NULL');
    expect(sql).toContain('t.autoPersonSync = 1');
    expect(sql).toContain('t.isActive = 1');
    expect(sql).toContain('t.archivedAt IS NULL');
    expect(sql).toContain('m.startDate <= ?');
    expect(sql).toContain('(m.endDate IS NULL OR m.endDate > ?)');
    expect(sql).toContain(UPSERT_REQUEST_SQL);
  });

  it('a’zolik yaratildi: ENSURE', async () => {
    const { service, query } = build();

    await service.requestEnsure(9);

    const [, params] = (query.mock.calls as unknown[][])[0] as [
      string,
      unknown[],
    ];
    expect(params).toEqual(['ENSURE', '2026-12-07', '2026-12-07', 9]);
  });

  it('takroriy so‘rovlar birlashadi: REFRESH ENSURE dan kuchli, version oshadi, ustunlar jadval nomi bilan', () => {
    expect(UPSERT_REQUEST_SQL).toContain('ON DUPLICATE KEY UPDATE');
    expect(UPSERT_REQUEST_SQL).toMatch(
      /person_auto_sync_requests\.reason = CASE\s+WHEN person_auto_sync_requests\.reason = 'REFRESH' OR VALUES\(reason\) = 'REFRESH' THEN 'REFRESH'\s+ELSE 'ENSURE'/,
    );
    expect(UPSERT_REQUEST_SQL).toContain(
      'person_auto_sync_requests.version = person_auto_sync_requests.version + 1',
    );
    expect(UPSERT_REQUEST_SQL).toContain(
      'person_auto_sync_requests.updatedAt = CURRENT_TIMESTAMP(3)',
    );
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2])(
    'noto‘g‘ri shaxs ID (%p) — so‘rov yozilmaydi',
    async (personId) => {
      const { service, query } = build();

      await service.requestRefresh(personId);

      expect(query).not.toHaveBeenCalled();
    },
  );

  it('baza xatosi asosiy jarayonni buzmaydi (rasm yuklash/a’zolik yaratish davom etadi)', async () => {
    const { service, query } = build();
    query.mockRejectedValueOnce(new Error('db down'));

    await expect(service.requestRefresh(5)).resolves.toBeUndefined();
    await expect(service.requestEnsure(5)).resolves.toBeUndefined();
  });
});

describe('tashkentDate', () => {
  it('Toshkent sanasini beradi (UTC+5)', () => {
    expect(tashkentDate(new Date('2026-12-07T10:00:00.000Z'))).toBe(
      '2026-12-07',
    );
    // UTC bo‘yicha hali 7-dekabr, Toshkentda esa allaqachon 8-dekabr.
    expect(tashkentDate(new Date('2026-12-07T19:30:00.000Z'))).toBe(
      '2026-12-08',
    );
    expect(tashkentDate(new Date('2026-12-07T18:59:59.000Z'))).toBe(
      '2026-12-07',
    );
  });

  it('kunlarga siljitish', () => {
    const now = new Date('2026-12-07T10:00:00.000Z');

    expect(tashkentDate(now, -3)).toBe('2026-12-04');
    expect(tashkentDate(now, 1)).toBe('2026-12-08');
    expect(tashkentDate(new Date('2026-01-02T10:00:00.000Z'), -3)).toBe(
      '2025-12-30',
    );
  });
});
