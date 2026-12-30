/**
 * Pact PROVIDER verification (mẫu).
 * Khi learner đã có file pacts/web-frontend-order-api.json:
 *   1. Chạy app: npm start
 *   2. Chạy: npx playwright test  (hoặc node --test tests/pact/provider.verify.test.js)
 *
 * Script này minh họa cách verify contract API thật — TODO(Learner) hoàn thiện.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Verifier } from '@pact-foundation/pact';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACT_DIR = path.join(__dirname, '../../pacts');
const PORT = process.env.PORT ?? 3001;

// Chỉ chạy khi learner đã bật app và có pact file
const hasPact = false; // TODO(Learner): đổi true sau khi consumer test sinh file

test('provider verification against real API', { skip: !hasPact }, async () => {
  const verifier = new Verifier({
    consumer: 'web-frontend',
    provider: 'order-api',
    pactUrls: [path.join(PACT_DIR, 'web-frontend-order-api.json')],
    providerBaseUrl: `http://127.0.0.1:${PORT}`,
    stateHandlers: {
      'user 42 exists': async () => {
        // TODO(Learner): seed fixture — gọi /api/... hoặc reset userStore
        return 'user 42 exists';
      },
    },
  });

  const result = await verifier.verifyProvider();
  assert.ok(result, 'verification failed');
});
