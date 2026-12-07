import { createHash } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface RateRule {
  /** Yo‘l (req.path) shu ifodaga mos kelsa — qoida qo‘llanadi. */
  path: RegExp;
  /** Faqat shu HTTP metodlar uchun (bo‘sh bo‘lsa — hammasi). */
  methods?: string[];
  /** Oynada ruxsat etilgan so‘rovlar soni. */
  limit: number;
}

export interface RateLimitOptions {
  windowMs: number;
  /** Kirgan foydalanuvchi (Authorization sarlavhasi bor) uchun chegara. */
  authedLimit: number;
  /** Kirmagan (anonim) mijoz, IP bo‘yicha. */
  anonLimit: number;
  /** Alohida (qattiqroq) chegaralar: og‘ir yoki xavfli yo‘llar uchun. */
  rules?: RateRule[];
  /** Cheklovdan ozod yo‘llar (salomatlik tekshiruvi, Telegram webhook). */
  skip?: RegExp[];
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Oddiy «qo‘zg‘almas oyna» cheklovi (xotirada; API bitta jarayon).
 * Kalit: Authorization/Telegram sarlavhasi xeshi (bir maktab IP sidagi ko‘p foydalanuvchi bir-biriga xalaqit bermaydi),
 * sarlavha bo‘lmasa — IP.
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const buckets = new Map<string, Bucket>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, options.windowMs);
  sweep.unref();

  const identify = (req: Request): { key: string; authed: boolean } => {
    const credential =
      req.get('authorization') ?? req.get('x-telegram-init-data') ?? '';
    if (credential)
      return {
        key: `u:${createHash('sha1').update(credential).digest('hex').slice(0, 20)}`,
        authed: true,
      };
    return { key: `ip:${req.ip ?? 'unknown'}`, authed: false };
  };

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    if (options.skip?.some((pattern) => pattern.test(req.path))) return next();

    const now = Date.now();
    const { key, authed } = identify(req);
    const rule = options.rules?.find(
      (item) =>
        item.path.test(req.path) &&
        (!item.methods || item.methods.includes(req.method)),
    );
    const limit = rule
      ? rule.limit
      : authed
        ? options.authedLimit
        : options.anonLimit;
    const bucketKey = rule ? `${key}|${rule.path.source}` : key;

    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;

    const remaining = Math.max(0, limit - bucket.count);
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(remaining));
    if (bucket.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        statusCode: 429,
        error: 'Too Many Requests',
        message: `So‘rovlar juda ko‘p. ${retryAfter} soniyadan keyin qayta urinib ko‘ring.`,
      });
      return;
    }
    next();
  };
}

/** Tashqi o‘zgaruvchi (.env) dan musbat butun son o‘qiydi. */
export function intFromEnv(
  value: string | undefined,
  fallback: number,
): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
