import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import {
  MAX_TEMPLATES,
  ParentBroadcastTemplatesService,
} from './parent-broadcast-templates.service';

type Call = { sql: string; params: unknown[] };

function build(handler: (call: Call) => unknown = () => []) {
  const calls: Call[] = [];
  const dataSource = {
    query: (sql: string, params: unknown[] = []) => {
      const call = { sql, params };
      calls.push(call);
      const result = handler(call);
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result);
    },
  };
  return {
    service: new ParentBroadcastTemplatesService(dataSource as never),
    calls,
  };
}

const dup = () =>
  new QueryFailedError('INSERT', [], { code: 'ER_DUP_ENTRY' } as never);

const body = {
  name: '  Dars   bekor  ',
  type: 'ANNOUNCEMENT',
  texts: {
    uz: { title: 'Sarlavha', body: 'Ertaga dars bo‘lmaydi' },
    ru: { body: 'Завтра занятий нет' },
  },
  button: { kind: 'CABINET', labels: { uz: 'Kabinet' } },
  protectContent: false,
};

const stored = {
  id: 4,
  name: 'Dars bekor',
  type: 'ANNOUNCEMENT',
  texts: JSON.stringify(body.texts),
  button: JSON.stringify(body.button),
  protectContent: 0,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-02T00:00:00Z'),
};

describe('ParentBroadcastTemplatesService', () => {
  it('saqlaydi: nom tozalanadi, matn/tugma/forward sozlamasi JSON bo‘lib yoziladi', async () => {
    const { service, calls } = build(({ sql }) => {
      if (sql.startsWith('SELECT COUNT')) return [{ total: 3 }];
      if (sql.startsWith('INSERT')) return { insertId: 4 };
      return [stored];
    });
    const created = await service.create(9, body);

    const insert = calls.find((call) => call.sql.startsWith('INSERT'));
    expect(insert?.params).toEqual([
      'Dars bekor',
      'ANNOUNCEMENT',
      JSON.stringify({
        uz: { title: 'Sarlavha', body: 'Ertaga dars bo‘lmaydi' },
        ru: { body: 'Завтра занятий нет' },
      }),
      JSON.stringify({ kind: 'CABINET', labels: { uz: 'Kabinet' } }),
      0,
      9,
    ]);
    expect(created).toMatchObject({
      id: 4,
      name: 'Dars bekor',
      protectContent: false,
      button: { kind: 'CABINET' },
    });
  });

  it('o‘zbekcha matnsiz yoki noto‘g‘ri tur/nom bilan saqlamaydi', async () => {
    const { service, calls } = build();
    await expect(
      service.create(9, { ...body, texts: { ru: { body: 'faqat ruscha' } } }),
    ).rejects.toThrow(/O‘zbekcha matn majburiy/);
    await expect(service.create(9, { ...body, type: 'WAT' })).rejects.toThrow(
      /Xabar turi noto‘g‘ri/,
    );
    await expect(service.create(9, { ...body, name: '   ' })).rejects.toThrow(
      /nomi bo‘sh/,
    );
    await expect(
      service.create(9, { ...body, name: 'x'.repeat(81) }),
    ).rejects.toThrow(/80 belgidan/);
    await expect(
      service.create(9, {
        ...body,
        button: {
          kind: 'URL',
          url: 'http://not-https.test',
          labels: { uz: 'a' },
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('bir xil nom — 409', async () => {
    const { service } = build(({ sql }) => {
      if (sql.startsWith('SELECT COUNT')) return [{ total: 1 }];
      if (sql.startsWith('INSERT')) return dup();
      return [];
    });
    await expect(service.create(9, body)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it(`${MAX_TEMPLATES} tadan ortiq shablon saqlanmaydi`, async () => {
    const { service, calls } = build(({ sql }) =>
      sql.startsWith('SELECT COUNT') ? [{ total: MAX_TEMPLATES }] : [],
    );
    await expect(service.create(9, body)).rejects.toThrow(
      /100 tadan oshmasligi/,
    );
    expect(calls.some((call) => call.sql.startsWith('INSERT'))).toBe(false);
  });

  it('yangilash: topilmasa 404, nom bermasa eski nom qoladi, band nom — 409', async () => {
    const missing = build(() => []);
    await expect(missing.service.update(77, body)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const keep = build(({ sql }) =>
      sql.startsWith('SELECT') ? [stored] : { affectedRows: 1 },
    );
    await keep.service.update(4, { ...body, name: undefined });
    const update = keep.calls.find((call) => call.sql.startsWith('UPDATE'));
    expect(update?.params[0]).toBe('Dars bekor');
    expect(update?.params.at(-1)).toBe(4);

    const clash = build(({ sql }) =>
      sql.startsWith('SELECT') ? [stored] : dup(),
    );
    await expect(
      clash.service.update(4, { ...body, name: 'Boshqa' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('ro‘yxat qisqa ma’lumot beradi (to‘liq matnsiz)', async () => {
    const { service } = build(() => [stored]);
    const [row] = await service.list();
    expect(row).toEqual({
      id: 4,
      name: 'Dars bekor',
      type: 'ANNOUNCEMENT',
      languages: ['uz', 'ru'],
      preview: 'Ertaga dars bo‘lmaydi',
      hasButton: true,
      protectContent: false,
      updatedAt: stored.updatedAt,
    });
    expect(row).not.toHaveProperty('texts');
  });

  it('o‘chirish: yo‘q shablon — 404', async () => {
    const { service } = build(() => ({ affectedRows: 0 }));
    await expect(service.remove(5)).rejects.toBeInstanceOf(NotFoundException);
    const ok = build(() => ({ affectedRows: 1 }));
    await expect(ok.service.remove(5)).resolves.toEqual({ id: 5 });
  });
});
