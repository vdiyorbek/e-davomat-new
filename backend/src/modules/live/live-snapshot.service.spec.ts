import {
  BadGatewayException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import axios from 'axios';

import { TerminalBrand } from '../terminals/enums/terminal-brand.enum';
import {
  FaceAiConnectError,
  FaceAiStreamReplyError,
} from '../terminals/faceai.http';
import type { FaceAiService } from '../terminals/faceai.service';
import {
  DIGEST_REJECTED_MESSAGE,
  resetDigestSessions,
} from '../terminals/helpers/digest-auth';
import type { TerminalCryptoService } from '../terminals/terminal-crypto.service';
import type { Terminal } from '../terminals/terminal.entity';
import { makeFakeJpeg } from '../terminals/testing/faceai-fake-camera.testkit';
import {
  describeSnapshotFailure,
  LiveSnapshotService,
} from './live-snapshot.service';

type Camera = Terminal & { passwordEncrypted: string };
type Internals = { fetch: (terminal: Camera) => Promise<Buffer> };

const JPEG = makeFakeJpeg(500);

function terminal(id: number, brand: TerminalBrand): Camera {
  return {
    id,
    brand,
    host: '10.10.13.221',
    port: 80,
    protocol: 'HTTP',
    passwordEncrypted: 'x',
  } as unknown as Camera;
}

function build() {
  const faceAi = { snapshot: jest.fn().mockResolvedValue(JPEG) };
  const crypto = { decrypt: jest.fn().mockReturnValue('secret') };
  const service = new LiveSnapshotService(
    crypto as unknown as TerminalCryptoService,
    faceAi as unknown as FaceAiService,
  );
  // Hikvision yo‘li (ISAPI + Digest) o‘zgarmagan: bu yerda faqat unga yo‘naltirilishi tekshiriladi.
  const hikvision = jest
    .spyOn(service as unknown as Internals, 'fetch')
    .mockResolvedValue(JPEG);
  return { service, faceAi, hikvision };
}

describe('LiveSnapshotService', () => {
  let now = 1_000_000;

  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('FaceAI terminali kadrini FaceAI kamerasidan oladi, Hikvision yo‘liga tegmaydi', async () => {
    const { service, faceAi, hikvision } = build();
    const camera = terminal(1, TerminalBrand.FACEAI);

    await expect(service.snapshot(camera)).resolves.toBe(JPEG);

    expect(faceAi.snapshot).toHaveBeenCalledTimes(1);
    expect(faceAi.snapshot).toHaveBeenCalledWith(camera);
    expect(hikvision).not.toHaveBeenCalled();
  });

  it('Hikvision terminali avvalgidek ISAPI yo‘liga boradi', async () => {
    const { service, faceAi, hikvision } = build();
    const camera = terminal(2, TerminalBrand.HIKVISION);

    await expect(service.snapshot(camera)).resolves.toBe(JPEG);

    expect(hikvision).toHaveBeenCalledTimes(1);
    expect(hikvision).toHaveBeenCalledWith(camera);
    expect(faceAi.snapshot).not.toHaveBeenCalled();
  });

  it('bir terminalni ko‘p kishi ko‘rsa ham kameraga bitta so‘rov ketadi', async () => {
    const { service, faceAi } = build();
    const camera = terminal(1, TerminalBrand.FACEAI);

    const frames = await Promise.all([
      service.snapshot(camera),
      service.snapshot(camera),
      service.snapshot(camera),
    ]);

    expect(frames).toEqual([JPEG, JPEG, JPEG]);
    expect(faceAi.snapshot).toHaveBeenCalledTimes(1);
  });

  it('keshlash oynasi: FaceAI uchun 500 ms, Hikvision uchun 400 ms', async () => {
    const { service, faceAi, hikvision } = build();
    const faceCamera = terminal(1, TerminalBrand.FACEAI);
    const hikCamera = terminal(2, TerminalBrand.HIKVISION);

    await service.snapshot(faceCamera);
    await service.snapshot(hikCamera);

    now += 450;
    await service.snapshot(faceCamera);
    await service.snapshot(hikCamera);
    expect(faceAi.snapshot).toHaveBeenCalledTimes(1); // 450 < 500: keshdan
    expect(hikvision).toHaveBeenCalledTimes(2); // 450 >= 400: yangi so‘rov

    now += 100;
    await service.snapshot(faceCamera);
    expect(faceAi.snapshot).toHaveBeenCalledTimes(2); // 550 >= 500
  });

  it('ulanib bo‘lmasa 502 beradi va kamera manzilini (VPN IP) ko‘rsatmaydi', async () => {
    const { service, faceAi } = build();
    faceAi.snapshot.mockRejectedValue(
      new FaceAiConnectError(
        'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:80',
      ),
    );

    const failure: unknown = await service
      .snapshot(terminal(1, TerminalBrand.FACEAI))
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadGatewayException);
    expect((failure as BadGatewayException).message).toBe(
      'Terminal kamerasiga ulanib bo‘lmadi',
    );
  });

  it('boshqa xatoda kamera aytgan sababni 502 bilan qaytaradi', async () => {
    const { service, faceAi } = build();
    faceAi.snapshot.mockRejectedValue(
      new Error('Kamera kadr olishni qo‘llab-quvvatlamaydi (HTTP 404)'),
    );

    await expect(
      service.snapshot(terminal(1, TerminalBrand.FACEAI)),
    ).rejects.toThrow(
      new BadGatewayException(
        'Kamera kadr olishni qo‘llab-quvvatlamaydi (HTTP 404)',
      ),
    );
  });

  it('xato keshda qolmaydi: keyingi so‘rov kameraga qayta boradi', async () => {
    const { service, faceAi } = build();
    const camera = terminal(1, TerminalBrand.FACEAI);
    faceAi.snapshot.mockRejectedValueOnce(new Error('vaqtincha'));

    await expect(service.snapshot(camera)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    await expect(service.snapshot(camera)).resolves.toBe(JPEG);
    expect(faceAi.snapshot).toHaveBeenCalledTimes(2);
  });

  it('bir vaqtdagi so‘rovlar soni 50 bilan cheklangan, tugagach joy bo‘shaydi', async () => {
    const { service, faceAi } = build();
    const release: Array<() => void> = [];
    faceAi.snapshot.mockImplementation(
      () =>
        new Promise<Buffer>((resolve) => {
          release.push(() => resolve(JPEG));
        }),
    );

    const pending = Array.from({ length: 50 }, (_, index) =>
      service.snapshot(terminal(100 + index, TerminalBrand.FACEAI)),
    );
    expect(() => service.snapshot(terminal(999, TerminalBrand.FACEAI))).toThrow(
      ServiceUnavailableException,
    );

    release.forEach((done) => done());
    await Promise.all(pending);

    faceAi.snapshot.mockResolvedValue(JPEG);
    await expect(
      service.snapshot(terminal(999, TerminalBrand.FACEAI)),
    ).resolves.toBe(JPEG);
  });

  it('xatolar so‘rovlar hisobini buzmaydi (50 ta ketma-ket xatodan keyin ham ishlaydi)', async () => {
    const { service, faceAi } = build();
    faceAi.snapshot.mockRejectedValue(new Error('o‘chiq'));

    for (let index = 0; index < 60; index++) {
      await expect(
        service.snapshot(terminal(500 + index, TerminalBrand.FACEAI)),
      ).rejects.toBeInstanceOf(BadGatewayException);
    }

    faceAi.snapshot.mockResolvedValue(JPEG);
    await expect(
      service.snapshot(terminal(1, TerminalBrand.FACEAI)),
    ).resolves.toBe(JPEG);
  });
});

function axiosError(code: string, message: string): Error {
  return Object.assign(new Error(message), { isAxiosError: true, code });
}

describe('describeSnapshotFailure: kadr olinmagan sabab matni', () => {
  const reason = (error: unknown) => describeSnapshotFailure(error).message;

  it('tarmoq xatolari alohida tushunarli matn oladi (manzilsiz)', () => {
    const cases: Array<[string, string]> = [
      ['ECONNABORTED', 'Terminal javob bermadi (vaqt tugadi)'],
      ['ETIMEDOUT', 'Terminal javob bermadi (vaqt tugadi)'],
      [
        'ECONNREFUSED',
        'Terminal ulanishni rad etdi: port noto‘g‘ri yoki terminal o‘chiq',
      ],
      [
        'EHOSTUNREACH',
        'Terminalga tarmoq orqali yetib bo‘lmadi: VPN yoki marshrutni tekshiring',
      ],
      [
        'ENETUNREACH',
        'Terminalga tarmoq orqali yetib bo‘lmadi: VPN yoki marshrutni tekshiring',
      ],
      ['ECONNRESET', 'Terminal ulanishni uzib yubordi'],
      ['ENOTFOUND', 'Terminal manzili topilmadi: host nomini tekshiring'],
    ];
    for (const [code, expected] of cases) {
      const message = reason(
        axiosError(code, `${code} 10.10.11.68:80 (ichki matn)`),
      );
      expect(message).toBe(expected);
      expect(message).not.toMatch(/10\.10\.11\.68/);
    }
  });

  it('HTTPS sertifikati va HTTP bo‘lmagan javob', () => {
    expect(
      reason(axiosError('DEPTH_ZERO_SELF_SIGNED_CERT', 'self signed')),
    ).toContain('HTTPS');
    expect(reason(axiosError('ERR_TLS_CERT_ALTNAME_INVALID', 'x'))).toContain(
      'HTTPS',
    );
    expect(reason(axiosError('HPE_INVALID_CONSTANT', 'Parse Error'))).toContain(
      'port noto‘g‘ri',
    );
  });

  it('o‘z xabarlarimiz (parol rad etilgan, Digest, parol ochilmadi) o‘zgarishsiz', () => {
    const rejected = `${DIGEST_REJECTED_MESSAGE} (qayta urinish 4 daqiqadan keyin)`;
    expect(describeSnapshotFailure(new Error(rejected))).toEqual({
      code: 'AUTH',
      message: rejected,
    });
    expect(reason(new Error('Terminal Digest ma’lumotini qaytarmadi'))).toBe(
      'Terminal Digest ma’lumotini qaytarmadi',
    );
    expect(
      reason(new Error('Terminalning Digest qop turi qo‘llab-quvvatlanmaydi')),
    ).toBe('Terminalning Digest qop turi qo‘llab-quvvatlanmaydi');
    expect(reason(new Error('Terminal parolini ochib bo‘lmadi'))).toBe(
      'Terminal parolini ochib bo‘lmadi',
    );
  });

  it('noma’lum xato va manzil bo‘lgan xabar — umumiy matn (manzil ko‘rsatilmaydi)', () => {
    const generic = 'Terminal kamerasiga ulanib bo‘lmadi';
    expect(reason(new Error('nimadir buzildi'))).toBe(generic);
    expect(reason('satr')).toBe(generic);
    expect(reason(new Error('Terminal 10.10.11.68 javob bermadi'))).toBe(
      generic,
    );
  });
});

describe('LiveSnapshotService: Hikvision kadri xatolari (haqiqiy yo‘l, axios soxta)', () => {
  let now = 5_000_000;
  const spyOnWarn = () =>
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  let warn: ReturnType<typeof spyOnWarn>;
  /** Logga yozilgan satrlar. */
  const lines = () => warn.mock.calls.map((call) => String(call[0]));

  const hik = (id: number): Camera =>
    ({
      id,
      name: `KIRISH ${id}`,
      brand: TerminalBrand.HIKVISION,
      host: '10.10.11.68',
      port: 80,
      protocol: 'HTTP',
      username: 'admin',
      passwordEncrypted: 'x',
    }) as unknown as Camera;

  function buildReal() {
    const crypto = { decrypt: jest.fn().mockReturnValue('secret') };
    return new LiveSnapshotService(
      crypto as unknown as TerminalCryptoService,
      { snapshot: jest.fn() } as unknown as FaceAiService,
    );
  }

  const reasonOf = async (promise: Promise<Buffer>): Promise<string> => {
    const failure: unknown = await promise.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BadGatewayException);
    return (failure as BadGatewayException).message;
  };

  const challenge = {
    'www-authenticate': 'Digest realm="DS", nonce="abc123", qop="auth"',
  };

  beforeEach(() => {
    now = 5_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    warn = spyOnWarn();
    resetDigestSessions();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    resetDigestSessions();
  });

  it('timeout: «ulanib bo‘lmadi» o‘rniga aniq sabab; manzil sahifaga chiqmaydi, logda bor', async () => {
    jest
      .spyOn(axios, 'get')
      .mockRejectedValue(
        axiosError('ECONNABORTED', 'timeout of 5000ms exceeded'),
      );

    const message = await reasonOf(buildReal().snapshot(hik(7)));

    expect(message).toBe('Terminal javob bermadi (vaqt tugadi)');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(lines()[0]).toContain('terminal=7 (KIRISH 7)');
    expect(lines()[0]).toContain('sabab=TIMEOUT');
  });

  it('ulanish rad etilsa: sabab kodi logda, xom xabar (IP bilan) faqat logda', async () => {
    jest
      .spyOn(axios, 'get')
      .mockRejectedValue(
        axiosError('ECONNREFUSED', 'connect ECONNREFUSED 10.10.11.68:80'),
      );

    const message = await reasonOf(buildReal().snapshot(hik(8)));

    expect(message).not.toContain('10.10.11.68');
    expect(lines()[0]).toContain('sabab=REFUSED');
    expect(lines()[0]).toContain('10.10.11.68:80');
  });

  it('log cheklangan: bir terminal va bir sabab uchun daqiqasiga bitta yozuv', async () => {
    jest
      .spyOn(axios, 'get')
      .mockRejectedValue(axiosError('ECONNABORTED', 'timeout'));
    const service = buildReal();

    for (let index = 0; index < 30; index++) {
      await reasonOf(service.snapshot(hik(9)));
      now += 300; // sahifa ~3 marta/s so‘raydi
    }
    // 30 × 300 ms = 9 s: hammasi bir daqiqa ichida.
    expect(warn).toHaveBeenCalledTimes(1);

    await reasonOf(service.snapshot(hik(10))); // boshqa terminal — alohida yozuv
    expect(warn).toHaveBeenCalledTimes(2);

    now += 61_000;
    await reasonOf(service.snapshot(hik(9)));
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('parol rad etilsa: avval 401 sababi, keyin sovish davri xabari (qayta urinish daqiqalari bilan) — «ulanib bo‘lmadi» emas', async () => {
    const get = jest.spyOn(axios, 'get').mockResolvedValue({
      status: 401,
      headers: challenge,
      data: new ArrayBuffer(0),
    });
    const service = buildReal();

    expect(await reasonOf(service.snapshot(hik(11)))).toBe(
      DIGEST_REJECTED_MESSAGE,
    );
    expect(get).toHaveBeenCalledTimes(2); // challenge + avtorizatsiyali urinish

    now += 500;
    const cooling = await reasonOf(service.snapshot(hik(11)));
    expect(cooling).toContain(DIGEST_REJECTED_MESSAGE);
    expect(cooling).toContain('qayta urinish 5 daqiqadan keyin');
    expect(get).toHaveBeenCalledTimes(2); // terminalga yana urinilmadi (qulflanib qolmasligi uchun)
    expect(lines().join(' | ')).toContain('sabab=AUTH');
  });

  it('boshqa holatlar: 404 qo‘llab-quvvatlanmaydi, 500 holati, JPEG emas, muvaffaqiyat', async () => {
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.alloc(400),
    ]);
    const get = jest.spyOn(axios, 'get');
    const service = buildReal();

    get.mockResolvedValueOnce({
      status: 404,
      headers: {},
      data: new ArrayBuffer(0),
    });
    expect(await reasonOf(service.snapshot(hik(21)))).toBe(
      'Terminal kamera kadrini qo‘llab-quvvatlamaydi',
    );

    get.mockResolvedValueOnce({
      status: 500,
      headers: {},
      data: new ArrayBuffer(0),
    });
    expect(await reasonOf(service.snapshot(hik(22)))).toBe(
      'Kamera so‘rovi HTTP 500 bilan tugadi',
    );

    get.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: Buffer.alloc(500, 1),
    });
    expect(await reasonOf(service.snapshot(hik(23)))).toBe(
      'Terminal JPEG kadr qaytarmadi',
    );

    get.mockResolvedValueOnce({ status: 200, headers: {}, data: jpeg });
    await expect(service.snapshot(hik(24))).resolves.toEqual(jpeg);
  });

  it('FaceAI kadri xatosi ham logga yoziladi (sabab kodi bilan), sahifaga manzilsiz chiqadi', async () => {
    const faceAi = {
      snapshot: jest
        .fn()
        .mockRejectedValue(
          new FaceAiConnectError(
            'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:8200',
          ),
        ),
    };
    const service = new LiveSnapshotService(
      { decrypt: jest.fn() } as unknown as TerminalCryptoService,
      faceAi as unknown as FaceAiService,
    );
    const camera = { ...hik(31), brand: TerminalBrand.FACEAI } as Camera;

    expect(await reasonOf(service.snapshot(camera))).toBe(
      'Terminal kamerasiga ulanib bo‘lmadi',
    );
    expect(lines()[0]).toContain('sabab=CONNECT');
    expect(lines()[0]).toContain('10.10.13.221:8200');
  });

  it('FaceAI kamerasi kadr o‘rniga veb-sahifa qaytarsa: sahifada qisqa xabar, logda javob boshi', async () => {
    const faceAi = {
      snapshot: jest
        .fn()
        .mockRejectedValue(
          new Error(
            'Kamera JPEG kadr qaytarmadi (136670 bayt: HTTP/1.1 200 OK..Content-Type: text/html..<!DOCTYPE html>)',
          ),
        ),
    };
    const service = new LiveSnapshotService(
      { decrypt: jest.fn() } as unknown as TerminalCryptoService,
      faceAi as unknown as FaceAiService,
    );
    const camera = { ...hik(32), brand: TerminalBrand.FACEAI } as Camera;

    expect(await reasonOf(service.snapshot(camera))).toBe(
      'Kamera kadr o‘rniga rasm bo‘lmagan javob qaytardi',
    );
    expect(lines()[0]).toContain('sabab=NOT_IMAGE');
    expect(lines()[0]).toContain('Content-Type: text/html');
    expect(lines()[0]).toContain('136670 bayt');
  });

  it('FaceAI kamerasi kadr o‘rniga video oqimi yuborsa: sahifada qisqa sabab (manzilsiz), logda STREAM kodi', async () => {
    const faceAi = {
      snapshot: jest
        .fn()
        .mockRejectedValue(
          new FaceAiStreamReplyError(
            'Kamera kadr o‘rniga video oqimi yubordi',
            4,
            '.~-T$.....-L...G.Fe%:..Y',
          ),
        ),
    };
    const service = new LiveSnapshotService(
      { decrypt: jest.fn() } as unknown as TerminalCryptoService,
      faceAi as unknown as FaceAiService,
    );
    const camera = { ...hik(34), brand: TerminalBrand.FACEAI } as Camera;

    expect(await reasonOf(service.snapshot(camera))).toBe(
      'Kamera kadr o‘rniga video oqimi yubordi',
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(lines()[0]).toContain('terminal=34 (KIRISH 34)');
    expect(lines()[0]).toContain('sabab=STREAM');
    expect(lines()[0]).not.toContain('sabab=FACEAI');
  });

  it('FaceAI kamerasining boshqa xabarlari (masalan, 404) sahifaga o‘z holicha chiqadi', async () => {
    const faceAi = {
      snapshot: jest
        .fn()
        .mockRejectedValue(
          new Error('Kamera kadr olishni qo‘llab-quvvatlamaydi (HTTP 404)'),
        ),
    };
    const service = new LiveSnapshotService(
      { decrypt: jest.fn() } as unknown as TerminalCryptoService,
      faceAi as unknown as FaceAiService,
    );
    const camera = { ...hik(33), brand: TerminalBrand.FACEAI } as Camera;

    expect(await reasonOf(service.snapshot(camera))).toBe(
      'Kamera kadr olishni qo‘llab-quvvatlamaydi (HTTP 404)',
    );
    expect(lines()[0]).toContain('sabab=FACEAI');
  });
});
