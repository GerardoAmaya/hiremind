import assert from 'node:assert/strict';
import { test } from 'node:test';

// La app ya está arrancada y sana: HireMind pasa su URL en CHALLENGE_BASE_URL.
const base = process.env.CHALLENGE_BASE_URL;

const restock = (id, quantity) =>
  fetch(`${base}/books/${id}/restock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quantity }),
  });

test('HU-1 AC-1 restocking adds the units to the stock', async () => {
  const res = await restock(1, 3);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).stock, 8);
});

test('HU-1 AC-2 a zero quantity is rejected', async () => {
  const res = await restock(1, 0);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'validation_failed' });
});

test('HU-2 AC-1 filters the catalog by author, ignoring case', async () => {
  const res = await fetch(`${base}/books?author=BORGES`);
  assert.equal(res.status, 200);
  const books = await res.json();
  assert.ok(books.length > 0);
  assert.ok(books.every((b) => b.author.toLowerCase().includes('borges')));
});
