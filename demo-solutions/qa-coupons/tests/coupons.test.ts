import { describe, expect, it } from 'vitest';
import { api } from './support/api.js';

// Solución de ejemplo de un candidato para el reto QA "Checkout coupon service".
// Cada test describe el comportamiento esperado según la especificación: pasa contra la app
// correcta y falla contra la app con fallas sembradas que recibe el candidato.

const FUTURE = '2099-12-31T23:59:59.000Z';

function uniqueCode(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .slice(0, 20)
    .toUpperCase();
}

async function createCoupon(fields: Record<string, unknown> = {}): Promise<string> {
  const code = uniqueCode('QA');
  const res = await api('POST', '/coupons', {
    code,
    percentOff: 10,
    maxUses: 5,
    expiresAt: FUTURE,
    ...fields,
  });
  expect(res.status).toBe(201);
  return code;
}

const line = (unitPriceCents: number, quantity = 1) => ({
  sku: 'BOOK-1',
  unitPriceCents,
  quantity,
});

describe('HU-1 · Create and look up coupons', () => {
  it('[HU-1][AC-2] rejects a coupon above the 90% cap with 400', async () => {
    const res = await api('POST', '/coupons', {
      code: uniqueCode('CAP'),
      percentOff: 150,
      maxUses: 1,
      expiresAt: FUTURE,
    });
    expect(res.status).toBe(400);
  });

  it('[HU-1][AC-2] accepts exactly 90%', async () => {
    await createCoupon({ percentOff: 90 });
  });

  it('[HU-1][AC-4] finds a coupon regardless of the case of the code', async () => {
    const code = await createCoupon();
    const res = await api('GET', `/coupons/${code.toLowerCase()}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ code });
  });
});

describe('HU-2 · Quote a cart', () => {
  it('[HU-2][AC-2] rounds the discount half up to the cent', async () => {
    const code = await createCoupon({ percentOff: 15 });
    const res = await api('POST', '/quotes', { items: [line(1999)], couponCode: code });
    expect(res.status).toBe(200);
    // 1999 x 15% = 299.85 -> 300
    expect(res.body).toMatchObject({ discountCents: 300, totalCents: 1699 });
  });

  it('[HU-2][AC-3] a subtotal exactly at the minimum gets the discount', async () => {
    const code = await createCoupon({ percentOff: 10, minSubtotalCents: 2000 });
    const res = await api('POST', '/quotes', { items: [line(1000, 2)], couponCode: code });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ subtotalCents: 2000, discountCents: 200, totalCents: 1800 });
  });

  it('[HU-2][AC-3] a subtotal below the minimum answers 422 minimum_not_met', async () => {
    const code = await createCoupon({ percentOff: 10, minSubtotalCents: 2000 });
    const res = await api('POST', '/quotes', { items: [line(1999)], couponCode: code });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ error: 'minimum_not_met' });
  });
});

describe('HU-3 · Redeem a coupon', () => {
  it('[HU-3][AC-1] a redemption lowers usesLeft by one', async () => {
    const code = await createCoupon({ maxUses: 2 });
    const res = await api('POST', `/coupons/${code}/redeem`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ usesLeft: 1 });
  });

  it('[HU-3][AC-2] redeeming an exhausted coupon answers 409 coupon_exhausted', async () => {
    const code = await createCoupon({ maxUses: 1 });
    expect((await api('POST', `/coupons/${code}/redeem`)).status).toBe(200);
    const res = await api('POST', `/coupons/${code}/redeem`);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'coupon_exhausted' });
  });
});
