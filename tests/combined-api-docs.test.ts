import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { combineOpenApi } from '../scripts/combine-openapi.mjs';

const sources = await Promise.all(['auth', 'order', 'payment'].map(async name => ({
  name, spec: parse(await readFile(new URL(`../services/${name}/openapi.yaml`, import.meta.url), 'utf8')),
})));
const methods = ['get', 'post', 'put', 'patch', 'delete'];

test('combined contract resolves every reference without mixing service components', () => {
  const spec = combineOpenApi(sources, 'https://gateway.example.com');
  function walk(value: any) {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) assert.ok(value.$ref.slice(2).split('/').reduce((node: any, key: string) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], spec), value.$ref);
    Object.values(value).forEach(walk);
  }
  walk(spec);
  for (const prefix of ['Auth', 'Order', 'Payment']) assert.ok(spec.components.schemas[`${prefix}_ErrorResponse`]);
  assert.ok(spec.paths['/auth/health']);
  assert.equal(spec.paths['/health'], undefined);
  assert.equal(spec.paths['/'], undefined);
});

test('merged operations preserve source authentication, including public webhook and inherited Order JWT', () => {
  const spec = combineOpenApi(sources, 'https://gateway.example.com');
  for (const { name, spec: source } of sources) {
    const prefix = name[0].toUpperCase() + name.slice(1);
    for (const [path, item] of Object.entries(source.paths) as [string, any][]) {
      if (name === 'auth' && path === '/') continue;
      for (const method of methods) {
        if (!item[method]) continue;
        let targetPath = path;
        if (name === 'auth' && path === '/health') targetPath = '/auth/health';
        if (name === 'payment' && path === '/health') targetPath = '/payments/health';
        const actual = spec.paths[targetPath][method];
        const expected = (item[method].security ?? source.security ?? []).map((row: any) => Object.fromEntries(Object.entries(row).map(([key, value]) => [`${prefix}_${key}`, value])));
        assert.deepEqual(actual.security, expected, `${path} ${method}`);
        assert.equal(actual.servers, undefined);
      }
    }
  }
  assert.deepEqual(spec.paths['/webhooks/xendit'].post.security, [{ Payment_xenditCallbackToken: [] }]);
});

test('direct local docs retain each service endpoint and do not mutate source contracts', () => {
  const before = structuredClone(sources);
  const spec = combineOpenApi(sources);
  assert.equal(spec.paths['/health'].get.servers[0].url, 'http://127.0.0.1:3001');
  assert.equal(spec.paths['/orders'].post.servers[0].url, sources[1].spec.servers[0].url);
  assert.equal(spec.paths['/payments'].get.servers[0].url, 'http://127.0.0.1:3004');
  assert.deepEqual(sources, before);
  assert.throws(() => combineOpenApi([sources[0], sources[0]]), /Duplicate API path/);
});

test('Auth publishes synthetic examples for onboarding, profile and client credentials', () => {
  const spec = sources[0].spec;
  assert.equal(spec.components.schemas.SellerApplication.example.status, 'PENDING');
  assert.equal(spec.paths['/auth/me'].get.responses['200'].content['application/json'].example.email, 'buyer@example.com');
  assert.match(spec.paths['/auth/token'].post.requestBody.content['application/x-www-form-urlencoded'].example.client_secret, /^EXAMPLE_ONLY/);
});

