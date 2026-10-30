import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';

// ajv-formats is CommonJS; its default export sits on the module object.
const addFormats = ajvFormats.default;

type Event = { type: string; aggregateId: string; data: Record<string, any>; [key: string]: unknown };
const root = new URL('../packages/events/', import.meta.url);
const read = async (path: string) => JSON.parse(await readFile(new URL(path, root), 'utf8'));
const eventTypes = ['order.created', 'order.cancelled', 'payment.succeeded', 'payment.failed', 'payment.expired'];

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
for (const file of (await readdir(new URL('schemas/', root))).filter(name => name.endsWith('.schema.json'))) {
  ajv.addSchema(await read(`schemas/${file}`), file);
}
const validator = (type: string) => ajv.getSchema(`${type}.schema.json`)!;
const examples = Object.fromEntries(await Promise.all(eventTypes.map(async type => [type, await read(`examples/${type}.json`) as Event])));
const clone = (event: Event): Event => structuredClone(event);

test('AR-02: every event in the catalog has a schema and a valid example', () => {
  for (const type of eventTypes) {
    const validate = validator(type);
    assert.ok(validate, `missing schema for ${type}`);
    assert.ok(validate(examples[type]), `${type}: ${ajv.errorsText(validate.errors)}`);
  }
});

test('NFR-REL-03: the envelope requires eventId, correlationId and aggregateVersion', () => {
  for (const type of eventTypes) {
    for (const field of ['eventId', 'correlationId', 'aggregateVersion']) {
      const event = clone(examples[type]);
      delete event[field];
      assert.equal(validator(type)(event), false, `${type} without ${field} must be rejected`);
    }
  }
});

test('unknown fields are rejected in the envelope and in data', () => {
  for (const type of eventTypes) {
    const extraEnvelope = { ...clone(examples[type]), debug: true };
    const extraData = clone(examples[type]);
    extraData.data.buyerEmail = 'someone@example.com';
    assert.equal(validator(type)(extraEnvelope), false, `${type} envelope accepted an unknown field`);
    assert.equal(validator(type)(extraData), false, `${type} data accepted an unknown field`);
  }
});

test('an event is rejected by the schema of another type or producer', () => {
  const created = clone(examples['order.created']);
  assert.equal(validator('payment.succeeded')(created), false);
  created.producer = 'payment-service';
  assert.equal(validator('order.created')(created), false);
});

test('FR-ORD-08: money is integer rupiah in IDR only', () => {
  const created = clone(examples['order.created']);
  created.data.currency = 'USD';
  assert.equal(validator('order.created')(created), false);
  for (const value of [-1, 1.5, '70000']) {
    const paid = clone(examples['payment.succeeded']);
    paid.data.amount = value;
    assert.equal(validator('payment.succeeded')(paid), false, `amount ${JSON.stringify(value)} must be rejected`);
  }
});

test('examples are consistent: aggregateId, item subtotals and order total', () => {
  for (const type of eventTypes) {
    const event = examples[type];
    const expected = type.startsWith('order.') ? event.data.orderId : event.data.paymentId;
    assert.equal(event.aggregateId, expected, `${type} aggregateId`);
  }
  const { items, totalAmount } = examples['order.created'].data;
  for (const item of items) assert.equal(item.subtotal, item.unitPrice * item.quantity);
  assert.equal(totalAmount, items.reduce((sum: number, item: { subtotal: number }) => sum + item.subtotal, 0));
  assert.equal(examples['payment.succeeded'].data.amount, totalAmount);
});
