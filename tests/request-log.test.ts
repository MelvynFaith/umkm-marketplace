import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthApp } from '../services/auth/src/index.js';
import { createCatalogApp } from '../services/catalog/src/index.js';
import type { RequestLogEntry } from '../packages/request-log.js';

const id = '4f6c1d2e-8a3b-4c5d-9e7f-0a1b2c3d4e5f';
const env = { APP_ENV: 'development', CATALOG_STORAGE: 'memory', ALLOWED_ORIGINS: '' } as never;

test('NFR-OBS-02: Auth logs one entry per request with the correlation ID and no query string', async () => {
  const entries: RequestLogEntry[] = [];
  const app = createAuthApp({ log: entry => entries.push(entry) });
  const response = await app.request('/health?code=secret-code&email=a@b.test', { headers: { 'X-Correlation-ID': id } }, env);
  assert.equal(response.status, 200);
  assert.equal(entries.length, 1);
  assert.deepEqual({ ...entries[0], durationMs: 0 }, { service: 'auth', correlationId: id, method: 'GET', route: '/health', status: 200, durationMs: 0 });
  assert.doesNotMatch(JSON.stringify(entries), /secret-code|a@b\.test/);
  const missing = await app.request('/nope', {}, env);
  assert.equal(entries[1].status, 404);
  assert.equal(entries[1].correlationId, missing.headers.get('X-Correlation-ID'));
});

test('NFR-OBS-02: Catalog logs one entry per request with the correlation ID and no query string', async () => {
  const entries: RequestLogEntry[] = [];
  const app = createCatalogApp({ log: entry => entries.push(entry) });
  const response = await app.request('/health?token=secret-token', { headers: { 'X-Correlation-ID': id } }, env);
  assert.equal(response.status, 200);
  assert.equal(entries.length, 1);
  assert.deepEqual({ ...entries[0], durationMs: 0 }, { service: 'catalog', correlationId: id, method: 'GET', route: '/health', status: 200, durationMs: 0 });
  assert.doesNotMatch(JSON.stringify(entries), /secret-token/);
  assert.equal(response.headers.get('X-Correlation-ID'), id);
});
