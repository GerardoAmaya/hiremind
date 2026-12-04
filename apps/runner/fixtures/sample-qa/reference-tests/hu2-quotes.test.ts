import { describe, expect, it } from 'vitest';

// El runner siempre la define; sin host de respaldo (los tests ocultos no fijan URLs).
const BASE = process.env.CHALLENGE_BASE_URL;
const FUTURE = '2099-12-31T23:59:59.000Z';
const PAST = '2020-01-01T00:00:00.000Z';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function uniqueCode(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .slice(0, 20)
    .toLowerCase();
}

/** Crea un cupón por la API y devuelve su código tal como se envió (minúsculas). */
async function coupon(fields: Record<string, unknown>): Promise<string> {
  const code = uniqueCode('q');
  const res = await api('POST', '/coupons', { code, maxUses: 10, expiresAt: FUTURE, ...fields });
  expect(res.status).toBe(201);
  return code;
}

const line = (unitPriceCents: number, quantity = 1) => ({
  sku: `SKU-${unitPriceCents}`,
  unitPriceCents,
  quantity,
});

describe('HU-2 · Quote a cart with a coupon', () => {
  it('[HU-2][AC-1] POST /quotes without a coupon sums unit price x quantity', async () => {
    const res = await api('POST', '/quotes', { items: [line(1250, 2), line(399, 3)] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      subtotalCents: 3697,
      discountCents: 0,
      totalCents: 3697,
      couponCode: null,
    });
  });

  it('[HU-2][AC-2] the discount is rounded half up to whole cents', async () => {
    const code = await coupon({ percentOff: 15 });
    const res = await api('POST', '/quotes', { items: [line(1999)], couponCode: code });
    expect(res.status).toBe(200);
    // 1999 x 15% = 299.85 -> 300
    expect(res.body).toEqual({
      subtotalCents: 1999,
      discountCents: 300,
      totalCents: 1699,
      couponCode: code.toUpperCase(),
    });
    const half = await api('POST', '/quotes', { items: [line(995, 2)], couponCode: code });
    // 1990 x 15% = 298.5 -> 299
    expect(half.body).toMatchObject({ subtotalCents: 1990, discountCents: 299, totalCents: 1691 });
  });

  it('[HU-2][AC-2] quoting does not use up the coupon', async () => {
    const code = await coupon({ percentOff: 10, maxUses: 1 });
    for (let i = 0; i < 2; i++) {
      const res = await api('POST', '/quotes', { items: [line(1000)], couponCode: code });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ discountCents: 100, totalCents: 900 });
    }
    expect((await api('GET', `/coupons/${code.toUpperCase()}`)).body).toMatchObject({
      usesLeft: 1,
    });
  });

  it('[HU-2][AC-3] a subtotal exactly equal to the minimum gets the discount', async () => {
    const code = await coupon({ percentOff: 20, minSubtotalCents: 5000 });
    const res = await api('POST', '/quotes', { items: [line(2500, 2)], couponCode: code });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ subtotalCents: 5000, discountCents: 1000, totalCents: 4000 });
  });

  it('[HU-2][AC-3] a subtotal below the minimum returns 422 minimum_not_met', async () => {
    const code = await coupon({ percentOff: 20, minSubtotalCents: 5000 });
    const res = await api('POST', '/quotes', { items: [line(4999)], couponCode: code });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ error: 'minimum_not_met' });
  });

  it('[HU-2][AC-4] an unknown coupon returns 404 and an expired one 422 coupon_expired', async () => {
    const unknown = await api('POST', '/quotes', {
      items: [line(1000)],
      couponCode: uniqueCode('nope'),
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toMatchObject({ error: 'coupon_not_found' });
    const code = await coupon({ percentOff: 10, expiresAt: PAST });
    const expired = await api('POST', '/quotes', { items: [line(1000)], couponCode: code });
    expect(expired.status).toBe(422);
    expect(expired.body).toMatchObject({ error: 'coupon_expired' });
  });

  it('[HU-2][AC-5] POST /quotes rejects an empty cart, invalid quantities and negative prices', async () => {
    for (const items of [[], [line(100, 0)], [line(100, 100)], [line(-1)], 'not-a-list']) {
      const res = await api('POST', '/quotes', { items });
      expect(res.status, JSON.stringify(items)).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });
});
