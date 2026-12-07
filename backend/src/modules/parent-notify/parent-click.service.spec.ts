import 'reflect-metadata';

jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  Interval: () => () => undefined,
  Timeout: () => () => undefined,
  CronExpression: {},
  ScheduleModule: {},
}));

import { createHash } from 'node:crypto';

import { ParentClickService } from './parent-click.service';

const SECRET = 'S3cretKey123';
const md5 = (value: string) => createHash('md5').update(value).digest('hex');

function setup(initial: Partial<Record<string, unknown>> = {}) {
  const row: Record<string, unknown> = {
    id: 42,
    linkId: 9,
    plan: 'MONTH',
    amount: 5000,
    status: 'CREATED',
    provider: 'CLICK',
    clickTransId: null,
    ...initial,
  };
  const query = jest.fn((sql: string, params: unknown[] = []) => {
    if (sql.startsWith('SELECT')) return Promise.resolve([{ ...row }]);
    if (sql.includes("status = 'PREPARED'")) {
      row.status = 'PREPARED';
      row.clickTransId = params[0];
    }
    if (sql.includes("status = 'FAILED'")) row.status = 'FAILED';
    return Promise.resolve([]);
  });
  const dataSource = {
    query,
    transaction: (fn: (manager: { query: typeof query }) => unknown) =>
      Promise.resolve(fn({ query })),
  };
  const billing = {
    config: jest.fn().mockResolvedValue({
      enabled: true,
      monthPrice: 5000,
      yearPrice: 45000,
      click: {
        serviceId: '1001',
        merchantId: '2002',
        merchantUserId: '3003',
        secret: SECRET,
      },
    }),
    applyPaid: jest.fn(() => {
      row.status = 'PAID';
      return Promise.resolve(new Date('2027-01-01T00:00:00Z'));
    }),
    notifyPaid: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ParentClickService(dataSource as never, billing as never);
  return { service, row, billing };
}

function prepareBody(overrides: Record<string, string> = {}) {
  const body: Record<string, string> = {
    click_trans_id: '777',
    service_id: '1001',
    click_paydoc_id: '888',
    merchant_trans_id: '42',
    amount: '5000',
    action: '0',
    error: '0',
    sign_time: '2026-12-01 12:00:00',
    ...overrides,
  };
  body.sign_string ??= md5(
    `${body.click_trans_id}${body.service_id}${SECRET}${body.merchant_trans_id}${body.amount}${body.action}${body.sign_time}`,
  );
  return body;
}

function completeBody(overrides: Record<string, string> = {}) {
  const body: Record<string, string> = {
    click_trans_id: '777',
    service_id: '1001',
    click_paydoc_id: '888',
    merchant_trans_id: '42',
    merchant_prepare_id: '42',
    amount: '5000',
    action: '1',
    error: '0',
    sign_time: '2026-12-01 12:01:00',
    ...overrides,
  };
  body.sign_string ??= md5(
    `${body.click_trans_id}${body.service_id}${SECRET}${body.merchant_trans_id}${body.merchant_prepare_id}${body.amount}${body.action}${body.sign_time}`,
  );
  return body;
}

describe('ParentClickService', () => {
  it('Prepare muvaffaqiyatli: tranzaksiya biriktiriladi', async () => {
    const { service, row } = setup();
    const result = await service.prepare(prepareBody());
    expect(result).toMatchObject({ error: 0, merchant_prepare_id: '42' });
    expect(row.status).toBe('PREPARED');
    expect(row.clickTransId).toBe('777');
  });

  it('noto‘g‘ri imzo (-1) va noto‘g‘ri summa (-2) rad etiladi', async () => {
    const { service } = setup();
    expect(
      (await service.prepare(prepareBody({ sign_string: 'x'.repeat(32) })))
        .error,
    ).toBe(-1);
    expect((await service.prepare(prepareBody({ amount: '4000' }))).error).toBe(
      -2,
    );
  });

  it('mavjud bo‘lmagan buyurtma (-5) va to‘langan buyurtma (-4)', async () => {
    const missing = setup();
    expect(
      (await missing.service.prepare(prepareBody({ merchant_trans_id: 'abc' })))
        .error,
    ).toBe(-5);
    const paid = setup({ status: 'PAID' });
    expect((await paid.service.prepare(prepareBody())).error).toBe(-4);
  });

  it('Complete: obuna faollashadi, takror so‘rov -4 va ikki marta yozilmaydi', async () => {
    const { service, billing } = setup();
    await service.prepare(prepareBody());
    const first = await service.complete(completeBody());
    expect(first).toMatchObject({ error: 0, merchant_confirm_id: '42' });
    expect(billing.applyPaid).toHaveBeenCalledTimes(1);
    expect(billing.notifyPaid).toHaveBeenCalledWith(9, expect.any(Date));
    const again = await service.complete(completeBody());
    expect(again.error).toBe(-4);
    expect(billing.applyPaid).toHaveBeenCalledTimes(1);
  });

  it('Click xato yuborsa (error < 0) to‘lov bekor qilinadi (-9)', async () => {
    const { service, row, billing } = setup();
    await service.prepare(prepareBody());
    const result = await service.complete(completeBody({ error: '-5017' }));
    expect(result.error).toBe(-9);
    expect(row.status).toBe('FAILED');
    expect(billing.applyPaid).not.toHaveBeenCalled();
  });

  it('Complete boshqa tranzaksiya raqami bilan (-6) o‘tmaydi', async () => {
    const { service, billing } = setup();
    await service.prepare(prepareBody());
    const result = await service.complete(
      completeBody({ click_trans_id: '999' }),
    );
    expect(result.error).toBe(-6);
    expect(billing.applyPaid).not.toHaveBeenCalled();
  });
});
