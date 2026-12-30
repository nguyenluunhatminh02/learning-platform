/**
 * Order API — Express routes.
 * Wire orderService + userStore. Một số route có TODO(Learner).
 */
import { Router } from 'express';
import { lineTotal, cartTotal } from '../service/orderService.js';
import { getUser, listUsers } from '../service/userStore.js';

export const api = Router();

/** GET /api/health — đã hoàn thành (smoke check) */
api.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

/**
 * GET /api/users/:id
 * 200 → { id, name, email }
 * 404 → { error: 'user not found' }
 * (Pact interaction #1 — xem tests/pact/consumer/)
 */
api.get('/users/:id', (req, res) => {
  const user = getUser(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'user not found' });
  }
  res.json(user);
});

/**
 * GET /api/users — danh sách (E2E smoke)
 */
api.get('/users', (_req, res) => {
  res.json(listUsers());
});

/**
 * POST /api/orders
 * Body: { userId: string, items: [{ sku, qty }] }
 * 201 → { orderId, userId, total, lines: [{ sku, qty, lineTotal }] }
 * 422 → { error: '...' } khi validation fail
 *
 * TODO(Learner): gọi cartTotal/lineTotal từ orderService; validate userId + items.
 * (Pact interactions #2/#3 — xem tests/pact/consumer/)
 */
api.post('/orders', (req, res) => {
  // TODO(Learner): implement — hiện chỉ là stub để learner tự điền
  const { userId, items } = req.body ?? {};
  if (!userId || !Array.isArray(items) || items.length === 0) {
    return res.status(422).json({ error: 'userId and non-empty items required' });
  }
  // TODO(Learner): tính total bằng cartTotal(items), sinh orderId, trả 201
  res.status(501).json({ error: 'TODO: implement POST /orders' });
});
