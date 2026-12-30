/**
 * OrderService — lõi tính toán (domain logic).
 * TODO(Learner): hoàn thiện các hàm có comment TODO theo acceptance criteria trong README.
 */

/** Giá đơn vị (VND) */
export const UNIT_PRICE = 100_000;
/** Giảm giá khi qty >= BULK_MIN_QTY */
export const BULK_MIN_QTY = 10;
export const BULK_DISCOUNT = 0.1; // 10%

/**
 * Tính tổng tiền cho một dòng order.
 * Rules:
 *  - qty <= 0  → throw Error('qty must be positive')
 *  - qty > 11  → throw Error('qty exceeds stock (11)')
 *  - qty >= 10 → giảm 10%
 *  - khác      → qty * UNIT_PRICE
 *
 * TODO(Learner): viết implementation đúng 3 nhánh trên.
 * Gợi ý: parameterized unit test sẽ cover qty = 0, 1, 10, 11.
 */
export function lineTotal(qty) {
  // TODO(Learner): thay body này bằng implementation thật
  throw new Error('TODO: implement lineTotal(qty)');
}

/**
 * Tính tổng giỏ hàng.
 * @param {Array<{qty: number}>} items
 * @returns {number} tổng tiền VND
 *
 * TODO(Learner): sum lineTotal cho từng item; empty cart → 0.
 */
export function cartTotal(items) {
  // TODO(Learner): implement
  throw new Error('TODO: implement cartTotal(items)');
}
