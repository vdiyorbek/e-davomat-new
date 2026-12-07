jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { BroadcastAttachment } from './parent-broadcast-attachment';
import { ParentSenderService } from './parent-sender.service';
import { TelegramError } from './telegram-api.service';

interface Call {
  chatId: string;
  source: unknown;
  caption?: string;
}

function build(failWith?: TelegramError) {
  const media: Call[] = [];
  const messages: string[] = [];
  const queries: unknown[][] = [];
  let uploads = 0;
  const telegram = {
    sendMedia: (
      chatId: string,
      _kind: string,
      source: unknown,
      options: { caption?: string },
    ) => {
      if (failWith && typeof source === 'string')
        return Promise.reject(failWith);
      media.push({ chatId, source, caption: options.caption });
      if (Buffer.isBuffer(source)) uploads += 1;
      return Promise.resolve('FILE_ID_1');
    },
    sendMessage: (_chat: string, text: string) => {
      messages.push(text);
      return Promise.resolve();
    },
  };
  const dataSource = {
    query: (sql: string, params: unknown[]) => {
      queries.push([sql, params]);
      return Promise.resolve([]);
    },
  };
  const service = new ParentSenderService(
    dataSource as never,
    telegram as never,
    {} as never,
    {} as never,
    { getInt: () => 8 } as never,
  );
  const send = (attachment: BroadcastAttachment, text: string, chat = '1') =>
    (
      service as unknown as {
        sendWithAttachment: (
          chat: string,
          id: number,
          attachment: BroadcastAttachment,
          text: string,
        ) => Promise<void>;
      }
    ).sendWithAttachment(chat, 7, attachment, text);
  return { send, media, messages, queries, uploads: () => uploads };
}

describe('broadcast attachment sender', () => {
  const file = 'test-attachment.pdf';
  const attachment = (): BroadcastAttachment => ({
    kind: 'document',
    file,
    name: 'e.pdf',
    mime: 'application/pdf',
    size: 5,
  });

  beforeAll(async () => {
    const dir = join(process.cwd(), 'uploads', 'broadcasts');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, file), Buffer.from('%PDF-1'));
  });

  it('birinchi marta yuklaydi, file_id ni saqlaydi, keyingilarga id bilan yuboradi', async () => {
    const t = build();
    const a = attachment();
    await t.send(a, 'qisqa matn', '1');
    await t.send(a, 'qisqa matn', '2');
    await t.send(a, 'qisqa matn', '3');
    expect(t.uploads()).toBe(1);
    expect(t.media.map((m) => typeof m.source)).toEqual([
      'object',
      'string',
      'string',
    ]);
    expect(t.media[1].source).toBe('FILE_ID_1');
    expect(t.media.every((m) => m.caption === 'qisqa matn')).toBe(true);
    expect(t.messages).toHaveLength(0);
    expect(t.queries).toHaveLength(1); // file_id bazaga bir marta yoziladi
  });

  it('matn 1024 belgidan uzun bo‘lsa — fayl, keyin alohida matn', async () => {
    const t = build();
    await t.send(attachment(), 'x'.repeat(1025));
    expect(t.media[0].caption).toBeUndefined();
    expect(t.messages).toEqual(['x'.repeat(1025)]);
  });

  it('eskirgan file_id (400) qayta yuklashga olib keladi, ota-ona bloklanmaydi', async () => {
    const t = build(
      new TelegramError('Bad Request: wrong file identifier', 400),
    );
    const a = { ...attachment(), fileId: 'OLD' };
    await t.send(a, 'matn');
    expect(t.uploads()).toBe(1);
    expect(a.fileId).toBe('FILE_ID_1');
  });
});
