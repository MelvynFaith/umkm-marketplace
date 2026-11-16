import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePaymentEvent } from '../services/order/src/payment-events.js';
import { buildPaymentEvent } from '../services/payment/src/lib/outbox.js';

const payment = {
  id: '11111111-1111-4111-8111-111111111111',
  order_id: '22222222-2222-4222-8222-222222222222',
  amount: 25000,
  currency: 'IDR',
};

test('Payment-produced payment.* envelopes are accepted by Order.parsePaymentEvent', () => {
  const produced = [
    buildPaymentEvent(payment, 'payment.succeeded'),
    buildPaymentEvent(payment, 'payment.failed', 'DENIED'),
    buildPaymentEvent(payment, 'payment.expired'),
  ];
  for (const event of produced) {
    const parsed = parsePaymentEvent(event.payload);
    assert.ok(parsed, `${event.type} must match the Order payment event parser`);
    assert.equal(parsed.type, event.type);
    assert.equal(parsed.data.orderId, payment.order_id);
    assert.equal(parsed.data.paymentId, payment.id);
  }
});

test('Order.parsePaymentEvent rejects incompatible producer envelopes and mismatched aggregates', () => {
  const event = buildPaymentEvent(payment, 'payment.succeeded').payload;
  const data = event.data as Record<string, unknown>;
  assert.equal(parsePaymentEvent({ ...event, producer: 'order-service' }), null);
  assert.equal(parsePaymentEvent({ ...event, aggregateId: payment.order_id }), null);
  assert.equal(parsePaymentEvent({ ...event, data: { ...data, amount: '25000' } }), null);
});
