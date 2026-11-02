import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

type Node = Record<string, any>;
const source = await readFile(new URL('../services/catalog/internal-openapi.yaml', import.meta.url), 'utf8');
const spec: Node = parse(source);
const operations = Object.entries(spec.paths as Node).flatMap(([path, item]) =>
  ['get', 'post', 'patch', 'put', 'delete'].filter(method => item[method]).map(method => ({ path, operation: item[method] as Node })));
const byId = Object.fromEntries(operations.map(({ operation }) => [operation.operationId, operation]));

function resolve(ref: string): any {
  return ref.slice(2).split('/').reduce<any>((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], spec);
}
function refs(value: unknown, found: string[] = []): string[] {
  if (value && typeof value === 'object') {
    if (typeof (value as Node).$ref === 'string') found.push((value as Node).$ref);
    Object.values(value).forEach(child => refs(child, found));
  }
  return found;
}

test('FR-CAT-06, NFR-DOC-01: reservation contract is OpenAPI 3.0.3 with resolvable local refs and quoted codes', () => {
  assert.equal(spec.openapi, '3.0.3');
  for (const ref of refs(spec)) assert.ok(ref.startsWith('#/') && resolve(ref), `bad ref ${ref}`);
  assert.doesNotMatch(source, /^\s+[1-5]\d\d:/m);
});

test('FR-CAT-06: every operation is internal and needs its own Client Credentials scope', () => {
  const scopes = Object.keys(spec.components.securitySchemes.serviceToken.flows.clientCredentials.scopes);
  assert.deepEqual(scopes.sort(), ['commit:stock', 'release:stock', 'reserve:stock']);
  const expected: Record<string, string> = { reserveStock: 'reserve:stock', commitReservation: 'commit:stock', releaseReservation: 'release:stock' };
  for (const { path, operation } of operations) {
    assert.match(path, /^\/internal\//);
    assert.deepEqual(operation.security, [{ serviceToken: [expected[operation.operationId]] }], `${operation.operationId} scope`);
    assert.ok(operation.responses['401'] && operation.responses['403'], `${operation.operationId} must document 401 and 403`);
  }
});

test('NFR-REL-03/04: reserve is keyed by orderId, takes no price, and documents replay and stock conflict', () => {
  const body = resolve(byId.reserveStock.requestBody.content['application/json'].schema.$ref);
  const item = resolve(body.properties.items.items.$ref);
  assert.deepEqual(body.required, ['orderId', 'items']);
  assert.equal(body.additionalProperties, false);
  assert.deepEqual(Object.keys(item.properties).sort(), ['productId', 'quantity']);
  for (const code of ['200', '201', '409']) assert.ok(byId.reserveStock.responses[code], `reserveStock must document ${code}`);
});

test('ADR-0006: commit and release are the only two exits from ACTIVE and each documents the conflict with the other', () => {
  assert.deepEqual(spec.components.schemas.ReservationStatus.enum, ['ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED']);
  assert.match(byId.commitReservation.responses['409'].description, /RESERVATION_RELEASED/);
  assert.match(byId.commitReservation.responses['409'].description, /RESERVATION_EXPIRED/);
  assert.match(byId.releaseReservation.responses['409'].description, /RESERVATION_COMMITTED/);
  for (const id of ['commitReservation', 'releaseReservation']) {
    const body = resolve(byId[id].requestBody.content['application/json'].schema.$ref);
    assert.deepEqual(body.required, ['orderId'], `${id} must check the orderId link`);
  }
});

test('ADR-0006: a reservation exposes expiresAt and the later commitDeadline', () => {
  const reservation = spec.components.schemas.Reservation;
  for (const field of ['expiresAt', 'commitDeadline']) assert.ok(reservation.required.includes(field));
  const example = byId.reserveStock.responses['201'].content['application/json'].example;
  const graceMs = Date.parse(example.commitDeadline) - Date.parse(example.expiresAt);
  assert.equal(graceMs, 10 * 60 * 1000);
  assert.equal(Date.parse(example.expiresAt) - Date.parse(example.createdAt), 15 * 60 * 1000);
});

test('error responses share the gateway error envelope', () => {
  for (const { operation } of operations) {
    for (const [code, response] of Object.entries(operation.responses as Node)) {
      if (Number(code) < 400) continue;
      const resolved = response.$ref ? resolve(response.$ref) : response;
      assert.equal(resolved.content['application/json'].schema.$ref, '#/components/schemas/ErrorResponse');
    }
  }
});

test('FR-ORD-05, FR-ORD-09: a reservation names the shop owner so Order can authorize the seller', () => {
  const reservation = spec.components.schemas.Reservation;
  assert.ok(reservation.required.includes('shopOwnerId'));
  assert.equal(byId.reserveStock.responses['201'].content['application/json'].example.shopOwnerId, 'demo:seller-d');
});
