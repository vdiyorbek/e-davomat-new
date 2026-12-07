import type { DataSource } from 'typeorm';

import { FaceMatchService } from './face-match.service';

function build(
  guardians: { relation: string; phoneNumber: string; phoneKey: string }[],
) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const dataSource = {
    query: jest.fn((sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('INSERT INTO parent_link_requests'))
        return Promise.resolve({ insertId: 5 });
      if (sql.startsWith('SELECT relation')) return Promise.resolve(guardians);
      return Promise.resolve([]);
    }),
  } as unknown as DataSource;
  const service = new FaceMatchService(
    dataSource,
    {} as never,
    {} as never,
    { notify: jest.fn(() => Promise.resolve()) } as never,
  );
  return { service, queries };
}

describe('FaceMatchService.attachChild', () => {
  it('ikkala yozuv band va raqam boshqa bo‘lsa — ota-onaning so‘rovi administratorga boradi', async () => {
    const { service, queries } = build([
      {
        relation: 'FATHER',
        phoneNumber: '+998901111111',
        phoneKey: '901111111',
      },
      {
        relation: 'MOTHER',
        phoneNumber: '+998902222222',
        phoneKey: '902222222',
      },
    ]);
    await expect(
      service.attachChild(9, 'FATHER', '933333333', 'FACE', null, null, {
        requester: { telegramUserId: 7, chatId: 77 },
      }),
    ).resolves.toBe('PENDING');
    expect(
      queries.some((q) => q.sql.includes('INSERT INTO person_guardians')),
    ).toBe(false);
    expect(
      queries.some((q) => q.sql.includes('INSERT INTO parent_link_requests')),
    ).toBe(true);
  });

  it('administrator tasdiqlamasa band yozuv jimgina almashmaydi (CONFLICT)', async () => {
    const { service, queries } = build([
      {
        relation: 'FATHER',
        phoneNumber: '+998901111111',
        phoneKey: '901111111',
      },
      {
        relation: 'MOTHER',
        phoneNumber: '+998902222222',
        phoneKey: '902222222',
      },
    ]);
    await expect(
      service.attachChild(9, 'FATHER', '933333333', 'ADMIN'),
    ).resolves.toBe('CONFLICT');
    expect(
      queries.some((q) => q.sql.includes('INSERT INTO person_guardians')),
    ).toBe(false);
  });

  it('administrator replace bilan tasdiqlasa almashadi, eski raqam tarixda qoladi', async () => {
    const { service, queries } = build([
      {
        relation: 'FATHER',
        phoneNumber: '+998901111111',
        phoneKey: '901111111',
      },
      {
        relation: 'MOTHER',
        phoneNumber: '+998902222222',
        phoneKey: '902222222',
      },
    ]);
    await expect(
      service.attachChild(9, 'FATHER', '933333333', 'ADMIN', 1, null, {
        replace: true,
      }),
    ).resolves.toBe('OK');
    const upsert = queries.find((q) =>
      q.sql.includes('INSERT INTO person_guardians'),
    );
    expect(upsert?.params).toEqual([9, 'FATHER', '+998933333333']);
    const audit = queries.find((q) =>
      q.sql.includes('INSERT INTO parent_child_audit'),
    );
    expect(String(audit?.params[4])).toContain('+998901111111');
  });

  it('bo‘sh yozuv bo‘lsa unga yoziladi', async () => {
    const { service, queries } = build([
      {
        relation: 'FATHER',
        phoneNumber: '+998901111111',
        phoneKey: '901111111',
      },
    ]);
    await service.attachChild(9, 'FATHER', '933333333');
    const upsert = queries.find((q) =>
      q.sql.includes('INSERT INTO person_guardians'),
    );
    expect(upsert?.params).toEqual([9, 'MOTHER', '+998933333333']);
  });

  it('ota-ona chiqargan farzandni rasm orqali qayta qo‘shsa — administrator tasdig‘iga boradi', async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const dataSource = {
      query: jest.fn((sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('INSERT INTO parent_link_requests'))
          return Promise.resolve({ insertId: 6 });
        if (sql.includes('FROM parent_hidden_children'))
          return Promise.resolve([{ hidden: 1 }]);
        if (sql.startsWith('SELECT relation')) return Promise.resolve([]);
        return Promise.resolve([]);
      }),
    } as unknown as DataSource;
    const service = new FaceMatchService(
      dataSource,
      {} as never,
      {} as never,
      {
        notify: jest.fn(() => Promise.resolve()),
      } as never,
    );
    await expect(
      service.attachChild(9, 'FATHER', '933333333', 'FACE', null, null, {
        requester: { telegramUserId: 7, chatId: 77 },
      }),
    ).resolves.toBe('PENDING');
    expect(
      queries.some((q) => q.sql.includes('DELETE FROM parent_hidden_children')),
    ).toBe(false);
    expect(
      queries.some((q) => q.sql.includes('INSERT INTO person_guardians')),
    ).toBe(false);
  });
});
