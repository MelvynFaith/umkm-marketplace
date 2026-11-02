import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const collection = JSON.parse(await readFile(
  new URL('../postman/catalog-lifecycle.postman_collection.json', import.meta.url), 'utf8',
));
const environment = JSON.parse(await readFile(
  new URL('../postman/sesi-08.local.example.postman_environment.json', import.meta.url), 'utf8',
));
const requests = collection.item.flatMap((folder: any) => folder.item);

test('NFR-DOC-02, NFR-TEST-02: Catalog Postman lifecycle covers seller CRUD and admin key lifecycle', () => {
  const expected = [
    'Seller creates a shop',
    'Seller cannot create a second shop',
    'Seller creates a product',
    'Admin issues a shop-bound partner key',
    'Partner updates own product stock',
    'Admin rotates partner key',
    'Rotated key invalidates the old key',
    'Admin revokes the rotated partner key',
    'Revoked partner key is rejected',
    'Seller deletes the product after reservations end',
  ];
  for (const name of expected) assert.ok(requests.some((item: any) => item.name === name), `missing Postman request: ${name}`);
});

test('FR-CAT-06, NFR-REL-03/04: Postman exercises reserve replay, 409 mismatch, release, and commit', () => {
  const expected = [
    ['Catalog reserves stock atomically', 'POST', '{{catalog_base_url}}/internal/reservations'],
    ['Same order replays its reservation', 'POST', '{{catalog_base_url}}/internal/reservations'],
    ['Changed items conflict for the same order', 'POST', '{{catalog_base_url}}/internal/reservations'],
    ['Order releases its reservation', 'POST', '{{catalog_base_url}}/internal/reservations/{{release_reservation_id}}/release'],
    ['Commit cannot win after release', 'POST', '{{catalog_base_url}}/internal/reservations/{{release_reservation_id}}/commit'],
    ['Catalog reserves stock for a second order', 'POST', '{{catalog_base_url}}/internal/reservations'],
    ['Payment commits the reservation', 'POST', '{{catalog_base_url}}/internal/reservations/{{commit_reservation_id}}/commit'],
  ];
  for (const [name, method, url] of expected) {
    const request = requests.find((item: any) => item.name === name);
    assert.ok(request, `missing Postman request: ${name}`);
    assert.equal(request.request.method, method);
    assert.equal(request.request.url, url);
    assert.ok(request.event?.some((event: any) => event.listen === 'test'), `${name} must assert its result`);
  }
});

test('NFR-TEST-02: shared Postman environment contains no live admin, partner, or service credentials', () => {
  for (const key of ['admin_token', 'partner_api_key', 'lifecycle_partner_key', 'service_client_secret', 'reservation_service_token']) {
    const value = environment.values.find((item: any) => item.key === key)?.value;
    assert.equal(value, '', `${key} must remain a blank placeholder`);
  }
});
