import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { withCameraErrors } from './faceai-http-errors';
import { FaceAiConnectError } from './faceai.http';

describe('withCameraErrors', () => {
  it('natijani o‘zgartirmasdan qaytaradi', async () => {
    await expect(withCameraErrors(() => Promise.resolve(42))).resolves.toBe(42);
  });

  it('kameraga ulanib bo‘lmasa, xabari bilan 502 (500 emas) beradi', async () => {
    const error: unknown = await withCameraErrors(() =>
      Promise.reject(
        new FaceAiConnectError(
          'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:8200',
        ),
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as BadGatewayException).getStatus()).toBe(502);
    expect((error as BadGatewayException).message).toBe(
      'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:8200',
    );
  });

  it('boshqa oddiy xatolar ham xabari bilan 502 bo‘ladi', async () => {
    const error: unknown = await withCameraErrors(() =>
      Promise.reject(new Error('Kamera sozlamalarini o‘qib bo‘lmadi')),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toBe(
      'Kamera sozlamalarini o‘qib bo‘lmadi',
    );
  });

  it('Error bo‘lmagan yoki bo‘sh xabarli xatoga umumiy matn beradi', async () => {
    for (const reason of ['matn', undefined, new Error('')]) {
      const error: unknown = await withCameraErrors(() =>
        // Ataylab Error bo‘lmagan sabab: kutubxona shunday tashlashi mumkin.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        Promise.reject(reason),
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toBe('Kamera javob bermadi');
    }
  });

  it('HTTP xatolari (404, 409) o‘zgarishsiz o‘tadi', async () => {
    const notFound = new NotFoundException('Terminal topilmadi');
    const conflict = new ConflictException({ code: 'LARGE_DRIFT' });
    await expect(withCameraErrors(() => Promise.reject(notFound))).rejects.toBe(
      notFound,
    );
    await expect(withCameraErrors(() => Promise.reject(conflict))).rejects.toBe(
      conflict,
    );
  });
});
