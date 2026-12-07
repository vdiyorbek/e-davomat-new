import { createHash } from 'node:crypto';

/** Ulash kodining xeshi (katta-kichik harf farqsiz). Bazada kodning o‘zi saqlanmaydi. */
export function hashLinkCode(code: string): string {
  return createHash('sha256').update(code.toUpperCase()).digest('hex');
}
