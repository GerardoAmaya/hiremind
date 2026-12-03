# Bug report

| id  | endpoint                      | steps                                                                                                     | expected                                 | actual                                   | severity |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------- | -------- |
| B-1 | `POST /coupons`               | Create a coupon with `percentOff: 150` (test: `[HU-1][AC-2] rejects a coupon above the 90% cap with 400`) | `400`                                    | `201`, the coupon is created             | HIGH     |
| B-2 | `GET /coupons/{code}`         | Create `SAVE10`, then `GET /coupons/save10` (test: `[HU-1][AC-4] finds a coupon regardless of the case…`) | `200` with the coupon                    | `404`                                    | MEDIUM   |
| B-3 | `POST /quotes`                | Coupon with `minSubtotalCents: 2000`, cart of exactly 2000 (test: `[HU-2][AC-3] a subtotal exactly at…`)  | `200` with a discount of 200             | `422 minimum_not_met`                    | MEDIUM   |
| B-4 | `POST /quotes`                | 15% coupon on a 1999 cart (test: `[HU-2][AC-2] rounds the discount half up to the cent`)                  | `discountCents: 300`, `totalCents: 1699` | `discountCents: 299`, `totalCents: 1700` | LOW      |
| B-5 | `POST /coupons/{code}/redeem` | Coupon with `maxUses: 1`, redeem twice (test: `[HU-3][AC-2] redeeming an exhausted coupon answers 409…`)  | `409 coupon_exhausted`                   | `400 coupon_exhausted`                   | MEDIUM   |
