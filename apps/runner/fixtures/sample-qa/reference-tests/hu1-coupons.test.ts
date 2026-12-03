import { describe, expect, it } from 'vitest';

// El runner siempre la define; sin host de respaldo (los tests ocultos no fijan URLs).
const BASE = process.env.CHALLENGE_BASE_URL;
const FUTURE = '2099-12-31T23:59:59.000Z';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Código único por test: el servidor es uno solo para toda la corrida. */
function uniqueCode(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .slice(0, 20)
    .toLowerCase();
}

describe('HU-1 · Create and look up coupons', () => {
  it('[HU-1][AC-1] POST /coupons creates the coupon with an upper-case code and usesLeft = maxUses', async () => {
    const code = uniqueCode('new');
    const res = await api('POST', '/coupons', {
      code,
      percentOff: 25,
      minSubtotalCents: 5000,
      maxUses: 3,
      expiresAt: FUTURE,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      code: code.toUpperCase(),
      percentOff: 25,
      minSubtotalCents: 5000,
      maxUses: 3,
      usesLeft: 3,
    });
    expect(Date.parse(res.body.expiresAt)).toBe(Date.parse(FUTURE));
    expect(Number.isNaN(Date.parse(res.body.createdAt))).toBe(false);
  });

  it('[HU-1][AC-1] minSubtotalCents defaults to 0 and the 1% and 90% limits are accepted', async () => {
    for (const percentOff of [1, 90]) {
      const res = await api('POST', '/coupons', {
        code: uniqueCode(`p${percentOff}`),
        percentOff,
        maxUses: 1,
        expiresAt: FUTURE,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ percentOff, minSubtotalCents: 0 });
    }
  });

  it('[HU-1][AC-2] POST /coupons rejects a percentOff above 90, below 1 or not an integer', async () => {
    for (const percentOff of [91, 150, 0, 12.5, '10']) {
      const code = uniqueCode('bad');
      const res = await api('POST', '/coupons', {
        code,
        percentOff,
        maxUses: 5,
        expiresAt: FUTURE,
      });
      expect(res.status, `percentOff ${String(percentOff)}`).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
      expect((await api('GET', `/coupons/${code}`)).status).toBe(404);
    }
  });

  it('[HU-1][AC-2] POST /coupons rejects an invalid code, maxUses, minimum or expiry', async () => {
    const valid = { percentOff: 10, maxUses: 5, expiresAt: FUTURE };
    const bodies = [
      { ...valid, code: 'ab' },
      { ...valid, code: 'with space' },
      { ...valid, code: uniqueCode('mu'), maxUses: 0 },
      { ...valid, code: uniqueCode('ms'), minSubtotalCents: -1 },
      { ...valid, code: uniqueCode('ex'), expiresAt: 'next friday' },
      { ...valid, code: uniqueCode('nx'), expiresAt: undefined },
    ];
    for (const body of bodies) {
      const res = await api('POST', '/coupons', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });

  it('[HU-1][AC-3] POST /coupons with an existing code in another case returns 409 coupon_exists', async () => {
    const code = uniqueCode('dup');
    const body = { code, percentOff: 10, maxUses: 5, expiresAt: FUTURE };
    expect((await api('POST', '/coupons', body)).status).toBe(201);
    const res = await api('POST', '/coupons', { ...body, code: code.toUpperCase() });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'coupon_exists' });
  });

  it('[HU-1][AC-4] GET /coupons/:code finds the coupon in any letter case', async () => {
    const code = uniqueCode('get');
    await api('POST', '/coupons', { code, percentOff: 15, maxUses: 2, expiresAt: FUTURE });
    for (const variant of [code, code.toUpperCase()]) {
      const res = await api('GET', `/coupons/${variant}`);
      expect(res.status, variant).toBe(200);
      expect(res.body).toMatchObject({ code: code.toUpperCase(), percentOff: 15, usesLeft: 2 });
    }
  });

  it('[HU-1][AC-4] GET /coupons/:code for an unknown code returns 404 coupon_not_found', async () => {
    const res = await api('GET', `/coupons/${uniqueCode('none')}`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'coupon_not_found' });
  });
});
