import type { Hono } from 'hono';
import { getPool, withTransaction, type Env, type Queryable } from '../lib/db.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';
import { verifySignature } from '../lib/midtrans-signature.js';
import { confirmStatus, type ConfirmStatusResult } from '../lib/midtrans-status.js';
import { RealXenditClient, type XenditClient, verifyCallbackToken } from '../lib/xendit-client.js';

interface PaymentDatabase {
  database: Queryable;
  close?: () => Promise<void>;
}

interface PaymentRow {
  provider_ref?: string | null;
  expires_at?: Date | string;
  id: string;
  order_id: string;
  status: 'PENDING' | 'READY' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  amount: number | string;
  currency: string;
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
}

type ErrorStatus = 400 | 401 | 503;
type DatabaseFactory = (env: Env) => PaymentDatabase | null;

export interface WebhooksRouteOptions {
  xenditClient?: XenditClient;
  statusConfirmer?: (
    orderId: string,
    serverKey: string,
    isProduction: boolean
  ) => Promise<ConfirmStatusResult>;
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

async function fingerprint(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest).slice(0, 4)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
class InvoiceMismatchError extends Error {}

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
  if (payment.status === 'CANCELLED' && settledStatuses.has(providerStatus)) {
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
      // Lengths and shape only, never the values: enough to tell a missing header, a padded token and a different token apart.
      console.warn(JSON.stringify({
        service: 'payment-service',
        requestId: correlationId,
        outcome: 'callback-token-rejected',
        headerPresent: typeof headerToken === 'string',
        headerLength: headerToken?.length ?? 0,
        expectedLength: expectedToken.length,
        equalAfterTrim: typeof headerToken === 'string' && headerToken.trim() === expectedToken.trim(),
        equalIgnoringCase: typeof headerToken === 'string' && headerToken.toLowerCase() === expectedToken.toLowerCase(),
        // First 8 hex characters of SHA-256: enough to compare with a value computed from the dashboard, useless to recover the token.
        headerFingerprint: typeof headerToken === 'string' ? await fingerprint(headerToken) : null,
        expectedFingerprint: await fingerprint(expectedToken),
      }));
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
    const rawStatus = typeof payload.status === 'string' ? payload.status.toUpperCase() : undefined;
    const invoiceId = typeof payload.id === 'string' ? payload.id : undefined;

    if (!externalId || !uuidPattern.test(externalId) || !rawStatus || !invoiceId || invoiceId.length > 200) {
      return fail(400, 'INVALID_PAYLOAD', 'Field id, external_id, dan status wajib diisi');
    }

    // Treat the callback as a notification; the provider API is authoritative.
    if (!c.env.XENDIT_SECRET_KEY && !options.xenditClient)
      return fail(503, 'XENDIT_NOT_CONFIGURED', 'Xendit API key tidak terkonfigurasi');
    const provider = options.xenditClient ?? new RealXenditClient(c.env.XENDIT_SECRET_KEY!);
    const confirmed = await provider.getInvoiceStatus(invoiceId);
    if (!confirmed.ok) return fail(503, 'STATUS_CHECK_FAILED', 'Status invoice belum dapat dikonfirmasi');
    const invoice = confirmed.snapshot;
    if (invoice.id !== invoiceId || invoice.externalId !== externalId || invoice.currency !== 'IDR')
      return fail(400, 'STATUS_MISMATCH', 'Identitas invoice tidak sesuai');
    const status = invoice.status;
    if (['PAID', 'SETTLED'].includes(status) && !Number.isSafeInteger(invoice.paidAmount))
      return fail(503, 'STATUS_CHECK_FAILED', 'Jumlah pembayaran belum dapat dikonfirmasi');
    if (!['PENDING', 'PAID', 'SETTLED', 'EXPIRED'].includes(status))
      return fail(400, 'INVALID_PROVIDER_STATUS', 'Status invoice tidak didukung');
    const eventId = `xendit:${invoiceId}:${status}`;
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
          const inserted = await tx.query(
            `INSERT INTO webhook_events (event_id, transaction_id, transaction_status)
             VALUES ($1, $2, $3)
             ON CONFLICT (event_id) DO NOTHING
             RETURNING event_id`,
            [eventId, invoiceId, status]
          );

          if (inserted.rows.length === 0) {
            return {
              duplicate: true,
              paymentStatus: 'UNCHANGED',
              requiresReconciliation: false,
            };
          }

          const paymentRes = await tx.query(
            `SELECT id, order_id, status, amount, currency, provider_ref, expires_at
             FROM payment
             WHERE order_id = $1 FOR UPDATE`,
            [externalId]
          );
          const payment = paymentRes.rows[0] as PaymentRow | undefined;

          if (!payment) {
            throw new PaymentNotFoundError();
          }

          if (payment.provider_ref && payment.provider_ref !== invoiceId) throw new InvoiceMismatchError();
          const paid = status === 'PAID' || status === 'SETTLED';
          const amountMatches = Number.isSafeInteger(invoice.amount) && invoice.amount === Number(payment.amount) &&
            (!paid || (Number.isSafeInteger(invoice.paidAmount) && invoice.paidAmount === Number(payment.amount)));
          const expired = new Date(payment.expires_at!).getTime() <= Date.now();
          if (!amountMatches || (paid && (expired || !activeStatuses.has(payment.status)) && payment.status !== 'SUCCEEDED')) {
            await tx.query('UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1', [payment.id]);
            return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: true };
          }
          // Map Xendit status to payment transition
          if (activeStatuses.has(payment.status)) {
            if (status === 'PAID' || status === 'SETTLED') {
              await tx.query(
                "UPDATE payment SET status = 'SUCCEEDED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.succeeded'));
              return { duplicate: false, paymentStatus: 'SUCCEEDED', requiresReconciliation: false };
            }

            if (status === 'EXPIRED') {
              await tx.query(
                "UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.expired'));
              return { duplicate: false, paymentStatus: 'EXPIRED', requiresReconciliation: false };
            }

            if (status === 'FAILED') {
              await tx.query(
                "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1",
                [payment.id]
              );
              await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.failed', 'FAILED'));
              return { duplicate: false, paymentStatus: 'FAILED', requiresReconciliation: false };
            }

            return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: false };
          }

          // Late payment handling ADR-0006: if already cancelled but buyer paid
          if (payment.status === 'CANCELLED' && (status === 'PAID' || status === 'SETTLED')) {
            await tx.query(
              'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1',
              [payment.id]
            );
            return { duplicate: false, paymentStatus: 'CANCELLED', requiresReconciliation: true };
          }

          return { duplicate: false, paymentStatus: payment.status, requiresReconciliation: false };
        }
      );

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
      if (err instanceof InvoiceMismatchError) return fail(400, 'STATUS_MISMATCH', 'Invoice tidak sesuai dengan pembayaran');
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