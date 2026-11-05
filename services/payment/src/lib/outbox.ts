import type { Queryable } from './db.js';

export interface OutboxEvent {
  eventId: string;
  type: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

export function buildPaymentEvent(
  payment: {
    id: string;
    order_id: string;
    amount: number | string;
    currency?: string;
    correlation_id?: string;
  },
  type: 'payment.succeeded' | 'payment.failed' | 'payment.expired',
  reason?: 'DENIED' | 'CANCELLED' | 'FAILED'
): OutboxEvent {
  const eventId = crypto.randomUUID();
  const correlationId = payment.correlation_id ?? crypto.randomUUID();
  const amount = Number(payment.amount);
  const currency = payment.currency ?? 'IDR';
  const occurredAt = new Date().toISOString();

  const envelope: Record<string, unknown> = {
    eventId,
    type,
    version: 1,
    occurredAt,
    correlationId,
    producer: 'payment-service',
    aggregateId: payment.id,
    aggregateVersion: 1,
    data: {
      orderId: payment.order_id,
      paymentId: payment.id,
      ...(type === 'payment.failed' ? { reason: reason ?? 'FAILED' } : {}),
      ...(type === 'payment.succeeded' ? { paidAt: occurredAt } : {}),
      amount,
      currency,
    },
  };

  return {
    eventId,
    type,
    aggregateId: payment.id,
    payload: envelope,
  };
}

export async function writeOutboxEvent(
  tx: Queryable,
  event: OutboxEvent
): Promise<void> {
  await tx.query(
    `INSERT INTO outbox (
      id, event_id, event_type, aggregate_id, payload, status
    ) VALUES (
      gen_random_uuid(), $1, $2, $3, $4, 'PENDING'
    )`,
    [event.eventId, event.type, event.aggregateId, JSON.stringify(event.payload)]
  );
}
