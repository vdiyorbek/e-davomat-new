import { faceAiSerial, normalizeFaceAiPush } from './faceai-push.parser';

const NOW = Date.UTC(2026, 11, 7, 5, 0, 0);
const EPOCH = Math.floor(Date.UTC(2026, 11, 7, 4, 59, 0) / 1000);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(200, 1),
]).toString('base64');

const record = (extra: Record<string, unknown> = {}) => ({
  faceId: '12345678901234',
  act: 1,
  datetime: EPOCH,
  image: JPEG,
  ...extra,
});

const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const form = (value: unknown) =>
  Buffer.from(`accessRecord=${encodeURIComponent(JSON.stringify(value))}`);

describe('normalizeFaceAiPush', () => {
  it('xom JSON ni qabul qiladi', () => {
    const result = normalizeFaceAiPush('application/json', json(record()), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.event.pnfl).toBe('12345678901234');
    expect(result.event.eventAt).toBe(new Date(EPOCH * 1000).toISOString());
    expect(result.event.major).toBe(5);
    expect(result.event.minor).toBe(75);
    expect(result.event.picture).not.toBeNull();
  });

  it('urlencoded accessRecord ni qabul qiladi', () => {
    const result = normalizeFaceAiPush(
      'application/x-www-form-urlencoded',
      form(record()),
      NOW,
    );
    expect(result.ok).toBe(true);
  });

  it('data: prefiksli rasmni ham o‘qiydi', () => {
    const result = normalizeFaceAiPush(
      'application/json',
      json(record({ image: `data:image/jpeg;base64,${JPEG}` })),
      NOW,
    );
    expect(result.ok && result.event.picture).toBeTruthy();
  });

  it('rasm bo‘lmasa ham event qabul qilinadi', () => {
    const result = normalizeFaceAiPush(
      'application/json',
      json(record({ image: undefined })),
      NOW,
    );
    expect(result.ok && result.event.picture).toBeNull();
  });

  it('kameradan P prefiksli faceId ham PNFL sifatida o‘qiladi', () => {
    const result = normalizeFaceAiPush(
      'application/json',
      json(record({ faceId: 'P12345678901234' })),
      NOW,
    );
    expect(result.ok && result.event.pnfl).toBe('12345678901234');
  });

  it('tanilmagan yuz va noto‘g‘ri faceId rad etiladi', () => {
    expect(
      normalizeFaceAiPush('application/json', json(record({ act: 0 })), NOW),
    ).toEqual({ ok: false, reason: 'not-recognized' });
    expect(
      normalizeFaceAiPush(
        'application/json',
        json(record({ faceId: '' })),
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'pnfl' });
    expect(
      normalizeFaceAiPush(
        'application/json',
        json(record({ faceId: 'abc' })),
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'pnfl' });
  });

  it('kelajakdagi va noto‘g‘ri vaqtni rad etadi', () => {
    expect(
      normalizeFaceAiPush(
        'application/json',
        json(record({ datetime: EPOCH + 3600 })),
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'time' });
    expect(
      normalizeFaceAiPush(
        'application/json',
        json(record({ datetime: 'x' })),
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'time' });
  });

  it('JSON bo‘lmagan tanani rad etadi', () => {
    expect(
      normalizeFaceAiPush('application/json', Buffer.from('xyz'), NOW),
    ).toEqual({ ok: false, reason: 'format' });
    expect(
      normalizeFaceAiPush('application/json', Buffer.alloc(0), NOW),
    ).toEqual({ ok: false, reason: 'format' });
  });

  it('serialNo deterministik va 16 raqamdan iborat', () => {
    const a = faceAiSerial(EPOCH, '12345678901234');
    expect(a).toBe(faceAiSerial(EPOCH, '12345678901234'));
    expect(a).toMatch(/^\d{16}$/);
    expect(a).not.toBe(faceAiSerial(EPOCH, '12345678901235'));
  });
});
