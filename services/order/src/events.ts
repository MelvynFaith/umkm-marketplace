import { CatalogUnavailable, type Catalog } from './catalog.js';
import { endPending } from './lifecycle.js';
import type { createOrders, InboxEntry } from './orders.js';

type Orders = ReturnType<typeof createOrders>;
// The part of a Cloudflare Queue producer binding that Order uses.
export interface EventQueue { send(body: unknown, options?: { contentType?: 'json' }): Promise<void> }

// Consumer name in order_inbox; one name per consuming service.
export const consumerName = 'order-service';

interface Envelope { eventId: string; type: string; version: number; occurredAt: string; correlationId: string; producer: string; aggregateId: string; aggregateVersion: number }
export type PaymentEvent = Envelope & (
  | { type: 'payment.succeeded'; data: { orderId: string; paymentId: string; paidAt: string; amount: number; currency: 'IDR' } }
  | { type: 'payment.failed'; data: { orderId: string; paymentId: string; reason: 'DENIED' | 'CANCELLED' | 'FAILED'; amount: number; currency: 'IDR' } }
  | { type: 'payment.expired'; data: { orderId: string; paymentId: string; amount: number; currency: 'IDR' } }
);

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const isUuid = (value: unknown) => typeof value === 'string' && uuid.test(value);
const isTime = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;

// Checks the required fields of packages/events payment.* v1. Workers cannot run Ajv at runtime
// (no new Function), so this mirrors the schema by hand; tests compare it with the schema examples.
// Unknown extra fields are accepted, so an added optional field never makes Order drop a payment.
export function parsePaymentEvent(body: unknown): { ok: true; event: PaymentEvent } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('event is not an object');
  const event = body as Record<string, any>;
  if (!['payment.succeeded', 'payment.failed', 'payment.expired'].includes(event.type)) return fail('unexpected type');
  if (event.version !== 1 || event.producer !== 'payment-service') return fail('unexpected version or producer');
  if (!isUuid(event.eventId) || !isUuid(event.correlationId) || !isUuid(event.aggregateId)) return fail('invalid envelope id');
  if (!isTime(event.occurredAt) || !Number.isInteger(event.aggregateVersion) || event.aggregateVersion < 1) return fail('invalid envelope');
  const data = event.data;
  if (!data || typeof data !== 'object' || !isUuid(data.orderId) || !isUuid(data.paymentId)) return fail('invalid data ids');
  if (!isCount(data.amount) || data.currency !== 'IDR') return fail('invalid amount');
  if (event.type === 'payment.succeeded' && !isTime(data.paidAt)) return fail('invalid paidAt');
  if (event.type === 'payment.failed' && !['DENIED', 'CANCELLED', 'FAILED'].includes(data.reason)) return fail('invalid reason');
  return { ok: true, event: event as PaymentEvent };
}

// Sends unsent outbox rows. A row is marked sent only after the queue accepted it; a failed send stops the
// run and the next run retries. Two overlapping runs may send a row twice, which consumers absorb with their inbox.
export async function relayOutbox(orders: Orders, queue: EventQueue, options: { olderThanSeconds: number; limit: number; aggregateId?: string }) {
  let sent = 0;
  for (const row of await orders.unsent(options)) {
    try { await queue.send(row.payload, { contentType: 'json' }); }
    catch { break; }
    await orders.markSent(row.eventId);
    sent++;
  }
  return sent;
}

// ack: done or not retryable. retry: a temporary failure; Queues redelivers, then moves it to the DLQ after max_retries.
export async function handlePaymentEvent(orders: Orders, catalog: Catalog, event: PaymentEvent): Promise<'ack' | 'retry'> {
  const inbox: InboxEntry = { consumer: consumerName, eventId: event.eventId };
  if (await orders.processed(inbox)) return 'ack';
  const order = await orders.get(event.data.orderId);
  // Payment only learns order IDs from order.created, so a missing order is temporary or a fault for the DLQ.
  if (!order) return 'retry';
  try {
    if (event.type === 'payment.succeeded') {
      if (event.data.amount !== order.totalAmount) { await orders.flag(order.id, inbox); return 'ack'; }
      if (order.status !== 'PENDING_PAYMENT' && order.status !== 'CANCELLED' && order.status !== 'EXPIRED') { await orders.remember(inbox); return 'ack'; }
      const committed = await catalog.commit(order.reservationId, order.id, event.correlationId);
      // Late payment: the stock was already released or expired. Payment handles the refund side (ADR-0006).
      if (!committed.ok) { await orders.flag(order.id, inbox); return 'ack'; }
      await orders.pay(order.id, event.data.paidAt, inbox);
      return 'ack';
    }
    // payment.failed or payment.expired never downgrade a paid order.
    if (order.status !== 'PENDING_PAYMENT') { await orders.remember(inbox); return 'ack'; }
    const reason = event.type === 'payment.failed' ? 'PAYMENT_FAILED' : 'EXPIRED';
    const outcome = await endPending(orders, catalog, order, reason, event.correlationId, inbox);
    // A stale expiry is superseded by the stock commit. A payment failure merits operator review.
    if (outcome === 'committed') {
      if (event.type === 'payment.expired') await orders.remember(inbox);
      else await orders.flag(order.id, inbox);
    }
    return 'ack';
  } catch (failure) {
    if (failure instanceof CatalogUnavailable) return 'retry';
    throw failure;
  }
}

// One run of the per-minute Cron (ADR-0006, ADR-0009). Each step is limited so one run stays short.
export async function runJobs(orders: Orders, catalog: Catalog, queue: EventQueue | undefined) {
  const result = { relayed: 0, expired: 0, flagged: 0, completed: 0, cleaned: 0 };
  // Rows younger than 30 seconds are left to the publish that follows each request.
  if (queue) result.relayed = await relayOutbox(orders, queue, { olderThanSeconds: 30, limit: 50 });
  for (const order of await orders.expirable(25)) {
    try {
      const outcome = await endPending(orders, catalog, order, 'EXPIRED', crypto.randomUUID());
      if (outcome === 'done') result.expired++;
      // Committed but still unpaid after commitDeadline: the payment event was lost or is stuck in the DLQ.
      // Guard on PENDING_PAYMENT so a concurrent payment.succeeded that already transitioned the order to PAID is not falsely flagged.
      if (outcome === 'committed' && await orders.flag(order.id, undefined, 'PENDING_PAYMENT')) result.flagged++;
    } catch (failure) {
      if (failure instanceof CatalogUnavailable) break;
      throw failure;
    }
  }
  result.completed = await orders.autoComplete();
  result.cleaned = await orders.cleanOutbox();
  return result;
}
