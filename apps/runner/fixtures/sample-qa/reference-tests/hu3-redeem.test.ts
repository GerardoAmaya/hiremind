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

/** Código único en mayúsculas: estos tests no dependen de la normalización de HU-1. */
function uniqueCode(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .slice(0, 20)
    .toUpperCase();
}

async function coupon(fields: Record<string, unknown>): Promise<string> {
  const code = uniqueCode('R');
  const res = await api('POST', '/coupons', {
    code,
    percentOff: 10,
    maxUses: 2,
    expiresAt: FUTURE,
    ...fields,
  });
  expect(res.status).toBe(201);
  return code;
}

describe('HU-3 · Redeem a coupon', () => {
  it('[HU-3][AC-1] each redemption lowers usesLeft by one and GET shows it', async () => {
    const code = await coupon({ maxUses: 2 });
    const first = await api('POST', `/coupons/${code}/redeem`);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ code, usesLeft: 1 });
    expect((await api('GET', `/coupons/${code}`)).body).toMatchObject({ usesLeft: 1 });
  });

  it('[HU-3][AC-2] redeeming a coupon with no uses left returns 409 coupon_exhausted', async () => {
    const code = await coupon({ maxUses: 1 });
    expect((await api('POST', `/coupons/${code}/redeem`)).status).toBe(200);
    const res = await api('POST', `/coupons/${code}/redeem`);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'coupon_exhausted' });
    expect((await api('GET', `/coupons/${code}`)).body).toMatchObject({ usesLeft: 0 });
  });

  it('[HU-3][AC-3] an expired coupon returns 422 coupon_expired and keeps its uses', async () => {
    const code = await coupon({ maxUses: 3, expiresAt: PAST });
    const res = await api('POST', `/coupons/${code}/redeem`);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ error: 'coupon_expired' });
    expect((await api('GET', `/coupons/${code}`)).body).toMatchObject({ usesLeft: 3 });
  });

  it('[HU-3][AC-3] an unknown code returns 404 coupon_not_found', async () => {
    const res = await api('POST', `/coupons/${uniqueCode('X')}/redeem`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'coupon_not_found' });
  });
});
