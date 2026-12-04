import type { FastifyInstance } from 'fastify';
import { isExpired, type CouponStore } from '../coupons/store.js';
import { discountFor, meetsMinimum, subtotalOf, type CartItem } from '../pricing.js';
import { isRecord, validationFailed } from './http.js';

const MAX_ITEMS = 50;
const MAX_QUANTITY = 99;
const MAX_UNIT_PRICE_CENTS = 10_000_000;

function parseItem(value: unknown): CartItem | null {
  if (!isRecord(value)) return null;
  const { sku, unitPriceCents, quantity } = value;
  if (typeof sku !== 'string' || sku.trim().length === 0 || sku.length > 40) return null;
  if (
    typeof unitPriceCents !== 'number' ||
    !Number.isInteger(unitPriceCents) ||
    unitPriceCents < 0 ||
    unitPriceCents > MAX_UNIT_PRICE_CENTS
  ) {
    return null;
  }
  if (
    typeof quantity !== 'number' ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_QUANTITY
  ) {
    return null;
  }
  return { sku, unitPriceCents, quantity };
}

function parseItems(value: unknown): CartItem[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return null;
  const items: CartItem[] = [];
  for (const raw of value) {
    const item = parseItem(raw);
    if (!item) return null;
    items.push(item);
  }
  return items;
}

export async function quoteRoutes(
  app: FastifyInstance,
  opts: { store: CouponStore },
): Promise<void> {
  const { store } = opts;

  app.post('/quotes', async (req, reply) => {
    const body = req.body;
    const items = isRecord(body) ? parseItems(body.items) : null;
    if (!isRecord(body) || !items) {
      return validationFailed(
        reply,
        'items must be 1-50 lines with sku, unitPriceCents (>= 0) and quantity (1-99)',
      );
    }
    const subtotalCents = subtotalOf(items);
    const couponCode = body.couponCode;
    if (couponCode === undefined || couponCode === null) {
      return reply.send({
        subtotalCents,
        discountCents: 0,
        totalCents: subtotalCents,
        couponCode: null,
      });
    }
    if (typeof couponCode !== 'string')
      return validationFailed(reply, 'couponCode must be a string');

    const coupon = store.find(couponCode);
    if (!coupon) return reply.code(404).send({ error: 'coupon_not_found' });
    if (isExpired(coupon)) return reply.code(422).send({ error: 'coupon_expired' });
    if (!meetsMinimum(subtotalCents, coupon.minSubtotalCents)) {
      return reply.code(422).send({ error: 'minimum_not_met' });
    }
    const discountCents = discountFor(subtotalCents, coupon.percentOff);
    return reply.send({
      subtotalCents,
      discountCents,
      totalCents: subtotalCents - discountCents,
      couponCode: coupon.code,
    });
  });
}
