jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { ParentSenderService } from './parent-sender.service';
import { TelegramError } from './telegram-api.service';

type Row = Record<string, unknown>;

function build(rows: Row[], send: (chat: string) => Promise<void>) {
  const updates: string[] = [];
  const dataSource = {
    query: jest.fn((sql: string) => {
      if (sql.includes("m.kind <> 'BROADCAST'")) return Promise.resolve(rows);
      if (sql.includes("m.kind = 'BROADCAST'")) return Promise.resolve([]);
      if (sql.includes('UPDATE parent_messages')) updates.push(sql);
      return Promise.resolve([]);
    }),
  };
  const telegram = {
    configured: true,
    sendMessage: (chat: string) => send(chat),
    sendPhoto: (chat: string) => send(chat),
  };
  const photos = { photoPath: () => null };
  const billing = {
    isBillable: () => false,
    allow: () => Promise.resolve(true),
    recordUse: () => Promise.resolve(),
  };
  const service = new ParentSenderService(
    dataSource as never,
    telegram as never,
    photos as never,
    billing as never,
    { getInt: () => 8 } as never,
  );
  // Rasm olish: bu testda kerak emas.
  (service as unknown as { photoOf: () => Promise<null> }).photoOf = () =>
    Promise.resolve(null);
  return { service, updates };
}

const row = (id: number, chat: string): Row => ({
  id,
  kind: 'ARRIVED',
  personId: id,
  payload: JSON.stringify({ name: 'Ali', time: '08:00' }),
  attempts: 0,
  linkId: id,
  chatId: chat,
  language: 'uz',
});

describe('Ota-onalarga xabar yuborish: parallel', () => {
  it('turli chatlarga bir vaqtda yuboradi (ketma-ket emas)', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i + 1, `c${i}`));
    let active = 0;
    let peak = 0;
    const { service } = build(rows, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active--;
    });
    const started = Date.now();
    await service.tick();
    const took = Date.now() - started;
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(20);
    // 40 ta xabar × (20 ms + 40 ms pauza) ketma-ket ≈ 2400 ms bo‘lardi.
    expect(took).toBeLessThan(1500);
  });

  it('bir chatning xabarlari ketma-ket (bir vaqtda ikkita emas)', async () => {
    const rows = [row(1, 'same'), row(2, 'same'), row(3, 'same')];
    let active = 0;
    let peak = 0;
    const { service } = build(rows, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
    });
    await service.tick();
    expect(peak).toBe(1);
  });

  it('429 kelsa qolgan xabarlar shu tickda yuborilmaydi', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(i + 1, `c${i}`));
    let calls = 0;
    const { service } = build(rows, () => {
      calls++;
      return calls === 3
        ? Promise.reject(new TelegramError('Too Many Requests', 429, 5))
        : Promise.resolve();
    });
    await service.tick();
    expect(calls).toBeLessThan(30);
  });
});
