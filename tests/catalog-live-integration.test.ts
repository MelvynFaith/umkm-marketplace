import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair } from 'jose';
import { createCatalogApp } from '../services/catalog/src/index.js';
import { createMemoryStore } from '../services/catalog/src/store.js';
import { bindingCatalog } from '../services/order/src/catalog.js';
import { issueToken } from '../packages/security/src/index.js';
import type { CatalogEnv } from '../services/catalog/src/types.js';

test('FR-CAT-06, FR-ORD-02/03, NFR-REL-04: Order Catalog client reserves and releases against the real Catalog Worker', async () => {
  const keys = await generateKeyPair('RS256', { extractable: true });
  const env: CatalogEnv & { JWT_PRIVATE_JWK: string } = {
    APP_ENV: 'test',
    CATALOG_STORAGE: 'memory',
    JWT_ISSUER: 'http://auth.example.test',
    JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'catalog-live-integration-test' }),
    JWT_PRIVATE_JWK: JSON.stringify(await exportJWK(keys.privateKey)),
  };
  const serviceToken = await issueToken({
    sub: 'order-service',
    role: 'service',
    scope: 'reserve:stock release:stock',
  }, env);
  const store = createMemoryStore();
  const app = createCatalogApp({ store });
  const catalog = bindingCatalog({
    ORDER_CLIENT_ID: 'order-service',
    ORDER_CLIENT_SECRET: 'test-only-secret',
    AUTH: {
      async fetch(request) {
        assert.equal(new URLSearchParams(await request.text()).get('grant_type'), 'client_credentials');
        return Response.json({ access_token: serviceToken, token_type: 'Bearer', expires_in: 900 });
      },
    },
    CATALOG: {
      fetch: async request => app.fetch(request, env),
    },
  });
  const orderId = crypto.randomUUID();
  const correlationId = crypto.randomUUID();
  const items = [{ productId: 'p-1', quantity: 2 }];

  const created = await catalog.reserve(orderId, items, correlationId);
  assert.ok(created.ok);
  assert.equal(created.reservation.status, 'ACTIVE');
  assert.equal(created.reservation.totalAmount, 70000);
  assert.equal(created.reservation.items[0]?.unitPrice, 35000);
  assert.equal((await store.get('p-1'))?.reserved, 2);

  const replay = await catalog.reserve(orderId, items, correlationId);
  assert.ok(replay.ok);
  assert.equal(replay.reservation.reservationId, created.reservation.reservationId);
  assert.equal((await store.get('p-1'))?.reserved, 2);

  await catalog.release(created.reservation.reservationId, orderId, correlationId);
  assert.equal((await store.get('p-1'))?.reserved, 0);
  assert.equal((await store.get('p-1'))?.onHand, 10);
});
