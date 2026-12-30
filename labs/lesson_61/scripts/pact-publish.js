#!/usr/bin/env node
/**
 * Publish pact lên Broker (Lab 2 nâng cao).
 * Yêu cầu: docker running + PACT_BROKER_URL (mặc định http://localhost:9292)
 *
 * Cách dựng Broker (xem README):
 *   docker compose -f scripts/pact-broker.docker-compose.yml up -d
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACT_CONFIG } from '../pact.config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pactFile = path.join(__dirname, '../pacts/web-frontend-order-api.json');

const { spawnSync } = await import('node:child_process');

if (!process.env.PACT_BROKER_URL) {
  console.warn('[pact-publish] PACT_BROKER_URL chưa set — chỉ local verify, không publish.');
  process.exit(0);
}

const result = spawnSync(
  'npx',
  [
    '@pact-foundation/pact-cli',
    'publish',
    pactFile,
    '--consumer-app-version',
    '1.0.0',
    '--broker-base-url',
    PACT_CONFIG.brokerBaseUrl,
    ...(PACT_CONFIG.brokerToken ? ['--broker-token', PACT_CONFIG.brokerToken] : []),
  ],
  { stdio: 'inherit' },
);
process.exit(result.status ?? 0);
