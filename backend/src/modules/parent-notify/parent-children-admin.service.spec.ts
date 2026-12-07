import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import { ParentChildrenAdminService } from './parent-children-admin.service';

type Q = { sql: string; params: unknown[] };

function build(opts: { source?: string | null; attach?: string } = {}) {
  const queries: Q[] = [];
  const dataSource = {
    query: jest.fn((sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM parent_telegram_links WHERE id'))
        return Promise.resolve([
          { id: 5, chatId: '77', phoneKey: '901234567', language: 'uz' },
        ]);
      if (sql.includes('FROM persons p JOIN person_guardians g'))
        return Promise.resolve([
          {
            lastName: 'Karimov',
            firstName: 'Aziz',
            source: opts.source ?? null,
          },
        ]);
      if (sql.includes('FROM persons WHERE id'))
        return Promise.resolve([{ id: 9 }]);
      return Promise.resolve([]);
    }),
  } as unknown as DataSource;
  const telegram = { sendMessage: jest.fn(() => Promise.resolve()) };
  const face = {
    attachChild: jest.fn(() => Promise.resolve(opts.attach ?? 'OK')),
  };
  const service = new ParentChildrenAdminService(
    dataSource,
    telegram as never,
    face as never,
  );
  return { service, queries, telegram, face };
}

describe('ParentChildrenAdminService', () => {
  it('maktab kiritgan raqamni force siz o‘chirib bo‘lmaydi', async () => {
    const { service } = build({ source: null });
    await expect(
      service.detach(5, 9, { mode: 'REMOVE' }, 1),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rasm orqali ulangan raqam o‘chiriladi va tarixga yoziladi', async () => {
    const { service, queries } = build({ source: 'FACE' });
    await service.detach(5, 9, { mode: 'REMOVE', note: 'xato' }, 1);
    expect(queries.some((q) => q.sql.includes('SET phoneNumber = NULL'))).toBe(
      true,
    );
    const audit = queries.find((q) =>
      q.sql.includes('INSERT INTO parent_child_audit'),
    );
    expect(audit?.params).toEqual([
      '901234567',
      9,
      'DETACH',
      'ADMIN',
      1,
      'xato',
    ]);
  });

  it('standart rejim — yashirish; xabar faqat notify bilan ketadi', async () => {
    const quiet = build({ source: null });
    await quiet.service.detach(5, 9, {}, 1);
    expect(
      quiet.queries.some((q) =>
        q.sql.includes('INSERT IGNORE INTO parent_hidden_children'),
      ),
    ).toBe(true);
    expect(quiet.telegram.sendMessage).not.toHaveBeenCalled();
    const loud = build({ source: null });
    await loud.service.detach(5, 9, { notify: true }, 1);
    expect(loud.telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('qo‘shish: ADMIN manbasi bilan; band yozuv bo‘lsa CONFLICT qaytadi', async () => {
    const ok = build();
    await ok.service.attach(
      5,
      { personId: 9, relation: 'MOTHER', note: 'n' },
      1,
    );
    expect(ok.face.attachChild).toHaveBeenCalledWith(
      9,
      'MOTHER',
      '901234567',
      'ADMIN',
      1,
      'n',
      { replace: false },
    );
    const busy = build({ attach: 'CONFLICT' });
    await expect(
      busy.service.attach(5, { personId: 9, relation: 'FATHER' }, 1),
    ).resolves.toEqual(expect.objectContaining({ outcome: 'CONFLICT' }));
    const replaced = build();
    await replaced.service.attach(
      5,
      { personId: 9, relation: 'FATHER', replace: true },
      1,
    );
    expect(replaced.face.attachChild).toHaveBeenLastCalledWith(
      9,
      'FATHER',
      '901234567',
      'ADMIN',
      1,
      null,
      { replace: true },
    );
  });

  it('hisobni uzish: qator o‘chmaydi, phoneKey bo‘shatiladi', async () => {
    const { service, queries } = build();
    await service.unlink(5, {}, 1);
    expect(queries.some((q) => q.sql.includes('SET phoneKey = NULL'))).toBe(
      true,
    );
    expect(
      queries.some((q) =>
        q.sql.startsWith('DELETE FROM parent_telegram_links'),
      ),
    ).toBe(false);
  });

  it('noto‘g‘ri farzand — topilmadi', async () => {
    const { service } = build();
    // linkOf topiladi, lekin farzand yo‘q
    (
      service as unknown as { dataSource: { query: unknown } }
    ).dataSource.query = jest
      .fn()
      .mockResolvedValueOnce([{ id: 5, phoneKey: '901234567', language: 'uz' }])
      .mockResolvedValueOnce([]);
    await expect(service.detach(5, 99, {}, 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('so‘rov tasdiqlansa: band yozuv almashadi, ota-onaga xabar ketadi', async () => {
    const { service, face, telegram } = build();
    (
      service as unknown as { dataSource: { query: unknown } }
    ).dataSource.query = jest.fn((sql: string): Promise<unknown[]> => {
      if (sql.includes('FROM parent_link_requests r')) {
        return Promise.resolve([
          {
            id: 3,
            personId: 9,
            relation: 'FATHER',
            phoneKey: '933333333',
            source: 'FACE',
            status: 'PENDING',
            chatId: '77',
            language: 'ru',
            telegramUserId: 7,
          },
        ]);
      }
      if (sql.includes('CONCAT(lastName'))
        return Promise.resolve([{ name: 'Karimov Aziz' }]);
      return Promise.resolve([]);
    });
    await service.approveRequest(3, { note: 'ok' }, 1);
    expect(face.attachChild).toHaveBeenCalledWith(
      9,
      'FATHER',
      '933333333',
      'FACE',
      1,
      'Administrator tasdiqladi: ok',
      { replace: true },
    );
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      '77',
      expect.stringContaining('Karimov Aziz'),
    );
  });

  it('so‘rov rad etilsa: hech narsa yozilmaydi, faqat holat o‘zgaradi', async () => {
    const { service, face } = build();
    (
      service as unknown as { dataSource: { query: unknown } }
    ).dataSource.query = jest.fn((sql: string): Promise<unknown[]> => {
      if (sql.includes('FROM parent_link_requests r')) {
        return Promise.resolve([
          {
            id: 4,
            personId: 9,
            relation: 'MOTHER',
            phoneKey: '933333333',
            source: 'FACE',
            status: 'PENDING',
            chatId: null,
            language: 'uz',
          },
        ]);
      }
      return Promise.resolve([]);
    });
    await service.rejectRequest(4, {}, 1);
    expect(face.attachChild).not.toHaveBeenCalled();
  });

  it('muddati o‘tgan so‘rovlar EXPIRED bo‘ladi va ota-onaga xabar ketadi', async () => {
    const { service, telegram } = build();
    (
      service as unknown as { dataSource: { query: unknown } }
    ).dataSource.query = jest.fn((sql: string): Promise<unknown[]> => {
      if (sql.includes('FROM parent_link_requests r')) {
        return Promise.resolve([
          { id: 8, chatId: '55', language: 'uz', student: 'Ali Valiyev' },
        ]);
      }
      return Promise.resolve([]);
    });
    await expect(service.expireStaleRequests(7)).resolves.toBe(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      '55',
      expect.stringContaining('Ali Valiyev'),
    );
  });
});

describe('ParentChildrenAdminService.search', () => {
  it('groups children per parent and does not double count a child with both guardian rows', async () => {
    const dataSource = {
      query: jest.fn((sql: string) => {
        if (sql.includes('FROM parent_telegram_links l'))
          return Promise.resolve([
            {
              id: 1,
              phoneKey: '905205067',
              telegramUserId: '11',
              blockedAt: null,
              childCount: 1,
              childNames: 'NARINOV FARUXBEK',
              faceCount: 1,
              pickCount: 0,
              lastAt: null,
            },
          ]);
        if (sql.includes('COUNT(*) AS total'))
          return Promise.resolve([{ total: 1 }]);
        if (sql.includes('GROUP BY g.phoneKey, p.id'))
          return Promise.resolve([
            {
              phoneKey: '905205067',
              id: 7,
              lastName: 'NARINOV',
              firstName: 'FARUXBEK',
              relations: 'FATHER,MOTHER',
              place: 'Maktab 1 · 5-A',
              hidden: 0,
            },
          ]);
        return Promise.resolve([]);
      }),
    } as unknown as DataSource;
    const service = new ParentChildrenAdminService(
      dataSource,
      {} as never,
      {} as never,
    );
    const result = await service.search({});
    expect(result.data[0].childCount).toBe(1);
    expect(result.data[0].children).toEqual([
      {
        personId: 7,
        name: 'NARINOV FARUXBEK',
        relations: ['FATHER', 'MOTHER'],
        place: 'Maktab 1 · 5-A',
        hidden: false,
      },
    ]);
  });
});
