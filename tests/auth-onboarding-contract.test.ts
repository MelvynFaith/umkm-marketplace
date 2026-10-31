import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

type Node = Record<string, any>;
const draft: Node = parse(await readFile(new URL('../services/auth/openapi-onboarding.proposed.yaml', import.meta.url), 'utf8'));
const active: Node = parse(await readFile(new URL('../services/auth/openapi.yaml', import.meta.url), 'utf8'));
const operations = Object.entries(draft.paths as Node).flatMap(([path, item]) =>
  ['get', 'post', 'put', 'patch', 'delete'].filter(method => item[method]).map(method => ({ path, method, operation: item[method] as Node })));

function resolve(ref: string): Node {
  assert.ok(ref.startsWith('#/'), `external ref: ${ref}`);
  const result = ref.slice(2).split('/').reduce<any>((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], draft);
  assert.ok(result, `unresolved ref: ${ref}`);
  return result;
}
function walk(node: unknown, check: (value: Node) => void): void {
  if (node && typeof node === 'object') { check(node as Node); Object.values(node).forEach(child => walk(child, check)); }
}

test('NFR-DOC-01 NFR-API-03: local onboarding implementation preserves the proposed operation IDs and access contract', () => {
  assert.equal(draft.openapi, '3.0.3');
  assert.equal(draft['x-implementation-status'], 'proposed');
  assert.equal(operations.length, 6);
  assert.equal(new Set(operations.map(({ operation }) => operation.operationId)).size, operations.length);
  walk(draft, node => { if (node.$ref) resolve(node.$ref); });
  for (const { path, method, operation } of operations) {
    assert.equal(active.paths[path][method].operationId, operation.operationId);
    assert.deepEqual(active.paths[path][method].security, draft.security);
    assert.equal(active.paths[path][method]['x-storage-required'], 'postgres');
  }
});

test('FR-AUTH-07/08 NFR-SEC-02/03: onboarding requires JWT, correct role/scope and documents negative access responses', () => {
  for (const { path, operation } of operations) {
    assert.deepEqual(operation.security ?? draft.security, [{ bearerAuth: [] }]);
    assert.deepEqual(operation['x-allowed-roles'], path.startsWith('/admin/') ? ['admin'] : path.endsWith('/me') ? ['buyer', 'seller'] : ['buyer']);
    assert.equal(operation['x-required-scope'], path.startsWith('/admin/') ? 'manage:accounts' : 'read:catalog');
    assert.ok(operation.responses['401'] && operation.responses['403'] && operation.responses['503']);
  }
});

test('FR-AUTH-07 FR-CAT-01 NFR-SEC-03: own application can prefill a shop form without exposing an arbitrary-user lookup', () => {
  const own = draft.paths['/seller-applications/me'].get;
  assert.deepEqual(own.parameters ?? [], []);
  assert.equal(own.requestBody, undefined);
  assert.deepEqual(own['x-allowed-roles'], ['buyer', 'seller']);
  assert.equal(own.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/SellerApplication');
  assert.ok(own.responses['404']);
  assert.deepEqual(own.responses['200'].headers['Cache-Control'].schema.enum, ['no-store']);
  for (const field of ['shopName', 'shopDescription', 'status']) assert.ok(draft.components.schemas.SellerApplication.required.includes(field));
  assert.equal(active.paths['/seller-applications/me'].get.operationId, own.operationId);
});

test('FR-AUTH-07/08 NFR-SEC-03: request schemas reject role, owner and decision injection', () => {
  for (const { method, operation } of operations) {
    if (method !== 'post') continue;
    const schema = resolve(operation.requestBody.content['application/json'].schema.$ref);
    assert.equal(operation.requestBody.required, true);
    assert.equal(schema.type, 'object');
    assert.equal(schema.additionalProperties, false);
    for (const field of ['role', 'userId', 'shopId', 'status', 'reviewedBy']) assert.equal(schema.properties?.[field], undefined);
    assert.ok(operation.responses['409'], 'duplicate/terminal decisions need a conflict response');
  }
  const application = draft.components.schemas.SellerApplicationInput;
  assert.deepEqual(application.required, ['shopName', 'shopDescription']);
  assert.equal(application.properties.shopName.maxLength, 120);
  assert.equal(application.properties.shopDescription.maxLength, 2000);
});

test('FR-AUTH-08 NFR-SEC-10: responses expose neither provider identity nor credentials and retain the common error envelope', () => {
  for (const name of ['SellerApplication', 'UserAccess']) {
    const schema = draft.components.schemas[name];
    assert.equal(schema.additionalProperties, false);
    for (const field of ['email', 'googleSub', 'google_sub', 'password', 'access_token', 'refresh_token']) assert.equal(schema.properties[field], undefined);
  }
  for (const { operation } of operations) {
    for (const [code, response] of Object.entries(operation.responses as Node)) {
      if (Number(code) < 400) {
        assert.deepEqual(response.headers['Cache-Control'].schema.enum, ['no-store']);
        continue;
      }
      const actual = resolve(response.$ref);
      assert.equal(actual.content['application/json'].schema.$ref, '#/components/schemas/ErrorResponse');
    }
  }
  assert.deepEqual(draft.components.schemas.ErrorResponse.properties.error.required, ['code', 'message', 'correlationId']);
});

test('FR-AUTH-08 NFR-API-02: application listing is bounded and decisions use opaque internal IDs', () => {
  const list = draft.paths['/admin/seller-applications'].get;
  const status = list.parameters.find((p: Node) => p.name === 'status');
  assert.equal(status.schema.default, 'PENDING');
  assert.deepEqual(status.schema.enum, draft.components.schemas.ApplicationStatus.enum);
  const limit = list.parameters.find((p: Node) => p.name === 'limit');
  assert.deepEqual(limit.schema, { type: 'integer', minimum: 1, maximum: 50, default: 20 });
  assert.ok(list.parameters.some((p: Node) => p.name === 'cursor' && p.schema.maxLength === 512));
  assert.equal(draft.components.schemas.ApplicationPage.properties.items.maxItems, 50);
  assert.equal(draft.components.parameters.UserId.schema.format, undefined, 'user IDs must preserve legacy opaque IDs');
  for (const { path, operation } of operations.filter(value => value.path.includes('{'))) {
    assert.ok(operation.responses['404'], `${path} must document missing objects after authorization`);
    const parameter = resolve(operation.parameters[0].$ref);
    assert.equal(parameter.in, 'path');
    assert.equal(parameter.required, true);
  }
});
