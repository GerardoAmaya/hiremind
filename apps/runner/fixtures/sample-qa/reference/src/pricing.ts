export interface CartItem {
  sku: string;
  unitPriceCents: number;
  quantity: number;
}

export function subtotalOf(items: readonly CartItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

/** Percentage discount in whole cents, rounded half up (1999 at 15% -> 300). */
export function discountFor(subtotalCents: number, percentOff: number): number {
  return Math.round((subtotalCents * percentOff) / 100);
}

/** A coupon applies when the subtotal reaches its minimum (the minimum itself included). */
export function meetsMinimum(subtotalCents: number, minSubtotalCents: number): boolean {
  return subtotalCents >= minSubtotalCents;
}
