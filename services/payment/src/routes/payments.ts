import type { Hono } from 'hono';
import { verifyToken } from '../../../../packages/security/src/index.js';
import { getPool, type Env, type Queryable } from '../lib/db.js';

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
  payment_url: string | null;
  expires_at: Date | string;
  buyer_id: string;
  provider_ref: string | null;
  requires_reconciliation: boolean;
  created_at: Date | string;
}

type ErrorStatus = 400 | 401 | 403 | 404 | 503;
type DatabaseFactory = (env: Env) => PaymentDatabase | null;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requestCorrelationId(value: string | undefined): string {
  return value && uuidPattern.test(value) ? value : crypto.randomUUID();
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function registerPaymentsRoute(
  app: Hono<{ Bindings: Env }>,
  databaseFactory: DatabaseFactory = env => {
    const pool = getPool(env);
    return pool ? { database: pool, close: () => pool.close() } : null;
  }
): void {
  app.get('/payments', async c => {
    const correlationId = requestCorrelationId(c.req.header('X-Correlation-ID'));
    c.header('X-Correlation-ID', correlationId);

    const fail = (status: ErrorStatus, code: string, message: string) =>
      c.json({ error: { code, message, correlationId } }, status);

    const authorization = c.req.header('Authorization');
    if (authorization === undefined) {
      return fail(401, 'UNAUTHENTICATED', 'Bearer token diperlukan');
    }

    const token = /^Bearer\s+([^\s]+)$/i.exec(authorization)?.[1];
    if (!token) {
      return fail(401, 'INVALID_TOKEN', 'Token tidak valid atau kedaluwarsa');
    }

    let identity;
    try {
      identity = await verifyToken(token, c.env);
    } catch {
      return fail(401, 'INVALID_TOKEN', 'Token tidak valid atau kedaluwarsa');
    }

    if (identity.role !== 'buyer') {
      return fail(403, 'FORBIDDEN', 'Akses hanya untuk buyer');
    }

    const orderId = c.req.query('orderId');
    if (orderId === undefined) {
      return fail(400, 'MISSING_ORDER_ID', 'Parameter orderId diperlukan');
    }
    if (!uuidPattern.test(orderId)) {
      return fail(400, 'INVALID_ORDER_ID', 'orderId harus berupa UUID');
    }

    const connection = databaseFactory(c.env);
    if (!connection) {
      return fail(503, 'SERVICE_UNAVAILABLE', 'Database tidak terkonfigurasi');
    }

    try {
      const result = await connection.database.query(
        `SELECT id, status, amount, currency, payment_url, expires_at, buyer_id,
                provider_ref, requires_reconciliation, created_at, order_id
         FROM payment
         WHERE order_id = $1`,
        [orderId]
      );
      const payment = result.rows[0] as PaymentRow | undefined;

      if (!payment || payment.buyer_id !== identity.sub) {
        return fail(404, 'NOT_FOUND', 'Pembayaran tidak ditemukan');
      }

      const body: Record<string, unknown> = {
        orderId: payment.order_id,
        paymentId: payment.id,
        status: payment.status,
        amount: Number(payment.amount),
        currency: payment.currency,
        correlationId,
      };

      if (payment.status === 'PENDING' || payment.status === 'READY') {
        body.expiresAt = toIsoString(payment.expires_at);
      }
      if (payment.status === 'READY' && Date.parse(toIsoString(payment.expires_at)) > Date.now()) {
        body.paymentUrl = payment.payment_url;
      }
      if (payment.requires_reconciliation) {
        body.requiresReconciliation = true;
      }

      return c.json(body, 200);
    } finally {
      await connection.close?.();
    }
  });
}
