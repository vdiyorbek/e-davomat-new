import { BadGatewayException, HttpException } from '@nestjs/common';

/**
 * Kamera bilan aloqa xatolarini (ulanib bo‘lmadi, noto‘g‘ri javob) tushunarli xabar bilan 502 ga aylantiradi.
 * Aks holda Nest ularni «Internal server error» (500) qilib yuboradi va sababni yashiradi.
 * HTTP xatolari (404, 409 …) o‘zgarishsiz o‘tadi.
 */
export async function withCameraErrors<T>(
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error: unknown) {
    if (error instanceof HttpException) throw error;
    throw new BadGatewayException(
      error instanceof Error && error.message
        ? error.message
        : 'Kamera javob bermadi',
    );
  }
}
