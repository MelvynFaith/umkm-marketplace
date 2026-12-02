import type { Database, Query } from './database.js';
import type { OrderItemInput, Reservation } from './catalog.js';

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
export const orderStatuses: OrderStatus[] = ['PENDING_PAYMENT', 'PAID', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED'];
export interface OrderRecord {
  id: string; status: OrderStatus; buyerId: string; shopId: string; sellerId: string; reservationId: string;
  items: { productId: string; name: string; unitPrice: number; quantity: number; subtotal: number }[];
  totalAmount: number; currency: 'IDR'; expiresAt: string; createdAt: string; updatedAt: string;
  paidAt: string | null; shippedAt: string | null; completedAt: string | null; cancelledAt: string | null;
  cancellationReason: 'BUYER_CANCELLED' | 'PAYMENT_FAILED' | null; requiresReconciliation: boolean;
}
export type Claim =
  | { kind: 'start'; orderId: string }
  | { kind: 'replay'; orderId: string }
  | { kind: 'conflict' }
  | { kind: 'busy' };
export interface Page { orders: OrderRecord[]; nextCursor: string | null }
// Why an unpaid order ended. EXPIRED is a status of its own; the other two end in CANCELLED.
export type EndReason = 'BUYER_CANCELLED' | 'PAYMENT_FAILED' | 'EXPIRED';
// A consumed event. Recording it in the same transaction as its effect makes a redelivery a no-op (NFR-REL-05).
export interface InboxEntry { consumer: string; eventId: string }
export interface OutboxRow { eventId: string; payload: unknown }

// A claim is held this long; a worker that dies mid-checkout frees the key for a retry after it.
const leaseSeconds = 30;
const iso = (column: string) => `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const orderColumns = `id, status, buyer_id AS "buyerId", shop_id AS "shopId", seller_id AS "sellerId", reservation_id AS "reservationId",
  total_amount AS "totalAmount", currency, ${iso('expires_at')} AS "expiresAt", ${iso('created_at')} AS "createdAt",
  ${iso('updated_at')} AS "updatedAt", ${iso('paid_at')} AS "paidAt", ${iso('shipped_at')} AS "shippedAt",
  ${iso('completed_at')} AS "completedAt", ${iso('cancelled_at')} AS "cancelledAt",
  cancellation_reason AS "cancellationReason", requires_reconciliation AS "requiresReconciliation"`;

export async function requestHash(items: OrderItemInput[]): Promise<string> {
  // Item order does not change the request: Catalog reserves the same set either way.
  const normalized = JSON.stringify([...items].sort((a, b) => a.productId < b.productId ? -1 : 1).map(i => [i.productId, i.quantity]));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// Moves one order from `from` to `to` in a single statement. The status in the WHERE clause serializes
// concurrent actions: only one of two racing transitions finds the row in its old status.
async function move(tx: Query, id: string, from: OrderStatus, to: OrderStatus, extraSet = '', values: unknown[] = []) {
  const rows = (await tx.query(`UPDATE order_orders SET status = $3, updated_at = now(), version = version + 1${extraSet}
    WHERE id = $1 AND status = $2 RETURNING version, reservation_id AS "reservationId"`, [id, from, to, ...values])).rows;
  return rows[0] as { version: number; reservationId: string } | undefined;
}

// False when this event was already processed; the caller then skips its effect.
async function claimInbox(tx: Query, inbox: InboxEntry | undefined): Promise<boolean> {
  if (!inbox) return true;
  const rows = (await tx.query(`INSERT INTO order_inbox(consumer_name, event_id) VALUES($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`,
    [inbox.consumer, inbox.eventId])).rows;
  return rows.length === 1;
}

export function createOrders(db: Database) {
  async function withItems(tx: Query, rows: Omit<OrderRecord, 'items'>[]): Promise<OrderRecord[]> {
    if (!rows.length) return [];
    const items = (await tx.query(`SELECT order_id AS "orderId", product_id AS "productId", name, unit_price AS "unitPrice", quantity, subtotal
      FROM order_items WHERE order_id = ANY($1::uuid[]) ORDER BY product_id`, [rows.map(row => row.id)])).rows;
    return rows.map(row => ({ ...row, items: items.filter(item => item.orderId === row.id).map(({ orderId: _, ...item }) => item) }));
  }
  return {
    async claim(buyerId: string, key: string, hash: string): Promise<Claim> {
      const inserted = await db.query(`INSERT INTO order_idempotency_keys(buyer_id, idempotency_key, request_hash, order_id, locked_until)
        VALUES($1, $2, $3, $4, now() + make_interval(secs => $5)) ON CONFLICT DO NOTHING RETURNING order_id AS "orderId"`,
      [buyerId, key, hash, crypto.randomUUID(), leaseSeconds]);
      if (inserted.rows[0]) return { kind: 'start', orderId: inserted.rows[0].orderId };
      const existing = (await db.query(`SELECT request_hash AS hash, order_id AS "orderId", state
        FROM order_idempotency_keys WHERE buyer_id = $1 AND idempotency_key = $2`, [buyerId, key])).rows[0];
      if (!existing) return { kind: 'busy' };
      if (existing.hash !== hash) return { kind: 'conflict' };
      if (existing.state === 'COMPLETED') return { kind: 'replay', orderId: existing.orderId };
      // Take over an abandoned claim; the same orderId makes Catalog replay the same reservation.
      const taken = await db.query(`UPDATE order_idempotency_keys SET locked_until = now() + make_interval(secs => $3)
        WHERE buyer_id = $1 AND idempotency_key = $2 AND state = 'IN_PROGRESS' AND locked_until < now() RETURNING order_id AS "orderId"`,
      [buyerId, key, leaseSeconds]);
      return taken.rows[0] ? { kind: 'start', orderId: taken.rows[0].orderId } : { kind: 'busy' };
    },
    // Lets the next retry with this key start at once instead of waiting for the lease.
    async unlock(buyerId: string, key: string) {
      await db.query(`UPDATE order_idempotency_keys SET locked_until = now()
        WHERE buyer_id = $1 AND idempotency_key = $2 AND state = 'IN_PROGRESS'`, [buyerId, key]);
    },
    // Used when no reservation is held for this attempt, so a retry may start over with a new orderId.
    async forget(buyerId: string, key: string) {
      await db.query(`DELETE FROM order_idempotency_keys WHERE buyer_id = $1 AND idempotency_key = $2 AND state = 'IN_PROGRESS'`, [buyerId, key]);
    },
    async create(buyerId: string, key: string, reservation: Reservation, correlationId: string): Promise<OrderRecord> {
      return db.transaction(async tx => {
        await tx.query(`INSERT INTO order_orders(id, buyer_id, shop_id, seller_id, reservation_id, total_amount, expires_at, commit_deadline)
          VALUES($1, $2, $3, $4, $5, $6, $7, $8)`, [reservation.orderId, buyerId, reservation.shopId, reservation.shopOwnerId,
          reservation.reservationId, reservation.totalAmount, reservation.expiresAt, reservation.commitDeadline]);
        for (const item of reservation.items) {
          await tx.query(`INSERT INTO order_items(order_id, product_id, name, unit_price, quantity, subtotal) VALUES($1, $2, $3, $4, $5, $6)`,
            [reservation.orderId, item.productId, item.name, item.unitPrice, item.quantity, item.subtotal]);
        }
        const row = (await tx.query(`SELECT ${orderColumns} FROM order_orders WHERE id = $1`, [reservation.orderId])).rows[0];
        const [order] = await withItems(tx, [row]);
        const eventId = crypto.randomUUID();
        const event = {
          eventId, type: 'order.created', version: 1, occurredAt: order.createdAt, correlationId, producer: 'order-service',
          aggregateId: order.id, aggregateVersion: 1, data: {
            orderId: order.id, buyerId, shopId: order.shopId, reservationId: reservation.reservationId,
            items: order.items, totalAmount: order.totalAmount, currency: order.currency, expiresAt: order.expiresAt,
          },
        };
        await tx.query(`INSERT INTO order_outbox(event_id, event_type, aggregate_id, payload) VALUES($1, 'order.created', $2, $3)`,
          [eventId, order.id, JSON.stringify(event)]);
        const completed = await tx.query(`UPDATE order_idempotency_keys SET state = 'COMPLETED'
          WHERE buyer_id = $1 AND idempotency_key = $2 AND order_id = $3 AND state = 'IN_PROGRESS' RETURNING order_id`, [buyerId, key, order.id]);
        if (!completed.rows[0]) throw new Error('IDEMPOTENCY_CLAIM_LOST');
        return order;
      });
    },
    // Ends an unpaid order after Catalog released its stock, and records order.cancelled in the outbox.
    async end(id: string, reason: EndReason, correlationId: string, inbox?: InboxEntry): Promise<boolean> {
      return db.transaction(async tx => {
        if (!await claimInbox(tx, inbox)) return false;
        const moved = reason === 'EXPIRED'
          ? await move(tx, id, 'PENDING_PAYMENT', 'EXPIRED')
          : await move(tx, id, 'PENDING_PAYMENT', 'CANCELLED', ', cancelled_at = now(), cancellation_reason = $4', [reason]);
        if (!moved) return false;
        const eventId = crypto.randomUUID();
        const event = {
          eventId, type: 'order.cancelled', version: 1, occurredAt: new Date().toISOString(), correlationId, producer: 'order-service',
          aggregateId: id, aggregateVersion: moved.version, data: { orderId: id, reservationId: moved.reservationId, reason },
        };
        await tx.query(`INSERT INTO order_outbox(event_id, event_type, aggregate_id, payload) VALUES($1, 'order.cancelled', $2, $3)`,
          [eventId, id, JSON.stringify(event)]);
        return true;
      });
    },
    async pay(id: string, paidAt: string, inbox: InboxEntry): Promise<void> {
      await db.transaction(async tx => {
        if (!await claimInbox(tx, inbox)) return;
        if (await move(tx, id, 'PENDING_PAYMENT', 'PAID', ', paid_at = $4, requires_reconciliation = false', [paidAt])) return;
        // A concurrent success can already have advanced the order. Only an ended order needs follow-up.
        await tx.query(`UPDATE order_orders SET requires_reconciliation = true, updated_at = now()
          WHERE id = $1 AND status IN ('CANCELLED', 'EXPIRED')`, [id]);
      });
    },
    // ADR-0006: a payment or stock state that Order cannot settle by itself; an operator follows up.
    async flag(id: string, inbox?: InboxEntry, onlyIfStatus?: OrderStatus): Promise<boolean> {
      return db.transaction(async tx => {
        if (!await claimInbox(tx, inbox)) return false;
        const rows = (await tx.query(
          `UPDATE order_orders SET requires_reconciliation = true, updated_at = now()
           WHERE id = $1 AND ($2::text IS NULL OR status = $2) RETURNING id`,
          [id, onlyIfStatus ?? null]
        )).rows;
        return rows.length === 1;
      });
    },
    remember: async (inbox: InboxEntry) => { await claimInbox(db, inbox); },
    processed: async (inbox: InboxEntry) => (await db.query(`SELECT 1 FROM order_inbox WHERE consumer_name = $1 AND event_id = $2`,
      [inbox.consumer, inbox.eventId])).rows.length === 1,
    async expirable(limit: number): Promise<OrderRecord[]> {
      const rows = (await db.query(`SELECT ${orderColumns} FROM order_orders WHERE status = 'PENDING_PAYMENT' AND commit_deadline < now()
        AND NOT requires_reconciliation ORDER BY commit_deadline LIMIT $1`, [limit])).rows;
      return withItems(db, rows);
    },
    // ADR-0009: a shipped order the buyer never confirmed completes 3 days after shipping.
    autoComplete: async () => (await db.query(`UPDATE order_orders SET status = 'COMPLETED', completed_at = now(), updated_at = now(), version = version + 1
      WHERE status = 'SHIPPED' AND shipped_at < now() - interval '3 days' RETURNING id`)).rows.length,
    unsent: async (options: { olderThanSeconds: number; limit: number; aggregateId?: string }): Promise<OutboxRow[]> => (await db.query(
      `SELECT event_id AS "eventId", payload FROM order_outbox WHERE sent_at IS NULL AND created_at <= now() - make_interval(secs => $1)
        AND ($2::uuid IS NULL OR aggregate_id = $2::uuid) ORDER BY created_at LIMIT $3`,
      [options.olderThanSeconds, options.aggregateId ?? null, options.limit])).rows,
    markSent: async (eventId: string) => { await db.query(`UPDATE order_outbox SET sent_at = now() WHERE event_id = $1 AND sent_at IS NULL`, [eventId]); },
    // ADR-0006: sent rows are kept 7 days for tracing, then removed.
    cleanOutbox: async () => (await db.query(`DELETE FROM order_outbox WHERE sent_at < now() - interval '7 days' RETURNING event_id`)).rows.length,
    ship: async (id: string) => !!await move(db, id, 'PAID', 'SHIPPED', ', shipped_at = now()'),
    complete: async (id: string) => !!await move(db, id, 'SHIPPED', 'COMPLETED', ', completed_at = now()'),
    async get(id: string): Promise<OrderRecord | undefined> {
      const row = (await db.query(`SELECT ${orderColumns} FROM order_orders WHERE id = $1`, [id])).rows[0];
      return row ? (await withItems(db, [row]))[0] : undefined;
    },
    // Ownership is part of the WHERE clause, so filtering happens before pagination (FR-ORD-05).
    async list(owner: { column: 'buyer_id' | 'seller_id'; id: string }, filter: { status?: OrderStatus; limit: number; after?: [string, string] }): Promise<Page> {
      const rows = (await db.query(`SELECT ${orderColumns}, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
        FROM order_orders WHERE ${owner.column} = $1 AND ($2::text IS NULL OR status = $2)
          AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
        ORDER BY created_at DESC, id DESC LIMIT $5`,
      [owner.id, filter.status ?? null, filter.after?.[0] ?? null, filter.after?.[1] ?? null, filter.limit + 1])).rows;
      const page = rows.slice(0, filter.limit);
      const last = page.at(-1);
      const nextCursor = rows.length > filter.limit && last ? JSON.stringify([last.cursorAt, last.id]) : null;
      return { orders: await withItems(db, page.map(({ cursorAt: _, ...row }) => row)), nextCursor };
    },
  };
}
