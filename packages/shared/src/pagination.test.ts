import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  decodePageCursor,
  encodePageCursor,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  pageQueryFields,
  pageSchema,
} from './pagination.js';

const query = z.strictObject({ ...pageQueryFields });
const ID = '0192f0c4-5b7e-7c3a-9a3e-1f2d3c4b5a69';

describe('page cursor', () => {
  it('round-trips the (date, id) position as base64url', () => {
    const at = new Date('2026-12-05T10:11:12.345Z');
    const raw = encodePageCursor({ at, id: ID });
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePageCursor(raw)).toEqual({ at, id: ID });
  });

  it('matches the Node base64url encoding', () => {
    const raw = encodePageCursor({ at: new Date(0), id: ID });
    const json = JSON.stringify({ t: new Date(0).toISOString(), id: ID });
    expect(raw).toBe(Buffer.from(json).toString('base64url'));
  });

  it.each([
    '',
    'not a cursor',
    'e30',
    Buffer.from('{"t":"yesterday","id":"x"}').toString('base64url'),
    Buffer.from(`{"t":"2026-01-01T00:00:00.000Z","id":"${ID}","org":"x"}`).toString('base64url'),
    Buffer.from('\u0000\u0001binary').toString('base64url'),
    'A'.repeat(500),
    'abcde',
  ])('rejects %j', (raw) => {
    expect(decodePageCursor(raw)).toBeNull();
  });
});

describe('page query', () => {
  it('defaults the limit and accepts a cursor', () => {
    expect(query.parse({})).toEqual({ limit: PAGE_LIMIT_DEFAULT });
    const cursor = encodePageCursor({ at: new Date(1), id: ID });
    expect(query.parse({ cursor, limit: '10' })).toEqual({
      cursor: { at: new Date(1), id: ID },
      limit: 10,
    });
  });

  it.each([
    { limit: '0' },
    { limit: String(PAGE_LIMIT_MAX + 1) },
    { limit: '-1' },
    { limit: '1e2' },
    { limit: ' 5' },
    { limit: ['1', '2'] },
    { cursor: 'nope!' },
    { cursor: ['a', 'b'] },
    { page: '2' },
  ])('rejects %j', (input) => {
    expect(query.safeParse(input).success).toBe(false);
  });

  it('tolerates a response without nextCursor', () => {
    expect(pageSchema(z.string()).parse({ items: ['a'] })).toEqual({
      items: ['a'],
      nextCursor: null,
    });
  });
});
