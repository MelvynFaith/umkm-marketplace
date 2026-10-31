import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gatewayServiceBindings } from '../scripts/gateway-deployment-config.js';

test('Gateway preparation retains configured Order/Payment and does not invent missing Workers', () => {
  const initial = gatewayServiceBindings(undefined);
  assert.deepEqual(initial.map(row => row.binding), ['AUTH', 'CATALOG']);
  const previous = [...initial, { binding: 'ORDER', service: 'real-order', environment: 'staging' }, { binding: 'PAYMENT', service: 'real-payment' }];
  const copy = structuredClone(previous);
  assert.deepEqual(gatewayServiceBindings(previous), previous);
  assert.deepEqual(previous, copy);
});
test('Gateway Worker names are explicitly selectable without losing the other binding', () => {
  const prepared = gatewayServiceBindings([{ binding: 'PAYMENT', service: 'existing-payment' }], { order: 'new-order' });
  assert.equal(prepared.find(row => row.binding === 'ORDER')?.service, 'new-order');
  assert.equal(prepared.find(row => row.binding === 'PAYMENT')?.service, 'existing-payment');
});
test('Gateway preparation rejects ambiguous bindings and URL-like targets', () => {
  assert.throws(() => gatewayServiceBindings({}));
  assert.throws(() => gatewayServiceBindings([{ binding: 'ORDER', service: 'one' }, { binding: 'ORDER', service: 'two' }]));
  for (const name of ['', 'https://example.test', '../order', 'service name']) assert.throws(() => gatewayServiceBindings([], { order: name }));
});
