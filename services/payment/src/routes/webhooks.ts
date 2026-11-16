import type { Hono } from 'hono';
import { getPool, withTransaction, type Env, type Queryable } from '../lib/db.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';
import { verifySignature } from '../lib/midtrans-signature.js';
import { confirmStatus, type ConfirmStatusResult } from '../lib/midtrans-status.js';
import {
  createXenditClient,
  verifyCallbackToken,
  type XenditClient,
} from '../lib/xendit-client.js';

interface PaymentDatabase {
  database: Queryable;
  close?: () => Promise<void>;
}

interface PaymentRow {
  id: string;
  order_id: string;
  status: 'PENDING' | 'READY' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  amount: number | string;
  currency: string;
  provider_ref: string | null;
}

interface MidtransNotification {
  order_id: string;
  status_code: string;
  gross_amount: string;
  signature_key: string;
  transaction_id: string;
  transaction_status: string;
}

interface TransitionResult {
  paymentStatus: string;
  requiresReconciliation: boolean;
}

interface WebhookOutcome extends TransitionResult {
  duplicate: boolean;
  amountMismatch?: boolean;
}

type ErrorStatus = 400 | 401 | 409 | 503;
type DatabaseFactory = (env: Env) => PaymentDatabase | null;

export interface WebhooksRouteOptions {
  statusConfirmer?: (
    orderId: string,
    serverKey: string,
    isProduction: boolean
  ) => Promise<ConfirmStatusResult>;
  xenditClient?: (env: Env) => XenditClient;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const activeStatuses = new Set(['PENDING', 'READY']);
const settledStatuses = new Set(['settlement', 'capture']);
const requiredFields = [
  'order_id',
  'status_code',
  'gross_amount',
  'signature_key',
  'transaction_id',
  'transaction_status',
] as const;

class PaymentNotFoundError extends Error {}

function requestCorrelationId(value: string | undefined): string {
  return value && uuidPattern.test(value) ? value : crypto.randomUUID();
}

function parseNotification(
  input: unknown
): { ok: true; value: MidtransNotification } | { ok: false; message: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, message: 'Body harus berupa objek JSON' };
  }

  const record = input as Record<string, unknown>;
  for (const field of requiredFields) {
    const value = record[field];
    if (typeof value !== 'string' || value.length === 0) {
      return { ok: false, message: `Field ${field} wajib diisi` };
    }
  }

  return {
    ok: true,
    value: {
      order_id: record.order_id as string,
      status_code: record.status_code as string,
      gross_amount: record.gross_amount as string,
      signature_key: record.signature_key as string,
      transaction_id: record.transaction_id as string,
      transaction_status: record.transaction_status as string,
    },
  };
}

async function applyTransition(
  tx: Queryable,
  payment: PaymentRow,
  providerStatus: string
): Promise<TransitionResult> {
  if (activeStatuses.has(payment.status)) {
    switch (providerStatus) {
      case 'settlement':
      case 'capture':
        await tx.query(
          "UPDATE payment SET status = 'SUCCEEDED', updated_at = NOW() WHERE id = $1",
          [payment.id]
        );
        await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.succeeded'));
        return { paymentStatus: 'SUCCEEDED', requiresReconciliation: false };

      case 'deny':
        await tx.query(
          "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1",
          [payment.id]
        );
        await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.failed', 'DENIED'));
        return { paymentStatus: 'FAILED', requiresReconciliation: false };

      case 'cancel':
        await tx.query(
          "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1",
          [payment.id]
        );
        await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.failed', 'CANCELLED'));
        return { paymentStatus: 'FAILED', requiresReconciliation: false };

      case 'expire':
        await tx.query(
          "UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1",
          [payment.id]
        );
        await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.expired'));
        return { paymentStatus: 'EXPIRED', requiresReconciliation: false };

      default:
        // pending / authorize / unknown: nothing to apply yet.
        return { paymentStatus: payment.status, requiresReconciliation: false };
    }
  }

  // Funds captured after the order was cancelled: keep the cancellation and
  // flag the payment for manual reconciliation instead of silently reverting.
  if (
    ['CANCELLED', 'EXPIRED', 'FAILED'].includes(payment.status) &&
    settledStatuses.has(providerStatus)
  ) {
    await tx.query(
      'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1',
      [payment.id]
    );
    return { paymentStatus: 'CANCELLED', requiresReconciliation: true };
  }

  // Terminal status already reached (SUCCEEDED / FAILED / EXPIRED / CANCELLED).
  return { paymentStatus: payment.status, requiresReconciliation: false };
}

export function registerWebhooksRoute(
  app: Hono<{ Bindings: Env }>,
  databaseFactory: DatabaseFactory = env => {
    const pool = getPool(env);
    return pool ? { database: pool, close: () => pool.close() } : null;
  },
  options: WebhooksRouteOptions = {}
): void {
  const statusConfirmer =
    options.statusConfirmer ??
    ((orderId, serverKey, isProduction) => confirmStatus(orderId, serverKey, { isProduction }));

  app.post('/webhooks/midtrans', async c => {
    const correlationId = requestCorrelationId(c.req.header('X-Correlation-ID'));
    c.header('X-Correlation-ID', correlationId);

    const fail = (status: ErrorStatus, code: string, message: string) =>
      c.json({ error: { code, message, correlationId } }, status);

    const serverKey = c.env?.MIDTRANS_SERVER_KEY;
    if (!serverKey) {
      return fail(503, 'MIDTRANS_NOT_CONFIGURED', 'Midtrans server key tidak terkonfigurasi');
    }

    let rawBody: string;
    try {
      rawBody = await c.req.text();
    } catch {
      return fail(400, 'INVALID_BODY', 'Body request tidak dapat dibaca');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return fail(400, 'INVALID_JSON', 'Body harus berupa JSON valid');
    }

    const parsed = parseNotification(payload);
    if (!parsed.ok) {
      return fail(400, 'INVALID_PAYLOAD', parsed.message);
    }
    const notification = parsed.value;

    const signatureValid = await verifySignature(
      {
        orderId: notification.order_id,
        statusCode: notification.status_code,
        grossAmount: notification.gross_amount,
        serverKey,
      },
      notification.signature_key
    );
    if (!signatureValid) {
      return fail(401, 'INVALID_SIGNATURE', 'Signature notifikasi tidak valid');
    }

    // Status from the Status API is the source of truth, not the notification body.
    let statusResult: ConfirmStatusResult;
    try {
      statusResult = await statusConfirmer(
        notification.order_id,
        serverKey,
        c.env.MIDTRANS_IS_PRODUCTION === 'true'
      );
    } catch {
      return fail(503, 'STATUS_CHECK_FAILED', 'Gagal mengonfirmasi status ke Midtrans');
    }
    if (!statusResult.ok) {
      return fail(503, 'STATUS_CHECK_FAILED', 'Gagal mengonfirmasi status ke Midtrans');
    }

    const providerStatus = statusResult.snapshot.transactionStatus;
    const transactionId = notification.transaction_id;
    const eventId = `${transactionId}:${providerStatus}`;
    if (eventId.length > 255) {
      return fail(400, 'INVALID_PAYLOAD', 'transaction_id terlalu panjang');
    }

    const connection = databaseFactory(c.env);
    if (!connection) {
      return fail(503, 'SERVICE_UNAVAILABLE', 'Database tidak terkonfigurasi');
    }

    try {
      // Single transaction: webhook dedupe row, payment transition and outbox
      // event commit together. Nothing is acknowledged to Midtrans before COMMIT.
      const outcome = await withTransaction(
        connection.database,
        async (tx): Promise<WebhookOutcome> => {
          const inserted = await tx.query(
            `INSERT INTO webhook_events (event_id, transaction_id, transaction_status)
             VALUES ($1, $2, $3)
             ON CONFLICT (event_id) DO NOTHING
             RETURNING event_id`,
            [eventId, transactionId, providerStatus]
          );

          if (inserted.rows.length === 0) {
            return {
              duplicate: true,
              paymentStatus: 'UNCHANGED',
              requiresReconciliation: false,
            };
          }

          const insertedPayment = await tx.query(
            `SELECT id, order_id, status, amount, currency
             FROM payment
             WHERE order_id = $1`,
            [notification.order_id]
          );
          const payment = insertedPayment.rows[0] as PaymentRow | undefined;

          // Payment not created yet: abort so Midtrans retries later.
          if (!payment) {
            throw new PaymentNotFoundError();
          }

          const transition = await applyTransition(tx, payment, providerStatus);
          return { duplicate: false, ...transition };
        }
      );

      return c.json(
        {
          status: 'OK',
          orderId: notification.order_id,
          paymentStatus: outcome.paymentStatus,
          duplicate: outcome.duplicate,
          ...(outcome.requiresReconciliation ? { requiresReconciliation: true } : {}),
        },
        200
      );
    } catch (err) {
      if (err instanceof PaymentNotFoundError) {
        return fail(
          503,
          'PAYMENT_NOT_FOUND',
          'Pembayaran belum tersedia, notifikasi akan diproses ulang'
        );
      }
      throw err;
    } finally {
      await connection.close?.();
    }
  });

  // Xendit invoice webhook endpoint
  app.post('/webhooks/xendit', async c => {
    const correlationId = requestCorrelationId(c.req.header('X-Correlation-ID'));
    c.header('X-Correlation-ID', correlationId);

    const fail = (status: ErrorStatus, code: string, message: string) =>
      c.json({ error: { code, message, correlationId } }, status);

    const expectedToken = c.env?.XENDIT_CALLBACK_TOKEN;
    if (!expectedToken) {
      return fail(503, 'XENDIT_NOT_CONFIGURED', 'Xendit callback token tidak terkonfigurasi');
    }

    const headerToken = c.req.header('x-callback-token');
    if (!verifyCallbackToken(headerToken, expectedToken)) {
      return fail(401, 'INVALID_CALLBACK_TOKEN', 'Xendit callback token tidak valid');
    }

    let rawBody: string;
    try {
      rawBody = await c.req.text();
    } catch {
      return fail(400, 'INVALID_BODY', 'Body request tidak dapat dibaca');
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody);
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        return fail(400, 'INVALID_JSON', 'Body harus berupa JSON objek');
      }
    } catch {
      return fail(400, 'INVALID_JSON', 'Body harus berupa JSON valid');
    }

    const externalId = typeof payload.external_id === 'string' ? payload.external_id : undefined;
    const callbackStatus = typeof payload.status === 'string' ? payload.status.toUpperCase() : undefined;
    const invoiceId = typeof payload.id === 'string' ? payload.id : undefined;

    if (
      !externalId ||
      !uuidPattern.test(externalId) ||
      !callbackStatus ||
      !invoiceId ||
      invoiceId.length > 200
    ) {
      return fail(400, 'INVALID_PAYLOAD', 'Field id, external_id, dan status wajib diisi');
    }

    const secretKey = c.env?.XENDIT_SECRET_KEY;
    if (!secretKey) {
      return fail(503, 'XENDIT_NOT_CONFIGURED', 'Xendit API key tidak terkonfigurasi');
    }

    let client: XenditClient;
    try {
      client = options.xenditClient?.(c.env) ?? createXenditClient(c.env);
    } catch {
      return fail(503, 'XENDIT_NOT_CONFIGURED', 'Xendit API key tidak terkonfigurasi');
    }
    let invoiceResult;
    try {
      invoiceResult = await client.getInvoiceStatus(invoiceId);
    } catch {
      console.error(JSON.stringify({
        service: 'payment-service',
        requestId: correlationId,
        action: 'confirm-xendit-invoice',
        outcome: 'retry',
      }));
      return fail(503, 'XENDIT_STATUS_CHECK_FAILED', 'Gagal mengonfirmasi status invoice ke Xendit');
    }
    if (!invoiceResult.ok) {
      console.error(JSON.stringify({
        service: 'payment-service',
        requestId: correlationId,
        action: 'confirm-xendit-invoice',
        outcome: 'retry',
      }));
      return fail(503, 'XENDIT_STATUS_CHECK_FAILED', 'Gagal mengonfirmasi status invoice ke Xendit');
    }
    const confirmed = invoiceResult.snapshot;
    if (
      confirmed.id !== invoiceId ||
      confirmed.externalId !== externalId ||
      (typeof payload.amount === 'number' && payload.amount !== confirmed.amount) ||
      (typeof payload.amount === 'string' && Number(payload.amount) !== confirmed.amount)
    ) {
      console.warn(JSON.stringify({
        service: 'payment-service',
        requestId: correlationId,
        action: 'confirm-xendit-invoice',
        outcome: 'invoice-mismatch',
      }));
      return fail(409, 'INVOICE_MISMATCH', 'Data invoice callback tidak cocok dengan invoice Xendit');
    }

    const rawStatus = confirmed.status.toUpperCase();
    const eventId = `xendit:${confirmed.id}:${rawStatus}`;
    if (eventId.length > 255) {
      return fail(400, 'INVALID_PAYLOAD', 'Event ID terlalu panjang');
    }

    const connection = databaseFactory(c.env);
    if (!connection) {
      return fail(503, 'SERVICE_UNAVAILABLE', 'Database tidak terkonfigurasi');
    }

    try {
      const outcome = await withTransaction(
        connection.database,
        async (tx): Promise<WebhookOutcome> => {
          const paymentRes = await tx.query(
            `SELECT id, order_id, status, amount, currency, provider_ref
             FROM payment
             WHERE order_id = $1`,
            [confirmed.externalId]
          );
          const payment = paymentRes.rows[0] as PaymentRow | undefined;

          if (!payment) {
            throw new PaymentNotFoundError();
          }

          if (
            Number(payment.amount) !== confirmed.amount ||
            (payment.provider_ref !== null && payment.provider_ref !== confirmed.id)
          ) {
            const requiresReconciliation = rawStatus === 'PAID' || rawStatus === 'SETTLED';
            if (requiresReconciliation) {
              await tx.query(
                'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1',
                [payment.id]
              );
            }
            return {
              duplicate: false,
              paymentStatus: payment.status,
              requiresReconciliation,
              amountMismatch: true,
            };
          }

          const inserted = await tx.query(
            `INSERT INTO webhook_events (event_id, transaction_id, transaction_status)
             VALUES ($1, $2, $3)
             ON CONFLICT (event_id) DO NOTHING
             RETURNING event_id`,
            [eventId, confirmed.id, rawStatus]
          );
          if (inserted.rows.length === 0) {
            return {
              duplicate: true,
              paymentStatus: 'UNCHANGED',
              requiresReconciliation: false,
            };
          }

          // Map Xendit status to payment transition
          if (activeStatuses.has(payment.status)) {
            if (rawStatus === 'PAID' || rawStatus === 'SETTLED') {
              await tx.query(
                "UPDATE payment SET status = 'SUCCEEDED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.succeeded'));
              return { duplicate: false, paymentStatus: 'SUCCEEDED', requiresReconciliation: false };
            }

            if (rawStatus === 'EXPIRED') {
              await tx.query(
                "UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.expired'));
              return { duplicate: false, paymentStatus: 'EXPIRED', requiresReconciliation: false };
            }

            if (rawStatus === 'FAILED') {
              await tx.query(
                "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.failed', 'FAILED'));
              return { duplicate: false, paymentStatus: 'FAILED', requiresReconciliation: false };
            }

            return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: false };
          }

          // A paid invoice after any terminal failure/cancellation needs manual reconciliation.
          if (
            ['CANCELLED', 'EXPIRED', 'FAILED'].includes(payment.status) &&
            (rawStatus === 'PAID' || rawStatus === 'SETTLED')
          ) {
            await tx.query(
              'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1',
              [payment.id]
            );
            return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: true };
          }

          return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: false };
        }
      );

      if (outcome.amountMismatch) {
        console.warn(JSON.stringify({
          service: 'payment-service',
          requestId: correlationId,
          action: 'confirm-xendit-invoice',
          outcome: 'payment-record-mismatch',
        }));
        return fail(409, 'INVOICE_MISMATCH', 'Jumlah atau referensi invoice tidak cocok dengan pembayaran');
      }

      return c.json(
        {
          status: 'OK',
          orderId: externalId,
          paymentStatus: outcome.paymentStatus,
          duplicate: outcome.duplicate,
          ...(outcome.requiresReconciliation ? { requiresReconciliation: true } : {}),
        },
        200
      );
    } catch (err) {
      if (err instanceof PaymentNotFoundError) {
        return fail(
          503,
          'PAYMENT_NOT_FOUND',
          'Pembayaran belum tersedia, notifikasi akan diproses ulang'
        );
      }
      throw err;
    } finally {
      await connection.close?.();
    }
  });
}