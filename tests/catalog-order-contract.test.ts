import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { bindingCatalog } from '../services/order/src/catalog.js';

type Node = Record<string, any>;
const spec: Node = parse(await readFile(new URL('../services/catalog/internal-openapi.yaml', import.meta.url), 'utf8'));
const operation = (operationId: string) => Object.values(spec.paths as Node)
  .flatMap((path: Node) => Object.values(path))
  .find((candidate: any) => candidate.operationId === operationId) as Node;
const resolveRef = (ref: string) => ref.slice(2).split('/').reduce<Node | undefined>(
  (node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')],
  spec,
);
const pathFor = (operationId: string) => Object.entries(spec.paths as Node)
  .find(([, path]) => Object.values(path as Node).some((candidate: any) => candidate.operationId === operationId))?.[0];

test('FR-CAT-06, FR-ORD-02, NFR-REL-03/04: Order reservation requests follow the Catalog contract', async () => {
  const tokenRequests: URLSearchParams[] = [];
  const catalogRequests: { path: string; body: Node; correlationId: string | null }[] = [];
  const orderId = crypto.randomUUID();
  const reservationId = crypto.randomUUID();
  const correlationId = crypto.randomUUID();
  const reservation = {
    reservationId, orderId, shopId: 'shop-d', shopOwnerId: 'demo:seller-d', status: 'ACTIVE',
    items: [{ productId: 'p-1', name: 'Kopi Rumpun Arabika 200 g', unitPrice: 35000, quantity: 2, subtotal: 70000 }],
    totalAmount: 70000, currency: 'IDR', createdAt: '2026-10-30T10:00:00Z',
    expiresAt: '2026-10-30T10:15:00Z', commitDeadline: '2026-10-30T10:25:00Z',
  };
  let catalogResponse: () => Response = () => Response.json(reservation, { status: 201 });
  const client = bindingCatalog({
    ORDER_CLIENT_ID: 'order-service',
    ORDER_CLIENT_SECRET: 'test-only-client-secret',
    AUTH: {
      fetch: async request => {
        tokenRequests.push(new URLSearchParams(await request.text()));
        return Response.json({ access_token: 'test-service-token', token_type: 'Bearer', expires_in: 900 });
      },
    },
    CATALOG: {
      fetch: async request => {
        catalogRequests.push({
          path: new URL(request.url).pathname,
          body: await request.clone().json() as Node,
          correlationId: request.headers.get('X-Correlation-ID'),
        });
        return catalogResponse();
      },
    },
  });
  const items = [{ productId: 'p-1', quantity: 2 }];

  const first = await client.reserve(orderId, items, correlationId);
  assert.equal(first.ok, true);
  catalogResponse = () => Response.json(reservation, { status: 200 });
  const replay = await client.reserve(orderId, items, correlationId);
  assert.equal(replay.ok, true);
  assert.deepEqual(catalogRequests[0].body, catalogRequests[1].body);
  assert.deepEqual(catalogRequests[0].body, { orderId, items });

  const reservePath = pathFor('reserveStock');
  const reserveOperation = operation('reserveStock');
  assert.equal(reservePath, '/internal/reservations');
  assert.equal(catalogRequests[0].path, reservePath);
  const reserveRequest = resolveRef(reserveOperation.requestBody.content['application/json'].schema.$ref)!;
  assert.deepEqual(reserveRequest.required.sort(), ['items', 'orderId']);
  assert.equal(reserveRequest.additionalProperties, false);
  assert.ok(reserveOperation.responses['200'] && reserveOperation.responses['201'] && reserveOperation.responses['409']);
  assert.ok(reserveOperation.security[0].serviceToken.includes('reserve:stock'));
  assert.equal(catalogRequests[0].correlationId, correlationId);

  catalogResponse = () => Response.json({
    error: { code: 'STOCK_CONFLICT', message: 'Stok tidak mencukupi', correlationId },
  }, { status: 409 });
  const conflict = await client.reserve(orderId, items, correlationId);
  assert.deepEqual(conflict, { ok: false, status: 409, code: 'STOCK_CONFLICT' });

  catalogResponse = () => Response.json(reservation, { status: 200 });
  await client.release(reservationId, orderId, correlationId);
  const releasePath = pathFor('releaseReservation');
  const releaseOperation = operation('releaseReservation');
  const releaseRequest = catalogRequests.at(-1)!;
  assert.equal(releasePath, '/internal/reservations/{reservationId}/release');
  assert.equal(releaseRequest.path, releasePath.replace('{reservationId}', reservationId));
  assert.deepEqual(releaseRequest.body, { orderId });
  const releaseBody = resolveRef(releaseOperation.requestBody.content['application/json'].schema.$ref)!;
  assert.deepEqual(releaseBody.required, ['orderId']);
  assert.ok(releaseOperation.security[0].serviceToken.includes('release:stock'));
  assert.ok(releaseOperation.responses['200'] && releaseOperation.responses['409']);
  assert.deepEqual(tokenRequests[0].get('scope')?.split(' ').sort(), ['commit:stock', 'release:stock', 'reserve:stock']);
});
