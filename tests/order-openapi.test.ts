import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

type Node = Record<string, any>;
const spec: Node = parse(await readFile(new URL('../services/order/openapi.yaml', import.meta.url), 'utf8'));
const methods = ['get', 'post', 'put', 'patch', 'delete'];
const operations = Object.entries(spec.paths as Node).flatMap(([path, item]) =>
  methods.filter(method => item[method]).map(method => ({ path, method, operation: item[method] as Node, item })));

function resolve(ref: string): unknown {
  return ref.slice(2).split('/').reduce<any>((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], spec);
}
function refs(value: unknown, found: string[] = []): string[] {
  if (value && typeof value === 'object') {
    if (typeof (value as Node).$ref === 'string') found.push((value as Node).$ref);
    Object.values(value).forEach(child => refs(child, found));
  }
  return found;
}

test('NFR-DOC-01: Order contract is OpenAPI 3.0.3 with local, resolvable $ref only', () => {
  assert.equal(spec.openapi, '3.0.3');
  for (const ref of refs(spec)) {
    assert.ok(ref.startsWith('#/'), `external ref ${ref}`);
    assert.ok(resolve(ref), `unresolved ref ${ref}`);
  }
});

test('NFR-DOC-01: operation IDs are unique and status codes are quoted strings', async () => {
  const ids = operations.map(({ operation }) => operation.operationId);
  assert.equal(new Set(ids).size, ids.length);
  for (const { operation } of operations) {
    for (const code of Object.keys(operation.responses)) assert.match(code, /^[1-5]\d\d$/);
  }
  // The YAML parser turns unquoted keys into strings too, so check the source text directly.
  const source = await readFile(new URL('../services/order/openapi.yaml', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s+[1-5]\d\d:/m);
});

test('NFR-SEC-02/03: every order operation requires a bearer JWT; only health is public', () => {
  for (const { path, operation } of operations) {
    const security = operation.security ?? spec.security;
    if (path === '/orders/health') assert.deepEqual(security, []);
    else {
      assert.deepEqual(security, [{ bearerAuth: [] }], `${path} must require bearerAuth`);
      assert.ok(operation.responses['401'], `${path} must document 401`);
    }
  }
});

test('FR-ORD-02/08, NFR-REL-03: create order needs Idempotency-Key and accepts only productId and quantity', () => {
  const create = spec.paths['/orders'].post;
  const params: Node[] = create.parameters.map((p: Node) => resolve(p.$ref) as Node);
  assert.ok(params.some(p => p.in === 'header' && p.name === 'Idempotency-Key' && p.required === true));
  const body = resolve(create.requestBody.content['application/json'].schema.$ref) as Node;
  const item = resolve(body.properties.items.items.$ref) as Node;
  assert.equal(body.additionalProperties, false);
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(Object.keys(item.properties).sort(), ['productId', 'quantity']);
  for (const code of ['201', '400', '409', '503']) assert.ok(create.responses[code], `createOrder must document ${code}`);
});

test('FR-ORD-04: order status enum matches the ADR-0009 lifecycle', () => {
  assert.deepEqual(spec.components.schemas.OrderStatus.enum,
    ['PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED']);
});

test('FR-ORD-06/09/10: state transitions document 404 for hidden orders and 409 for invalid transitions', () => {
  for (const action of ['cancel', 'ship', 'complete']) {
    const operation = spec.paths[`/orders/{orderId}/${action}`].post;
    assert.ok(operation.responses['404'] && operation.responses['409'], `${action} must document 404 and 409`);
  }
});

test('error responses share the gateway error envelope', () => {
  for (const { operation } of operations) {
    for (const [code, response] of Object.entries(operation.responses as Node)) {
      if (Number(code) < 400) continue;
      const resolved = (response.$ref ? resolve(response.$ref) : response) as Node;
      assert.equal(resolved.content['application/json'].schema.$ref, '#/components/schemas/ErrorResponse');
    }
  }
});

test('Lab 11: every Order error response documents an example with its error code', () => {
  const media = (response: Node) => (response.$ref ? resolve(response.$ref) as Node : response).content?.['application/json'];
  for (const { path, method, operation } of operations) {
    for (const [code, response] of Object.entries(operation.responses as Node)) {
      if (!code.startsWith('4') && !code.startsWith('5')) continue;
      const content = media(response as Node);
      const examples = content.examples ? Object.values(content.examples as Node).map((e: Node) => e.value) : [content.example];
      for (const example of examples) assert.match(example?.error?.code ?? '', /^[A-Z_]+$/, `${method} ${path} ${code}`);
    }
  }
});
