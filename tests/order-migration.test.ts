import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const pg = new PGlite();
const orderId = '7b0e8a52-2f4c-4c43-9a51-0e6f3c1d2a10';
const reservationId = '3f2a1c9e-8d7b-4e6f-a5b4-1c2d3e4f5a6b';
before(async () => {
  await pg.exec(await readFile(new URL('../services/order/migrations/001_orders.sql', import.meta.url), 'utf8'));
});
beforeEach(() => pg.exec('TRUNCATE order_inbox, order_outbox, order_items, order_idempotency_keys, order_orders'));
after(() => pg.close());

function insertOrder(values: Record<string, unknown> = {}) {
  const row = {
    id: orderId, buyer_id: 'buyer', shop_id: 'shop-d', seller_id: 'demo:seller-d', reservation_id: reservationId,
    total_amount: 70000, created_at: '2026-10-30T10:00:00Z', updated_at: '2026-10-30T10:00:00Z',
    expires_at: '2026-10-30T10:15:00Z', commit_deadline: '2026-10-30T10:25:00Z', ...values,
  };
  const columns = Object.keys(row);
  return pg.query(`INSERT INTO order_orders(${columns.join(',')}) VALUES(${columns.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
}
async function rejects(work: Promise<unknown>, code: string) {
  await assert.rejects(work, (error: { code?: string }) => error.code === code);
}

test('FR-ORD-04: a new order starts PENDING_PAYMENT and an unknown status is rejected', async () => {
  await insertOrder();
  assert.equal((await pg.query<{ status: string }>('SELECT status FROM order_orders')).rows[0].status, 'PENDING_PAYMENT');
  await rejects(insertOrder({ id: crypto.randomUUID(), reservation_id: crypto.randomUUID(), status: 'REFUNDED' }), '23514');
});

test('FR-ORD-04: status timestamps must match the status', async () => {
  await rejects(insertOrder({ status: 'CANCELLED' }), '23514');
  await rejects(insertOrder({ status: 'SHIPPED', paid_at: '2026-10-30T10:05:00Z' }), '23514');
  await insertOrder({ status: 'CANCELLED', cancelled_at: '2026-10-30T10:01:00Z', cancellation_reason: 'BUYER_CANCELLED' });
});

test('ADR-0006: commitDeadline must be after expiresAt and one reservation backs one order', async () => {
  await rejects(insertOrder({ commit_deadline: '2026-10-30T10:15:00Z' }), '23514');
  await insertOrder();
  await rejects(insertOrder({ id: crypto.randomUUID() }), '23505');
});

test('FR-ORD-02, FR-ORD-08: item snapshot keeps integer rupiah with subtotal = unitPrice x quantity', async () => {
  await insertOrder();
  const item = 'INSERT INTO order_items(order_id,product_id,name,unit_price,quantity,subtotal) VALUES($1,$2,$3,$4,$5,$6)';
  await pg.query(item, [orderId, 'p-1', 'Kopi UMKM', 35000, 2, 70000]);
  await rejects(pg.query(item, [orderId, 'p-2', 'Teh', 10000, 2, 15000]), '23514');
  await rejects(pg.query(item, [orderId, 'p-3', 'Teh', -1, 1, -1]), '23514');
  await rejects(pg.query(item, [orderId, 'p-1', 'Kopi UMKM', 35000, 1, 35000]), '23505');
  await rejects(insertOrder({ id: crypto.randomUUID(), reservation_id: crypto.randomUUID(), currency: 'USD' }), '23514');
});

test('NFR-REL-03: one Idempotency-Key per buyer; another buyer may reuse the same key value', async () => {
  const key = 'INSERT INTO order_idempotency_keys(buyer_id,idempotency_key,request_hash,order_id,locked_until) VALUES($1,$2,$3,$4,now())';
  const idempotencyKey = crypto.randomUUID();
  await pg.query(key, ['buyer', idempotencyKey, 'a'.repeat(64), crypto.randomUUID()]);
  await rejects(pg.query(key, ['buyer', idempotencyKey, 'b'.repeat(64), crypto.randomUUID()]), '23505');
  await pg.query(key, ['other', idempotencyKey, 'a'.repeat(64), crypto.randomUUID()]);
  await rejects(pg.query(key, ['buyer', crypto.randomUUID(), 'not-a-hash', crypto.randomUUID()]), '23514');
});

test('NFR-REL-05: the inbox accepts an event once per consumer; the outbox only holds Order events', async () => {
  const inbox = 'INSERT INTO order_inbox(consumer_name,event_id) VALUES($1,$2)';
  const eventId = crypto.randomUUID();
  await pg.query(inbox, ['order-payment-events', eventId]);
  await rejects(pg.query(inbox, ['order-payment-events', eventId]), '23505');
  await insertOrder();
  const outbox = 'INSERT INTO order_outbox(event_id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)';
  await pg.query(outbox, [crypto.randomUUID(), 'order.created', orderId, '{}']);
  await rejects(pg.query(outbox, [crypto.randomUUID(), 'payment.succeeded', orderId, '{}']), '23514');
});
