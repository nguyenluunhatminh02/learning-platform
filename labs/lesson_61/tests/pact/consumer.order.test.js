/**
 * Pact CONSUMER test — web-frontend gọi order-api (Lab 2).
 *
 * Ý nghĩa: mock server của Pact giả lập provider; consumer ghi lại
 * "tôi mong đợi response thế này" → sinh file pacts/*.json.
 * Provider sau đó verify file đó API thật (xem README §Pact).
 *
 * Chạy: npm run test:pact
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { like, integer, string, eachLike, matching } = MatchersV3;

const provider = new PactV3({
  consumer: 'web-frontend',
  provider: 'order-api',
  dir: path.join(__dirname, '../../pacts'),
  logLevel: 'warn',
});

after(async () => {
  await provider.finalize();
});

test('GET /api/users/42 — user exists', async () => {
  // TODO(Learner): complete interaction
  await provider
    .given('user 42 exists')
    .uponReceiving('a request for user 42')
    .withRequest({
      method: 'GET',
      path: '/api/users/42',
    })
    .willRespondWith({
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: {
        // TODO(Learner): thay like(...) bằng assert cụ thể hơn nếu muốn
        id: like('42'),
        name: like('Ada Lovelace'),
        email: matching('[^@]+@[^@]+', 'ada@example.com'),
      },
    })
    .executeTest(async (mockServer) => {
      const res = await fetch(`${mockServer.url}/api/users/42`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.id, '42');
      // TODO(Learner): assert thêm name/email
    });
});

test('POST /api/orders — tạo order thành công (201)', async () => {
  // TODO(Learner): viết interaction POST /api/orders
  // Body request: { userId: '42', items: [{ sku: 'SKU-1', qty: 2 }] }
  // Body response 201: { orderId: like(...), userId: '42', total: integer(), lines: eachLike({...}) }
  // Sau đó gọi mockServer và assert status + fields.
  //
  // Gợi ý — dùng pattern:
  //   await provider.given('user 42 exists')
  //     .uponReceiving('a request to create an order')
  //     .withRequest({ method: 'POST', path: '/api/orders', body: {...} })
  //     .willRespondWith({ status: 201, body: { ... } })
  //     .executeTest(async (mockServer) => { ... });
  assert.ok(true, 'TODO: implement POST /api/orders interaction');
});

test('GET /api/users/999 — user not found (404)', async () => {
  // TODO(Learner): interaction lỗi 404 — contract "negative path"
  assert.ok(true, 'TODO: implement 404 interaction');
});
