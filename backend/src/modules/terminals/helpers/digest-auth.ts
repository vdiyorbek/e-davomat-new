import { createHash, randomBytes } from 'node:crypto';

export function createDigestAuthorization(
  challenge: string,
  username: string,
  password: string,
  method: string,
  uri: string,
  /** So‘rovlar hisobi (nonce qayta ishlatilganda 2, 3, …). */
  nonceCount = 1,
): string {
  if (!/^Digest\s+/i.test(challenge)) {
    throw new Error('Terminal Digest autentifikatsiyasini taklif qilmadi');
  }

  const values: Record<string, string> = {};

  const pattern =
    /([a-z][a-z0-9_-]*)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^,\s]+))/gi;

  for (const match of challenge.matchAll(pattern)) {
    values[match[1].toLowerCase()] =
      match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
  }

  if (values.realm === undefined || !values.nonce) {
    throw new Error('Digest javobida realm yoki nonce mavjud emas');
  }

  const algorithm = (values.algorithm ?? 'MD5').toUpperCase();

  if (!['MD5', 'MD5-SESS', 'SHA-256', 'SHA-256-SESS'].includes(algorithm)) {
    throw new Error('Terminal Digest algoritmi qo‘llab-quvvatlanmaydi');
  }

  const qops = values.qop
    ?.split(',')
    .map((value) => value.trim().toLowerCase());

  if (qops && !qops.includes('auth')) {
    throw new Error('Terminalning Digest qop turi qo‘llab-quvvatlanmaydi');
  }

  const hashAlgorithm = algorithm.startsWith('SHA-256') ? 'sha256' : 'md5';

  const hash = (value: string): string =>
    createHash(hashAlgorithm).update(value, 'utf8').digest('hex');

  const quote = (value: string): string => {
    if (/[\r\n]/.test(value)) {
      throw new Error('Digest qiymati noto‘g‘ri');
    }

    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  };

  const cnonce = randomBytes(16).toString('hex');
  const nc = nonceCount.toString(16).padStart(8, '0');

  let ha1 = hash(`${username}:${values.realm}:${password}`);

  if (algorithm.endsWith('-SESS')) {
    ha1 = hash(`${ha1}:${values.nonce}:${cnonce}`);
  }

  const ha2 = hash(`${method.toUpperCase()}:${uri}`);

  const response = qops
    ? hash(`${ha1}:${values.nonce}:${nc}:${cnonce}:auth:${ha2}`)
    : hash(`${ha1}:${values.nonce}:${ha2}`);

  const userhash = values.userhash?.toLowerCase() === 'true';

  const fields = [
    `username=${quote(
      userhash ? hash(`${username}:${values.realm}`) : username,
    )}`,
    `realm=${quote(values.realm)}`,
    `nonce=${quote(values.nonce)}`,
    `uri=${quote(uri)}`,
    `response=${quote(response)}`,
    `algorithm=${algorithm.replace('-SESS', '-sess')}`,
  ];

  if (values.opaque !== undefined) {
    fields.push(`opaque=${quote(values.opaque)}`);
  }

  if (qops) {
    fields.push('qop=auth', `nc=${nc}`, `cnonce=${quote(cnonce)}`);
  } else if (algorithm.endsWith('-SESS')) {
    fields.push(`cnonce=${quote(cnonce)}`);
  }

  if (userhash) {
    fields.push('userhash=true');
  }

  return `Digest ${fields.join(', ')}`;
}

interface DigestSession {
  challenge: string;
  nc: number;
  at: number;
}

/** Terminal bo‘yicha oxirgi Digest challenge: har so‘rovda qayta «401 → qayta yuborish» qilmaslik uchun. */
const sessions = new Map<string, DigestSession>();
/** Nonce qayta ishlatilishini qabul qilmagan terminallar: shu vaqtgacha eski usul (har safar challenge). */
const noReuseUntil = new Map<string, number>();
const SESSION_MAX_AGE_MS = 120_000;
const SESSION_MAX_NC = 200;
const NO_REUSE_MS = 10 * 60_000;
/**
 * Terminal login-parolni rad etsa, qayta-qayta urinish terminalni BLOKLAB qo‘yadi (Hikvision bir necha noto‘g‘ri
 * urinishdan keyin akkauntni ~30 daqiqaga qulflaydi). Shuning uchun rad etilgandan keyin shu terminalga
 * (shu parol bilan) AUTH_COOLDOWN_MS davomida so‘rov yuborilmaydi. Parol o‘zgarsa, kalit o‘zgargani uchun darhol ochiladi.
 */
const AUTH_COOLDOWN_MS = 5 * 60_000;
const authFailedUntil = new Map<string, number>();
export const DIGEST_REJECTED_MESSAGE =
  'Terminal login-parolni rad etdi yoki hisobga ISAPI ruxsati berilmagan';

function sessionKey(
  terminal: { host: string; port: number; username: string },
  password: string,
): string {
  const fingerprint = createHash('sha1')
    .update(password)
    .digest('hex')
    .slice(0, 8);
  return `${terminal.host}:${terminal.port}:${terminal.username}:${fingerprint}`;
}

/** Sinov uchun: keshni tozalaydi. */
export function resetDigestSessions(): void {
  sessions.clear();
  noReuseUntil.clear();
  authFailedUntil.clear();
}

/**
 * Digest autentifikatsiyali so‘rov. Oldingi challenge (nonce) bor bo‘lsa, shuni qayta ishlatib birinchi
 * urinishdayoq avtorizatsiya bilan yuboradi (2 emas, 1 ta HTTP so‘rov; katta tanali so‘rovlarda tana
 * ikki marta yuborilmaydi). Terminal nonce eskirganini aytsa (stale) — yangi challenge bilan qayta yuboradi.
 * Terminal qayta ishlatishni qabul qilmasa — shu terminal uchun 10 daqiqa eski usulga o‘tadi.
 */
export async function digestRequest<
  T extends { status: number; headers: unknown },
>(
  terminal: { host: string; port: number; username: string; brand?: string },
  password: string,
  method: string,
  uri: string,
  request: (authorization?: string) => Promise<T>,
): Promise<T> {
  // FaceAI kamerasi ISAPI/Digest ni bilmaydi: Hikvision amallari unga yuborilmaydi.
  if (terminal.brand === 'FACEAI') {
    throw new Error('Bu amal faqat Hikvision terminallari uchun');
  }
  const key = sessionKey(terminal, password);
  const now = Date.now();
  if ((authFailedUntil.get(key) ?? 0) > now) {
    throw new Error(
      `${DIGEST_REJECTED_MESSAGE} (qayta urinish ${Math.ceil(((authFailedUntil.get(key) ?? 0) - now) / 60_000)} daqiqadan keyin)`,
    );
  }
  const session = sessions.get(key);
  const reusable =
    session !== undefined &&
    now - session.at < SESSION_MAX_AGE_MS &&
    session.nc < SESSION_MAX_NC &&
    (noReuseUntil.get(key) ?? 0) < now;

  let response: T;
  if (reusable) {
    session.nc += 1;
    response = await request(
      createDigestAuthorization(
        session.challenge,
        terminal.username,
        password,
        method,
        uri,
        session.nc,
      ),
    );
  } else {
    response = await request();
  }
  if (response.status !== 401) return response;

  const challenge = (response.headers as Record<string, unknown>)[
    'www-authenticate'
  ];
  if (typeof challenge !== 'string') {
    throw new Error('Terminal Digest ma’lumotini qaytarmadi');
  }
  if (reusable && !/stale\s*=\s*"?true/i.test(challenge)) {
    noReuseUntil.set(key, now + NO_REUSE_MS);
  }
  sessions.set(key, { challenge, nc: 1, at: Date.now() });
  const retried = await request(
    createDigestAuthorization(
      challenge,
      terminal.username,
      password,
      method,
      uri,
      1,
    ),
  );
  if (retried.status === 401) {
    // Yangi challenge bilan ham rad etildi: login-parol noto‘g‘ri (yoki akkaunt qulflangan).
    authFailedUntil.set(key, Date.now() + AUTH_COOLDOWN_MS);
    sessions.delete(key);
  } else {
    authFailedUntil.delete(key);
  }
  return retried;
}
