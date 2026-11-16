import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthApp } from '../services/auth/src/index.js';
import type { AuthEnv } from '../services/auth/src/types.js';

const env = { APP_ENV: 'test', FRONTEND_ORIGIN: 'https://frontend.test' } as AuthEnv;
test('Auth logs one sanitized entry for success, errors and CORS preflight', async () => {
  const entries: Record<string, unknown>[] = [];
  const app = createAuthApp({ log: entry => entries.push(entry) });
  const id = '11111111-1111-4111-8111-111111111111';
  for (const [method, path] of [['GET', '/health'], ['GET', '/missing'], ['OPTIONS', '/health']]) {
    const response = await app.request(path + '?code=private-query', { method,
      headers: { 'X-Correlation-ID': id, Authorization: 'Bearer private-token', Cookie: 'private-cookie',
        Origin: 'https://frontend.test', 'Access-Control-Request-Method': 'GET' } }, env);
    const entry = entries.at(-1)!;
    assert.equal(entry.status, response.status);
    assert.equal(entry.path, path);
    assert.equal(entry.method, method);
    assert.equal(entry.service, 'auth');
    assert.equal(typeof entry.durationMs, 'number');
    assert.equal(entry.correlationId, response.headers.get('X-Correlation-ID'));
    assert.equal(entry.correlationId, id);
  }
  assert.equal(entries.length, 3);
  assert.doesNotMatch(JSON.stringify(entries), /private-query|private-token|private-cookie/);
});
test('Auth keeps serving when the logging sink fails', async () => {
  const app = createAuthApp({ log: () => { throw new Error('sink offline'); } });
  assert.equal((await app.request('/health', {}, env)).status, 200);
});
