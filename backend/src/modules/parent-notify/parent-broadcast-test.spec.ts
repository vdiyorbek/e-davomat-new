import { BadRequestException } from '@nestjs/common';

import { ParentBroadcastService } from './parent-broadcast.service';
import { composeBroadcast } from './parent-broadcast-texts';
import { TelegramError } from './telegram-api.service';

interface Sent {
  method: 'message' | 'media';
  chatId: string;
  text?: string;
  extra?: Record<string, unknown>;
  caption?: string;
  kind?: string;
  replyMarkup?: Record<string, unknown>;
  protect?: boolean;
}

interface Options {
  configured?: boolean;
  link?: Record<string, unknown> | null;
  failMessage?: TelegramError;
  failNote?: boolean;
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32),
]);

function build(options: Options = {}) {
  const sent: Sent[] = [];
  const queries: string[] = [];
  const link =
    options.link === undefined
      ? { telegramUserId: '777', telegramUsername: 'admin_tg', language: 'ru' }
      : options.link;
  const telegram = {
    configured: options.configured ?? true,
    sendMessage: (
      chatId: string,
      text: string,
      extra: Record<string, unknown> = {},
    ) => {
      const isNote = text.includes('🧪');
      if (isNote && options.failNote) return Promise.reject(new Error('x'));
      if (!isNote && options.failMessage)
        return Promise.reject(options.failMessage);
      sent.push({ method: 'message', chatId, text, extra });
      return Promise.resolve({});
    },
    sendMedia: (
      chatId: string,
      kind: string,
      _source: unknown,
      media: {
        caption?: string;
        replyMarkup?: Record<string, unknown>;
        protectContent?: boolean;
      },
    ) => {
      if (options.failMessage) return Promise.reject(options.failMessage);
      sent.push({
        method: 'media',
        chatId,
        kind,
        caption: media.caption,
        replyMarkup: media.replyMarkup,
        protect: media.protectContent,
      });
      return Promise.resolve('FILE_ID');
    },
  };
  const dataSource = {
    query: (sql: string) => {
      queries.push(sql);
      return Promise.resolve(link ? [link] : []);
    },
  };
  const service = new ParentBroadcastService(
    dataSource as never,
    {} as never,
    telegram as never,
  );
  return { service, sent, queries };
}

const texts = {
  uz: {
    title: 'Ertaga dars yo‘q',
    body: 'Hurmatli ota-onalar, <ertaga> dars bo‘lmaydi & hokazo.',
  },
  ru: { body: 'Завтра занятий нет.' },
};

describe('ParentBroadcastService.sendTest (o‘zimga sinov)', () => {
  beforeAll(() => {
    process.env.PUBLIC_BASE_URL = 'https://edu.example.test';
  });

  it('matnni ota-onaga boradigan ko‘rinishda administratorning Telegramiga yuboradi', async () => {
    const { service, sent, queries } = build();
    const button = {
      kind: 'URL',
      url: 'https://example.test/a',
      labels: { uz: 'Batafsil', ru: 'Подробнее' },
    };
    const result = await service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts: JSON.stringify(texts),
      button: JSON.stringify(button),
      protectContent: 'true',
      language: 'ru',
    });

    expect(result).toEqual({
      ok: true,
      language: 'ru',
      fallback: false,
      username: 'admin_tg',
    });
    expect(sent[0]).toMatchObject({
      method: 'message',
      chatId: '777',
      text: composeBroadcast('ru', 'ANNOUNCEMENT', texts),
      extra: {
        protect_content: true,
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Подробнее', url: 'https://example.test/a' }],
          ],
        },
      },
    });
    // HTML belgilar xavfsizlantirilgan (ota-onaga ham shunday boradi).
    expect(composeBroadcast('uz', 'ANNOUNCEMENT', texts)).toContain(
      '&lt;ertaga&gt;',
    );
    // Oxirida sinov izohi (administratorning tilida).
    expect(sent.at(-1)?.text).toContain('🧪');
    expect(sent.at(-1)?.text).toContain('Язык: Русский');
    // Faqat administratorning ulanishi o‘qiladi — bazaga hech narsa yozilmaydi.
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^\s*SELECT/);
  });

  it('forward taqiqi o‘chirilganda protect_content yuborilmaydi', async () => {
    const { service, sent } = build();
    await service.sendTest(5, {
      type: 'INFO',
      texts,
      protectContent: false,
      language: 'uz',
    });
    expect(sent[0]?.extra).toEqual({});
  });

  it('tilda matn yo‘q bo‘lsa — ota-onaga ham o‘zbekcha boradi va izohda aytiladi', async () => {
    const { service, sent } = build();
    const result = await service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'en',
    });
    expect(result.fallback).toBe(true);
    expect(sent[0]?.text).toBe(composeBroadcast('en', 'ANNOUNCEMENT', texts));
    expect(sent[0]?.text).toContain('Hurmatli ota-onalar');
    // Izoh administratorning Telegram tilida (fixture: ru).
    expect(sent.at(-1)?.text).toContain('узбекский текст');
  });

  it('noma’lum til o‘zbekcha hisoblanadi', async () => {
    const { service } = build();
    const result = await service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'xx',
    });
    expect(result.language).toBe('uz');
  });

  it('fayl bilan: qisqa matn izohda, tugma fayl bilan birga ketadi', async () => {
    const { service, sent } = build();
    await service.sendTest(
      5,
      {
        type: 'ANNOUNCEMENT',
        texts,
        language: 'uz',
        button: { kind: 'CABINET', labels: { uz: 'Kabinet' } },
      },
      { buffer: PNG, originalname: 'C:\\fake\\poster.png' },
    );
    const media = sent.find((item) => item.method === 'media');
    expect(media).toMatchObject({ kind: 'photo', protect: true });
    expect(media?.caption).toBe(composeBroadcast('uz', 'ANNOUNCEMENT', texts));
    expect(media?.replyMarkup).toEqual({
      inline_keyboard: [
        [
          {
            text: 'Kabinet',
            web_app: { url: 'https://edu.example.test/parent' },
          },
        ],
      ],
    });
    expect(
      sent.filter(
        (item) => item.method === 'message' && !item.text?.includes('🧪'),
      ),
    ).toHaveLength(0);
  });

  it('fayl bilan: uzun matn (1024 dan ortiq) fayldan keyin alohida xabarda, tugma shu xabarda', async () => {
    const { service, sent } = build();
    const long = { uz: { body: 'a'.repeat(1500) } };
    await service.sendTest(
      5,
      {
        type: 'ANNOUNCEMENT',
        texts: long,
        language: 'uz',
        button: {
          kind: 'URL',
          url: 'https://example.test/x',
          labels: { uz: 'Ochish' },
        },
      },
      { buffer: PNG, originalname: 'a.png' },
    );
    const media = sent.find((item) => item.method === 'media');
    expect(media?.caption).toBeUndefined();
    expect(media?.replyMarkup).toBeUndefined();
    const follow = sent.find(
      (item) => item.method === 'message' && !item.text?.includes('🧪'),
    );
    expect(follow?.text).toBe(composeBroadcast('uz', 'ANNOUNCEMENT', long));
    expect(follow?.extra).toMatchObject({
      reply_markup: { inline_keyboard: [[{ text: 'Ochish' }]] },
      protect_content: true,
    });
  });

  it('Telegram ulanmagan bo‘lsa — aniq xabar va kod bilan 400', async () => {
    const { service, sent } = build({ link: null });
    const promise = service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'uz',
    });
    await expect(promise).rejects.toBeInstanceOf(BadRequestException);
    await expect(promise).rejects.toMatchObject({
      response: { code: 'TELEGRAM_NOT_LINKED' },
    });
    expect(sent).toHaveLength(0);
  });

  it('bot sozlanmagan bo‘lsa — 400', async () => {
    const { service } = build({ configured: false });
    await expect(
      service.sendTest(5, { type: 'ANNOUNCEMENT', texts, language: 'uz' }),
    ).rejects.toThrow(/bot hali sozlanmagan/);
  });

  it('matn noto‘g‘ri bo‘lsa Telegramga hech narsa yuborilmaydi', async () => {
    const { service, sent, queries } = build();
    await expect(
      service.sendTest(5, {
        type: 'ANNOUNCEMENT',
        texts: { ru: { body: 'faqat ruscha' } },
      }),
    ).rejects.toThrow(/O‘zbekcha matn majburiy/);
    await expect(service.sendTest(5, { type: 'NOPE', texts })).rejects.toThrow(
      /Xabar turi noto‘g‘ri/,
    );
    await expect(
      service.sendTest(
        5,
        { type: 'INFO', texts },
        {
          buffer: Buffer.from('not a real file at all'),
          originalname: 'x.exe',
        },
      ),
    ).rejects.toThrow(/Fayl turi/);
    expect(sent).toHaveLength(0);
    expect(queries).toHaveLength(0);
  });

  it('Telegram rad etsa (bot bloklangan) — sababi bilan 400, izoh yuborilmaydi', async () => {
    const { service, sent } = build({
      failMessage: new TelegramError(
        'Forbidden: bot was blocked by the user',
        403,
      ),
    });
    const promise = service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'uz',
    });
    await expect(promise).rejects.toThrow(
      /bot bloklangan.*bot was blocked by the user/,
    );
    expect(sent).toHaveLength(0);
  });

  it('tugma manzili Telegramga yoqmasa — Telegram sababi ko‘rsatiladi', async () => {
    const { service } = build({
      failMessage: new TelegramError('Bad Request: BUTTON_URL_INVALID', 400),
    });
    await expect(
      service.sendTest(5, { type: 'ANNOUNCEMENT', texts, language: 'uz' }),
    ).rejects.toThrow(
      'Telegram xabarni qabul qilmadi: Bad Request: BUTTON_URL_INVALID',
    );
  });

  it('izoh yuborilmasa ham sinov muvaffaqiyatli hisoblanadi', async () => {
    const { service } = build({ failNote: true });
    const result = await service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'uz',
    });
    expect(result.ok).toBe(true);
  });
});

describe('ParentBroadcastService.testTarget (sinov paneli)', () => {
  it('ulangan bo‘lsa — foydalanuvchi nomi bilan, faqat o‘qish so‘rovi', async () => {
    const { service, sent, queries } = build();
    const result = await service.testTarget(5);
    expect(result).toEqual({
      botConfigured: true,
      linked: true,
      username: 'admin_tg',
    });
    expect(sent).toHaveLength(0);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^\s*SELECT/);
  });

  it('foydalanuvchi nomi yo‘q ulanish ham «ulangan» hisoblanadi', async () => {
    const { service } = build({
      link: { telegramUserId: '777', telegramUsername: null, language: 'uz' },
    });
    expect(await service.testTarget(5)).toEqual({
      botConfigured: true,
      linked: true,
      username: null,
    });
  });

  it('ulanmagan bo‘lsa — linked: false', async () => {
    const { service } = build({ link: null });
    expect(await service.testTarget(5)).toEqual({
      botConfigured: true,
      linked: false,
      username: null,
    });
  });

  it('bot sozlanmagan bo‘lsa — botConfigured: false (xato tashlanmaydi)', async () => {
    const { service } = build({ configured: false });
    expect(await service.testTarget(5)).toMatchObject({
      botConfigured: false,
      linked: true,
    });
  });

  it('sendTest bilan bir xil hisobni tanlaydi (bir xil so‘rov, bir xil foydalanuvchi)', async () => {
    const first = build();
    await first.service.testTarget(5);
    const second = build();
    await second.service.sendTest(5, {
      type: 'ANNOUNCEMENT',
      texts,
      language: 'uz',
    });
    expect(first.queries[0]).toBe(second.queries[0]);
  });
});
