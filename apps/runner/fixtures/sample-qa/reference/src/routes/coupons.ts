import type { FastifyInstance, FastifyReply } from 'fastify';
import { isExpired, type CouponStore, type NewCoupon } from '../coupons/store.js';
import { isRecord, validationFailed } from './http.js';

const CODE_PATTERN = /^[A-Za-z0-9]{3,20}$/;
const MAX_PERCENT_OFF = 90;
const MAX_USES = 10_000;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isPercentOff(value: unknown): value is number {
  return isInteger(value) && value >= 1 && value <= MAX_PERCENT_OFF;
}

function parseCoupon(body: unknown): NewCoupon | null {
  if (!isRecord(body)) return null;
  const { code, percentOff, maxUses, expiresAt } = body;
  const minSubtotalCents = body.minSubtotalCents ?? 0;
  if (typeof code !== 'string' || !CODE_PATTERN.test(code.trim())) return null;
  if (!isPercentOff(percentOff)) return null;
  if (!isInteger(minSubtotalCents) || minSubtotalCents < 0) return null;
  if (!isInteger(maxUses) || maxUses < 1 || maxUses > MAX_USES) return null;
  if (typeof expiresAt !== 'string' || !ISO_DATE_TIME.test(expiresAt)) return null;
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) return null;
  return {
    code,
    percentOff,
    minSubtotalCents,
    maxUses,
    expiresAt: new Date(expires).toISOString(),
  };
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'coupon_not_found' });
}

export async function couponRoutes(
  app: FastifyInstance,
  opts: { store: CouponStore },
): Promise<void> {
  const { store } = opts;

  app.post('/coupons', async (req, reply) => {
    const input = parseCoupon(req.body);
    if (!input) {
      return validationFailed(
        reply,
        'code (3-20 letters or digits), percentOff (1-90), maxUses (>= 1), minSubtotalCents (>= 0) and an ISO expiresAt are required',
      );
    }
    const coupon = store.create(input);
    if (!coupon) return reply.code(409).send({ error: 'coupon_exists' });
    return reply.code(201).send(coupon);
  });

  app.get<{ Params: { code: string } }>('/coupons/:code', async (req, reply) => {
    const coupon = store.find(req.params.code);
    return coupon ? reply.send(coupon) : notFound(reply);
  });

  app.post<{ Params: { code: string } }>('/coupons/:code/redeem', async (req, reply) => {
    const coupon = store.find(req.params.code);
    if (!coupon) return notFound(reply);
    if (isExpired(coupon)) return reply.code(422).send({ error: 'coupon_expired' });
    if (coupon.usesLeft <= 0) return reply.code(409).send({ error: 'coupon_exhausted' });
    coupon.usesLeft -= 1;
    return reply.send({ code: coupon.code, usesLeft: coupon.usesLeft });
  });
}
