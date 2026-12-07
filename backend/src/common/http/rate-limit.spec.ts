import { createRateLimiter } from './rate-limit';

function run(
  limiter: ReturnType<typeof createRateLimiter>,
  req: {
    path: string;
    method?: string;
    ip?: string;
    headers?: Record<string, string>;
  },
) {
  const headers: Record<string, string> = {};
  let status = 200;
  let nextCalled = false;
  const res = {
    setHeader: (k: string, v: string) => (headers[k] = v),
    status: (code: number) => {
      status = code;
      return { json: () => undefined };
    },
  };
  limiter(
    {
      path: req.path,
      method: req.method ?? 'GET',
      ip: req.ip ?? '1.1.1.1',
      get: (name: string) => req.headers?.[name.toLowerCase()],
    } as never,
    res as never,
    () => {
      nextCalled = true;
    },
  );
  return { status, nextCalled, headers };
}

describe('rate limiter', () => {
  const make = () =>
    createRateLimiter({
      windowMs: 60_000,
      authedLimit: 5,
      anonLimit: 2,
      skip: [/^\/api\/health$/],
      rules: [{ path: /^\/api\/x$/, methods: ['POST'], limit: 1 }],
    });

  it('anonim mijoz IP bo‘yicha cheklanadi', () => {
    const l = make();
    expect(run(l, { path: '/api/a' }).nextCalled).toBe(true);
    expect(run(l, { path: '/api/a' }).nextCalled).toBe(true);
    const third = run(l, { path: '/api/a' });
    expect(third.status).toBe(429);
    expect(third.headers['Retry-After']).toBeDefined();
    // boshqa IP ta'sirlanmaydi
    expect(run(l, { path: '/api/a', ip: '2.2.2.2' }).nextCalled).toBe(true);
  });

  it('bir IP dagi turli foydalanuvchilar bir-biriga xalaqit bermaydi', () => {
    const l = make();
    for (let i = 0; i < 5; i += 1)
      expect(
        run(l, { path: '/api/a', headers: { authorization: 'Bearer A' } })
          .nextCalled,
      ).toBe(true);
    expect(
      run(l, { path: '/api/a', headers: { authorization: 'Bearer A' } }).status,
    ).toBe(429);
    expect(
      run(l, { path: '/api/a', headers: { authorization: 'Bearer B' } })
        .nextCalled,
    ).toBe(true);
  });

  it('alohida qoida va ozod yo‘llar ishlaydi', () => {
    const l = make();
    expect(
      run(l, {
        path: '/api/x',
        method: 'POST',
        headers: { authorization: 'Bearer A' },
      }).nextCalled,
    ).toBe(true);
    expect(
      run(l, {
        path: '/api/x',
        method: 'POST',
        headers: { authorization: 'Bearer A' },
      }).status,
    ).toBe(429);
    expect(
      run(l, {
        path: '/api/x',
        method: 'GET',
        headers: { authorization: 'Bearer A' },
      }).nextCalled,
    ).toBe(true);
    for (let i = 0; i < 20; i += 1)
      expect(run(l, { path: '/api/health' }).nextCalled).toBe(true);
  });
});
