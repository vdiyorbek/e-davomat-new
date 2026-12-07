import 'reflect-metadata';

import { ParentFeedbackService } from './parent-feedback.service';
import type { ParentLink } from './telegram-init-data.guard';

const link = { id: 7, phoneKey: '931234567' } as ParentLink;

function make(overrides: Record<string, unknown[]> = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const dataSource = {
    query: jest.fn((sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      for (const [needle, rows] of Object.entries(overrides))
        if (sql.includes(needle)) return Promise.resolve(rows);
      if (sql.startsWith('INSERT INTO parent_feedback'))
        return Promise.resolve({ insertId: 42 });
      if (sql.includes('COUNT(*) AS total'))
        return Promise.resolve([{ total: 0 }]);
      return Promise.resolve([]);
    }),
  };
  const telegram = { sendMessage: jest.fn().mockResolvedValue(undefined) };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const service = new ParentFeedbackService(
    dataSource as never,
    telegram as never,
    notifications as never,
  );
  return { service, calls, telegram, notifications };
}

describe('ParentFeedbackService', () => {
  it('murojaat yaratadi va bosh administratorlarga bildirishnoma yuboradi', async () => {
    const { service, notifications } = make({
      "FROM users WHERE role = 'SUPER_ADMIN'": [{ id: 1 }, { id: 2 }],
    });
    await expect(
      service.create(link, {
        kind: 'SUGGESTION',
        message: 'Hisobotlar qo‘shilsa yaxshi bo‘lardi',
      }),
    ).resolves.toEqual({ id: 42 });
    const items = (
      notifications.notify.mock.calls[0] as [{ userId: number; type: string }[]]
    )[0];
    expect(items.map((item) => item.userId)).toEqual([1, 2]);
    expect(items[0]?.type).toBe('PARENT_FEEDBACK');
  });

  it('tur, uzunlik, kunlik chegara va takrorni tekshiradi', async () => {
    const { service } = make();
    await expect(
      service.create(link, { kind: 'X', message: 'yetarlicha matn' }),
    ).rejects.toThrow('turi');
    await expect(
      service.create(link, { kind: 'BUG', message: 'ha' }),
    ).rejects.toThrow('qisqa');
    await expect(
      service.create(link, { kind: 'BUG', message: 'a'.repeat(1001) }),
    ).rejects.toThrow('1000');
    const limited = make({ 'createdAt >= DATE_SUB': [{ total: 5 }] });
    await expect(
      limited.service.create(link, { kind: 'BUG', message: 'yetarlicha matn' }),
    ).rejects.toThrow('5 ta');
    const dup = make({ 'AND message = ?': [{ id: 1 }] });
    await expect(
      dup.service.create(link, { kind: 'BUG', message: 'yetarlicha matn' }),
    ).rejects.toThrow('allaqachon');
  });

  it('ota-ona ro‘yxatni ochganda javoblar «ko‘rildi» bo‘ladi', async () => {
    const { service, calls } = make({
      'FROM parent_feedback WHERE linkId': [
        {
          id: 3,
          kind: 'BUG',
          message: 'm',
          status: 'RESOLVED',
          replyText: 'Tuzatildi',
          repliedAt: new Date(),
          parentSeenAt: null,
          createdAt: new Date(),
        },
      ],
    });
    const items = await service.list(link);
    expect(items[0]).toMatchObject({ id: 3, reply: 'Tuzatildi', unseen: true });
    expect(calls.some((c) => c.sql.includes('SET parentSeenAt'))).toBe(true);
  });

  it('javob: saqlanadi va ota-onaga Telegram xabari (Mini App tugmasi bilan) ketadi', async () => {
    process.env.PUBLIC_BASE_URL = 'https://davomat.example.uz';
    const { service, telegram, calls } = make({
      'FROM parent_feedback f JOIN parent_telegram_links l': [
        {
          id: 3,
          message: 'Xato <b>bor</b>',
          status: 'NEW',
          replyText: null,
          chatId: 555,
          language: 'uz',
        },
      ],
    });
    await expect(
      service.adminReply(3, { text: 'Tuzatildi. Rahmat!' }, 1),
    ).resolves.toEqual({ saved: true });
    const update = calls.find((c) => c.sql.includes('UPDATE parent_feedback'));
    expect(update?.params).toEqual(['RESOLVED', 'Tuzatildi. Rahmat!', 1, 3]);
    const [chat, text, extra] = telegram.sendMessage.mock.calls[0] as [
      string,
      string,
      { reply_markup: unknown },
    ];
    expect(chat).toBe('555');
    expect(text).toContain('Tuzatildi. Rahmat!');
    expect(text).toContain('Xato &lt;b&gt;bor&lt;/b&gt;');
    expect(JSON.stringify(extra)).toContain('page=feedback');
  });

  it('o‘zgarishsiz javob rad etiladi; faqat holat o‘zgarsa qisqa xabar', async () => {
    const row = {
      id: 3,
      message: 'm',
      status: 'NEW',
      replyText: null,
      chatId: 555,
      language: 'ru',
    };
    const same = make({
      'FROM parent_feedback f JOIN parent_telegram_links l': [row],
    });
    await expect(
      same.service.adminReply(3, { status: 'NEW' }, 1),
    ).rejects.toThrow('Javob matnini');
    const statusOnly = make({
      'FROM parent_feedback f JOIN parent_telegram_links l': [row],
    });
    await statusOnly.service.adminReply(3, { status: 'IN_PROGRESS' }, 1);
    expect(
      String((statusOnly.telegram.sendMessage.mock.calls[0] as unknown[])[1]),
    ).toContain('рассматривается');
    const missing = make();
    await expect(
      missing.service.adminReply(9, { text: 'x' }, 1),
    ).rejects.toThrow('topilmadi');
  });
});
