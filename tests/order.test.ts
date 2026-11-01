import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { createOrderApp, type OrderEnv } from '../services/order/src/index.js';

const env: OrderEnv = { APP_ENV: 'test' };
const spec = parse(await readFile(new URL('../services/order/openapi.yaml', import.meta.url), 'utf8'));
const app = createOrderApp();

test('NFR-DOC-01: /health answers the orderHealth contract that the gateway maps from /orders/health', async () => {
  const response = await app.request('/health', {}, env);
  assert.equal(response.status, 200);
  const body = await response.json() as Record<string, string>;
  const schema = spec.paths['/orders/health'].get.responses['200'].content['application/json'].schema;
  assert.deepEqual(Object.keys(body).sort(), [...schema.required].sort());
  assert.ok(schema.properties.service.enum.includes(body.service));
  assert.ok(schema.properties.status.enum.includes(body.status));
});

test('unknown routes use the shared error envelope and echo a valid correlation ID', async () => {
  const id = '7b0e8a52-2f4c-4c43-9a51-0e6f3c1d2a10';
  const response = await app.request('/nope', { headers: { 'X-Correlation-ID': id } }, env);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('X-Correlation-ID'), id);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { error: { code: 'NOT_FOUND', message: 'Route tidak ditemukan', correlationId: id } });
});

test('an invalid correlation ID is replaced with a generated UUID', async () => {
  const response = await app.request('/health', { headers: { 'X-Correlation-ID': 'not-a-uuid' } }, env);
  assert.match(response.headers.get('X-Correlation-ID') ?? '', /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[a-f\d]{4}-[a-f\d]{12}$/);
});
