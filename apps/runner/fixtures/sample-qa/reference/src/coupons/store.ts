export interface Coupon {
  code: string;
  percentOff: number;
  minSubtotalCents: number;
  maxUses: number;
  usesLeft: number;
  expiresAt: string;
  createdAt: string;
}

export type NewCoupon = Omit<Coupon, 'usesLeft' | 'createdAt'>;

/** Coupon codes are case-insensitive: they are stored and compared in upper case. */
export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isExpired(coupon: Coupon, now = new Date()): boolean {
  return Date.parse(coupon.expiresAt) <= now.getTime();
}

export class CouponStore {
  private readonly coupons = new Map<string, Coupon>();

  /** Returns null when a coupon with the same code (in any case) already exists. */
  create(input: NewCoupon): Coupon | null {
    const code = normalizeCode(input.code);
    if (this.coupons.has(code)) return null;
    const coupon: Coupon = {
      ...input,
      code,
      usesLeft: input.maxUses,
      createdAt: new Date().toISOString(),
    };
    this.coupons.set(code, coupon);
    return coupon;
  }

  find(code: string): Coupon | undefined {
    return this.coupons.get(normalizeCode(code));
  }

  list(): Coupon[] {
    return [...this.coupons.values()];
  }
}
