import { withTransaction, type Queryable } from '../lib/db.js';
import {
  validateEnvelope,
  validateOrderCreated,
  validateOrderCancelled,
  type EventEnvelope,
  type OrderCreatedData,
  type OrderCancelledData,
} from '../lib/event-validator.js';
import { isAlreadyProcessed, markProcessed } from '../lib/idempotency.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';

const CONSUMER_NAME = 'payment-service';

export async function handleOrderCreated(
  db: any,
  event: EventEnvelope<OrderCreatedData> | Record<string, unknown>
): Promise<void> {
  const envelope = validateEnvelope(event);
  if (!envelope.ok) {
    throw new Error(`Invalid event envelope: ${envelope.error}`);
  }
  validateOrderCreated(envelope.value.data);
  const data = envelope.value.data;

  if (envelope.value.aggregateId !== envelope.value.data.orderId) {
    throw new Error(
      `aggregateId mismatch: expected ${envelope.value.data.orderId}, got ${envelope.value.aggregateId}`
    );
  }

  await withTransaction(db, async (tx: Queryable) => {
    // 1. Cek idempotensi inbox
    if (await isAlreadyProcessed(tx, CONSUMER_NAME, envelope.value.eventId)) {
      return;
    }

    // 2. Cek tombstone pembatalan yang tiba lebih dahulu (ADR-0006)
    const tombstone = await tx.query(
      'SELECT 1 FROM cancelled_orders WHERE order_id = $1',
      [data.orderId]
    );
    if (tombstone.rows.length > 0) {
      await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
      return;
    }

    // 3. Simpan data transaksi pembayaran
    const expired = Date.parse(data.expiresAt) <= Date.now();
    const insertRes = await tx.query(
      `INSERT INTO payment (
        id, order_id, buyer_id, shop_id, amount, currency, status, expires_at
      ) VALUES (
        gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7
      ) ON CONFLICT (order_id) DO NOTHING RETURNING id, order_id, amount, currency`,
      [
        data.orderId,
        data.buyerId,
        data.shopId,
        data.totalAmount,
        data.currency,
        expired ? 'EXPIRED' : 'PENDING',
        data.expiresAt,
      ]
    );

    // 4. Jika payment baru dibuat, daftarkan tugas asinkron pembuatan transaksi penyedia pembayaran
    if (insertRes.rows.length === 1) {
      const payment = insertRes.rows[0] as {
        id: string;
        order_id: string;
        amount: number | string;
        currency: string;
      };
      if (expired) {
        await writeOutboxEvent(tx, buildPaymentEvent({ ...payment, correlation_id: envelope.value.correlationId }, 'payment.expired'));
      } else {
        await tx.query(
          `INSERT INTO provider_jobs (
            id, payment_id, job_type, payload, status
          ) VALUES (
            gen_random_uuid(), $1, 'CREATE_SNAP', $2, 'PENDING'
          )`,
          [payment.id, JSON.stringify({ ...data, correlationId: envelope.value.correlationId })]
        );
      }
    }

    // 5. Tandai event selesai diproses di inbox
    await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
  });
}

export async function handleOrderCancelled(
  db: any,
  event: EventEnvelope<OrderCancelledData> | Record<string, unknown>
): Promise<void> {
  const envelope = validateEnvelope(event);
  if (!envelope.ok) {
    throw new Error(`Invalid event envelope: ${envelope.error}`);
  }
  validateOrderCancelled(envelope.value.data);
  const data = envelope.value.data;

  if (envelope.value.aggregateId !== envelope.value.data.orderId) {
    throw new Error(
      `aggregateId mismatch: expected ${envelope.value.data.orderId}, got ${envelope.value.aggregateId}`
    );
  }

  await withTransaction(db, async (tx: Queryable) => {
    // 1. Cek idempotensi inbox
    if (await isAlreadyProcessed(tx, CONSUMER_NAME, envelope.value.eventId)) {
      return;
    }

    await tx.query('INSERT INTO cancelled_orders (order_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING', [data.orderId, data.reason]);

    // 2. Cek status pembayaran yang ada saat ini
    const existing = (
      await tx.query('SELECT id, status, provider_ref FROM payment WHERE order_id = $1 FOR UPDATE', [data.orderId])
    ).rows[0] as { id: string; status: string; provider_ref: string | null } | undefined;

    if (!existing) {
      // 2a. Pembayaran belum ada -> Simpan tombstone agar order.created berikutnya di-skip
      await tx.query(
        'INSERT INTO cancelled_orders (order_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [data.orderId, data.reason]
      );
      await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
      return;
    }

    if (existing.status === 'PENDING' || existing.status === 'READY') {
      // 2b. Pembayaran belum selesai -> Batalkan transaksi
      const nextStatus = data.reason === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED';
      await tx.query(
        'UPDATE payment SET status = $2, updated_at = NOW() WHERE order_id = $1',
        [data.orderId, nextStatus]
      );
      // Batalkan provider jobs yang masih pending atau running untuk payment ini
      await tx.query(
        "UPDATE provider_jobs SET status = 'FAILED', last_error = $2, updated_at = NOW() WHERE payment_id = $1 AND job_type = 'CREATE_SNAP' AND status IN ('PENDING', 'RUNNING')",
        [existing.id, data.reason === 'EXPIRED' ? 'ORDER_EXPIRED' : 'CANCELLED_BY_ORDER']
      );
      if (existing.provider_ref) {
        await tx.query(
          `INSERT INTO provider_jobs (id, payment_id, job_type, payload, status)
           VALUES (gen_random_uuid(), $1, 'EXPIRE_INVOICE', $2, 'PENDING')`,
          [existing.id, JSON.stringify({ invoiceId: existing.provider_ref })]
        );
      }
      if (nextStatus === 'EXPIRED') {
        const payment = (
          await tx.query('SELECT id, order_id, amount, currency FROM payment WHERE id = $1', [existing.id])
        ).rows[0] as { id: string; order_id: string; amount: number | string; currency: string };
        await writeOutboxEvent(tx, buildPaymentEvent({ ...payment, correlation_id: envelope.value.correlationId }, 'payment.expired'));
      }
      await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
      return;
    }

    if (existing.status === 'SUCCEEDED') {
      // 2c. Pembayaran sudah berhasil -> Tandai rekonsiliasi (ADR-0006: jangan balik transaksi secara sepihak)
      await tx.query(
        'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE order_id = $1',
        [data.orderId]
      );
      await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
      return;
    }

    // 2d. Status terminal lain (FAILED, EXPIRED, CANCELLED) -> Idempoten tanpa perubahan
    await markProcessed(tx, CONSUMER_NAME, envelope.value.eventId, envelope.value.type);
  });
}
