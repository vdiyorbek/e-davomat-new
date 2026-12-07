import { digestRequest, resetDigestSessions } from './digest-auth';

type Res = { status: number; headers: Record<string, unknown> };

const terminal = { host: '10.0.0.5', port: 80, username: 'admin' };
const challenge = (extra = '') =>
  `Digest realm="DS-K1T", nonce="abc123", qop="auth", algorithm=MD5${extra}`;

/** Soxta terminal: avtorizatsiya sarlavhasini yozib boradi. */
function fakeDevice(behaviour: (call: number, authorization?: string) => Res) {
  const calls: (string | undefined)[] = [];
  const request = (authorization?: string): Promise<Res> => {
    calls.push(authorization);
    return Promise.resolve(behaviour(calls.length, authorization));
  };
  return { request, calls };
}

describe('Digest: nonce qayta ishlatish', () => {
  beforeEach(() => resetDigestSessions());

  it('birinchi so‘rov 2 ta HTTP, keyingilari 1 tadan (nc oshib boradi)', async () => {
    const device = fakeDevice((_, auth) =>
      auth
        ? { status: 200, headers: {} }
        : { status: 401, headers: { 'www-authenticate': challenge() } },
    );
    await digestRequest(terminal, 'pw', 'GET', '/a', device.request);
    expect(device.calls).toHaveLength(2);
    await digestRequest(terminal, 'pw', 'GET', '/b', device.request);
    await digestRequest(terminal, 'pw', 'GET', '/c', device.request);
    expect(device.calls).toHaveLength(4); // 2 + 1 + 1
    expect(device.calls[1]).toContain('nc=00000001');
    expect(device.calls[2]).toContain('nc=00000002');
    expect(device.calls[3]).toContain('nc=00000003');
    expect(device.calls[3]).toContain('uri="/c"');
  });

  it('nonce eskirsa (stale=true) — yangi challenge bilan qayta yuboradi, qayta ishlatish saqlanadi', async () => {
    let stale = false;
    const device = fakeDevice((_, auth) => {
      if (!auth)
        return { status: 401, headers: { 'www-authenticate': challenge() } };
      if (stale) {
        stale = false;
        return {
          status: 401,
          headers: { 'www-authenticate': challenge(', stale=true') },
        };
      }
      return { status: 200, headers: {} };
    });
    await digestRequest(terminal, 'pw', 'GET', '/a', device.request);
    stale = true;
    const res = await digestRequest(
      terminal,
      'pw',
      'GET',
      '/b',
      device.request,
    );
    expect(res.status).toBe(200);
    const before = device.calls.length;
    await digestRequest(terminal, 'pw', 'GET', '/c', device.request);
    expect(device.calls.length).toBe(before + 1); // yana 1 ta so‘rov: qayta ishlatish o‘chmagan
  });

  it('terminal qayta ishlatishni rad etsa — eski usulga o‘tadi (xatosiz)', async () => {
    const device = fakeDevice((_, auth) => {
      if (!auth)
        return { status: 401, headers: { 'www-authenticate': challenge() } };
      // faqat nc=1 qabul qilinadi
      return /nc=00000001/.test(auth)
        ? { status: 200, headers: {} }
        : { status: 401, headers: { 'www-authenticate': challenge() } };
    });
    await digestRequest(terminal, 'pw', 'GET', '/a', device.request);
    const res = await digestRequest(
      terminal,
      'pw',
      'GET',
      '/b',
      device.request,
    );
    expect(res.status).toBe(200); // rad etildi, so‘ng yangi challenge bilan o‘tdi
    const before = device.calls.length;
    const res2 = await digestRequest(
      terminal,
      'pw',
      'GET',
      '/c',
      device.request,
    );
    expect(res2.status).toBe(200);
    // endi har safar eski usul: 401 → qayta yuborish = 2 ta so‘rov
    expect(device.calls.length).toBe(before + 2);
  });

  it('parol noto‘g‘ri bo‘lsa — 401 qaytariladi (cheksiz qayta urinish yo‘q)', async () => {
    const device = fakeDevice(() => ({
      status: 401,
      headers: { 'www-authenticate': challenge() },
    }));
    const res = await digestRequest(
      terminal,
      'bad',
      'GET',
      '/a',
      device.request,
    );
    expect(res.status).toBe(401);
    expect(device.calls).toHaveLength(2);
  });

  it('boshqa parol — alohida sessiya (eski nonce bilan yuborilmaydi)', async () => {
    const device = fakeDevice((_, auth) =>
      auth
        ? { status: 200, headers: {} }
        : { status: 401, headers: { 'www-authenticate': challenge() } },
    );
    await digestRequest(terminal, 'pw1', 'GET', '/a', device.request);
    await digestRequest(terminal, 'pw2', 'GET', '/a', device.request);
    expect(device.calls).toHaveLength(4); // har biri uchun 2 ta
  });

  it('login-parol rad etilsa — keyingi so‘rovlar terminalga yuborilmaydi (qulflanib qolmasin)', async () => {
    const device = fakeDevice(() => ({
      status: 401,
      headers: { 'www-authenticate': challenge() },
    }));
    const first = await digestRequest(
      terminal,
      'bad',
      'GET',
      '/a',
      device.request,
    );
    expect(first.status).toBe(401);
    const callsAfterFirst = device.calls.length;
    await expect(
      digestRequest(terminal, 'bad', 'GET', '/b', device.request),
    ).rejects.toThrow('login-parolni rad etdi');
    expect(device.calls.length).toBe(callsAfterFirst); // terminalga hech narsa yuborilmadi
    // Parol o‘zgartirilsa — darhol qayta urinadi
    const other = fakeDevice((_, auth) =>
      auth
        ? { status: 200, headers: {} }
        : { status: 401, headers: { 'www-authenticate': challenge() } },
    );
    const ok = await digestRequest(
      terminal,
      'good',
      'GET',
      '/a',
      other.request,
    );
    expect(ok.status).toBe(200);
  });
});
