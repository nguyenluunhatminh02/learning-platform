/**
 * Unit tests — OrderService boundary (Lab 1).
 * Parameterized: qty = 0, 1, 10, 11 (như acceptance criteria).
 *
 * Chạy: npm run test:unit
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTotal, cartTotal, UNIT_PRICE, BULK_MIN_QTY } from '../../src/service/orderService.js';

// --- Boundary table: qty → mong đợi ---
// TODO(Learner): điền expected đúng rules trong orderService.js
const cases = [
  { qty: 0, expected: 'throws', why: 'qty must be positive' },
  { qty: 1, expected: 1 * UNIT_PRICE, why: 'đơn lẻ' },
  { qty: 10, expected: Math.round(10 * UNIT_PRICE * 0.9), why: 'bulk 10% off' },
  { qty: 11, expected: Math.round(11 * UNIT_PRICE * 0.9), why: 'bulk + stock max' },
  { qty: 12, expected: 'throws', why: 'exceeds stock' },
];

for (const { qty, expected, why } of cases) {
  test(`lineTotal(${qty}) — ${why}`, () => {
    if (expected === 'throws') {
      assert.throws(() => lineTotal(qty));
      return;
    }
    // TODO(Learner): sau khi implement lineTotal, assertion này sẽ pass
    assert.equal(lineTotal(qty), expected);
  });
}

test('cartTotal([]) === 0', () => {
  assert.equal(cartTotal([]), 0);
});

test('cartTotal sums line totals', () => {
  // 1 đơn + 1 bulk = 100_000 + 900_000
  assert.equal(cartTotal([{ qty: 1 }, { qty: 10 }]), 1 * UNIT_PRICE + Math.round(10 * UNIT_PRICE * 0.9));
});

test('BULK_MIN_QTY constant is 10 (đọc contract với docs)', () => {
  assert.equal(BULK_MIN_QTY, 10);
});

/**
 * TODO(Learner, Lab 1): thêm ≥2 test nữa — ví dụ:
 *  - qty là số thập phân? (validation)
 *  - cartTotal với item null/malformed → throw?
 * Rồi document "biên nào" mỗi test kiểm (SQL constraint? timezone? serialization? — ở đây: domain boundary).
 */
