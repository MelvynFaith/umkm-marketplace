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
    const insertRes = await tx.query(
      `INSERT INTO payment (
        id, order_id, buyer_id, shop_id, amount, currency, status, expires_at
      ) VALUES (
        gen_random_uuid(), $1, $2, $3, $4, $5, 'PENDING', $6
      ) ON CONFLICT (order_id) DO NOTHING RETURNING id`,
      [
        data.orderId,
        data.buyerId,
        data.shopId,
        data.totalAmount,
        data.currency,
        data.expiresAt,
      ]
    );

    // 4. Jika payment baru dibuat, daftarkan tugas asinkron pembuatan transaksi penyedia pembayaran
    if (insertRes.rows.length === 1) {
      const paymentId = (insertRes.rows[0] as { id: string }).id;
      await tx.query(
        `INSERT INTO provider_jobs (
          id, payment_id, job_type, payload, status
        ) VALUES (
          gen_random_uuid(), $1, 'CREATE_SNAP', $2, 'PENDING'
        )`,
        [paymentId, JSON.stringify(data)]
      );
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

    // Keep a durable cancellation marker even when invoice creation is concurrent.
    await tx.query('INSERT INTO cancelled_orders (order_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING', [data.orderId, data.reason]);

    // 2. Cek status pembayaran yang ada saat ini
    const existing = (
      await tx.query('SELECT id, status FROM payment WHERE order_id = $1 FOR UPDATE', [data.orderId])
    ).rows[0] as { id: string; status: string } | undefined;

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
      await tx.query(
        "UPDATE payment SET status = 'CANCELLED', updated_at = NOW() WHERE order_id = $1",
        [data.orderId]
      );
      // Batalkan provider jobs yang masih pending atau running untuk payment ini
      await tx.query(
        "UPDATE provider_jobs SET status = 'FAILED', last_error = 'CANCELLED_BY_ORDER', updated_at = NOW() WHERE payment_id = $1 AND status IN ('PENDING', 'RUNNING')",
        [existing.id]
      );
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
