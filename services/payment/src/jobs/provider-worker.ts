import { withTransaction, type Queryable } from '../lib/db.js';
import type { XenditClient } from '../lib/xendit-client.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';

export type ProviderClient = XenditClient;

export interface ProviderWorkerResult {
  processed: number;
  succeeded: number;
  retried: number;
  failedPermanently: number;
  expired: number;
}

interface ProviderJobRow {
  id: string;
  payment_id: string;
  job_type: 'CREATE_SNAP' | 'EXPIRE_INVOICE';
  payload: Record<string, unknown> | string;
  attempts: number | string;
}

interface PaymentRow {
  id: string;
  order_id: string;
  buyer_id: string;
  amount: number | string;
  currency: string;
  status: string;
  expires_at: Date | string;
  provider_ref: string | null;
}

async function expirePayment(
  db: any, provider: ProviderClient, payment: PaymentRow, correlationId?: string,
): Promise<'expired' | 'retry' | 'unchanged'> {
  if (payment.provider_ref) {
    const confirmed = await provider.getInvoiceStatus(payment.provider_ref);
    if (!confirmed.ok) return 'retry';
    const status = confirmed.snapshot.status.toUpperCase();
    if (status === 'PAID' || status === 'SETTLED') return 'unchanged';
    if (status !== 'EXPIRED') return 'retry';
  }
  return withTransaction(db, async (tx: Queryable) => {
    const update = await tx.query(
      `UPDATE payment SET status = 'EXPIRED', payment_url = NULL, updated_at = NOW()
       WHERE id = $1 AND status = $2 AND expires_at <= NOW() RETURNING id`,
      [payment.id, payment.status],
    );
    if (update.rows.length !== 1) return 'retry';
    await writeOutboxEvent(tx, buildPaymentEvent({ ...payment, correlation_id: correlationId }, 'payment.expired'));
    return 'expired';
  });
}

export async function checkPaymentExpiry(db: Queryable, provider: ProviderClient, orderId: string, correlationId: string) {
  const result = await db.query(
    `SELECT id, order_id, buyer_id, amount, currency, status, expires_at, provider_ref, expires_at <= NOW() AS due
     FROM payment WHERE order_id = $1 AND status IN ('PENDING', 'READY')`,
    [orderId],
  );
  const payment = result.rows[0] as (PaymentRow & { due: boolean }) | undefined;
  if (!payment) return 'unchanged';
  if (!payment.due) return 'retry';
  return expirePayment(db, provider, payment, correlationId);
}

function isSkipLockedUnsupported(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; message?: string };
  if (candidate.code === '0A000') return true;
  return (
    candidate.code === '42601' &&
    /skip locked|for update/i.test(candidate.message ?? '')
  );
}

async function claimPendingJobs(db: any): Promise<ProviderJobRow[]> {
  const claim = (useSkipLocked: boolean) =>
    withTransaction(db, async (tx: Queryable) => {
      await tx.query("UPDATE provider_jobs SET status = 'PENDING', attempts = attempts + 1, updated_at = NOW() WHERE status = 'RUNNING' AND updated_at < NOW() - INTERVAL '2 minutes'");
      const lockClause = useSkipLocked ? 'FOR UPDATE SKIP LOCKED' : '';
      const result = await tx.query(
        `        SELECT id, payment_id, job_type, payload, attempts
         FROM provider_jobs
        WHERE status = 'PENDING' AND next_retry_at <= NOW() AND job_type IN ('CREATE_SNAP', 'EXPIRE_INVOICE')
         ORDER BY created_at, id
         LIMIT 10 ${lockClause}`
      );
      const claimed: ProviderJobRow[] = [];

      for (const job of result.rows as ProviderJobRow[]) {
        const update = await tx.query(
          "UPDATE provider_jobs SET status = 'RUNNING', updated_at = NOW() WHERE id = $1 AND status = 'PENDING' RETURNING id",
          [job.id]
        );
        if (update.rows.length === 1) claimed.push(job);
      }

      return claimed;
    });

  try {
    return await claim(true);
  } catch (error) {
    if (!isSkipLockedUnsupported(error)) throw error;
    return claim(false);
  }
}

function correlationOf(payload: ProviderJobRow['payload']): string | undefined {
  try {
    const value = (typeof payload === 'string' ? JSON.parse(payload) : payload) as { correlationId?: unknown } | null;
    return typeof value?.correlationId === 'string' ? value.correlationId : undefined;
  } catch {
    return undefined;
  }
}

export async function runProviderWorker(
  db: any,
  providerClient: ProviderClient
): Promise<ProviderWorkerResult> {
  const stats: ProviderWorkerResult = {
    processed: 0,
    succeeded: 0,
    retried: 0,
    failedPermanently: 0,
    expired: 0,
  };
  const jobs = await claimPendingJobs(db);

  for (const job of jobs) {
    stats.processed++;
    // Events caused by this job keep the correlation ID of the order.created event that created it.
    const correlationId = correlationOf(job.payload);

    const paymentRes = await db.query(
      'SELECT id, order_id, buyer_id, amount, currency, status, expires_at, provider_ref FROM payment WHERE id = $1',
      [job.payment_id]
    );
    const payment = paymentRes.rows[0] as PaymentRow | undefined;

    if (job.job_type === 'EXPIRE_INVOICE') {
      if (!payment) {
        await db.query(
          "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_FOUND', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        stats.failedPermanently++;
        continue;
      }

      const payload =
        typeof job.payload === 'string' ? JSON.parse(job.payload) as Record<string, unknown> : job.payload;
      const invoiceId =
        typeof payload.invoiceId === 'string' ? payload.invoiceId : payment.provider_ref;
      if (!invoiceId) {
        await db.query(
          "UPDATE provider_jobs SET status = 'FAILED', last_error = 'INVOICE_ID_MISSING', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        stats.failedPermanently++;
        continue;
      }

      const result = await providerClient.expireInvoice(invoiceId);
      if (result.ok) {
        await db.query("UPDATE payment SET payment_url = NULL, updated_at = NOW() WHERE id = $1 AND status IN ('CANCELLED', 'EXPIRED')", [payment.id]);
        await db.query(
          "UPDATE provider_jobs SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        stats.succeeded++;
        continue;
      }

      if (result.permanent) {
        const status = await providerClient.getInvoiceStatus(invoiceId);
        if (status.ok && ['PAID', 'SETTLED', 'EXPIRED'].includes(status.status.toUpperCase())) {
          await withTransaction(db, async (tx: Queryable) => {
            await tx.query(
              'UPDATE payment SET requires_reconciliation = requires_reconciliation OR $2, payment_url = NULL, updated_at = NOW() WHERE id = $1',
              [payment.id, status.status.toUpperCase() !== 'EXPIRED']
            );
            await tx.query(
              "UPDATE provider_jobs SET status = 'COMPLETED', last_error = 'INVOICE_ALREADY_PAID', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
              [job.id]
            );
          });
          stats.succeeded++;
          continue;
        }
      }

      const attempts = Number(job.attempts) + 1;
      if (result.permanent || attempts >= 5) {
        await withTransaction(db, async (tx: Queryable) => {
          await tx.query(
            'UPDATE payment SET requires_reconciliation = TRUE, updated_at = NOW() WHERE id = $1',
            [payment.id]
          );
          await tx.query(
            "UPDATE provider_jobs SET status = 'FAILED', attempts = $1, last_error = $2, updated_at = NOW() WHERE id = $3 AND status = 'RUNNING'",
            [attempts, result.error, job.id]
          );
        });
        console.error(JSON.stringify({
          service: 'payment-service',
          requestId: crypto.randomUUID(),
          paymentId: payment.id,
          providerJobId: job.id,
          action: 'expire-invoice',
          outcome: 'manual-review-required',
        }));
        stats.failedPermanently++;
        continue;
      }

      await db.query(
        "UPDATE provider_jobs SET attempts = $1, status = 'PENDING', next_retry_at = NOW() + ($2 * INTERVAL '1 second'), last_error = $3, updated_at = NOW() WHERE id = $4 AND status = 'RUNNING'",
        [attempts, 5 * attempts, result.error, job.id]
      );
      stats.retried++;
      continue;
    }

    if (!payment || payment.status !== 'PENDING') {
      await db.query(
        "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_PENDING', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
        [job.id]
      );
      stats.failedPermanently++;
      continue;
    }

    // The provider request is deliberately outside SQL transactions.
    const expiresAt =
      payment.expires_at instanceof Date
        ? payment.expires_at
        : new Date(payment.expires_at);

    if (expiresAt.getTime() <= Date.now()) {
      const expired = await withTransaction(db, async (tx: Queryable) => {
        const update = await tx.query(
          "UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING' AND expires_at <= NOW() RETURNING id",
          [payment.id]
        );
        await tx.query(
          "UPDATE provider_jobs SET status = 'COMPLETED', last_error = 'ORDER_EXPIRED_BEFORE_INVOICE', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        if (update.rows.length === 1) {
          await writeOutboxEvent(tx, buildPaymentEvent({ ...payment, correlation_id: correlationId }, 'payment.expired'));
          return true;
        }
        return false;
      });
      if (expired) stats.expired++;
      else stats.failedPermanently++;
      continue;
    }

    let providerResult: {
      ok: boolean;
      permanent?: boolean;
      error?: string;
      redirectUrl?: string;
      providerRef?: string;
    };

    const invResult = await providerClient.createInvoice({
      orderId: payment.order_id,
      retry: Number(job.attempts) > 0,
      amount: Number(payment.amount),
      expiresAt,
      buyerId: payment.buyer_id,
    });
    if (invResult.ok) {
      providerResult = {
        ok: true,
        redirectUrl: invResult.invoiceUrl,
        providerRef: invResult.providerRef,
      };
    } else {
      providerResult = invResult;
    }

    if (providerResult.ok) {
      const succeeded = await withTransaction(db, async (tx: Queryable) => {
        const updateRes = await tx.query(
          "UPDATE payment SET status = 'READY', payment_url = $1, provider_ref = $2, updated_at = NOW() WHERE id = $3 AND status = 'PENDING' RETURNING id",
          [providerResult.redirectUrl, providerResult.providerRef, payment.id]
        );

        if (updateRes.rows.length === 0) {
          const current = await tx.query(
            'SELECT status FROM payment WHERE id = $1',
            [payment.id]
          );
          if ((current.rows[0] as { status: string } | undefined)?.status && ['CANCELLED', 'EXPIRED'].includes((current.rows[0] as { status: string }).status) && providerResult.providerRef) {
            await tx.query("UPDATE payment SET provider_ref = $1, payment_url = $2, updated_at = NOW() WHERE id = $3 AND status IN ('CANCELLED', 'EXPIRED')", [providerResult.providerRef, providerResult.redirectUrl, payment.id]);
            await tx.query(
              `INSERT INTO provider_jobs (id, payment_id, job_type, payload, status)
               VALUES (gen_random_uuid(), $1, 'EXPIRE_INVOICE', $2, 'PENDING')`,
              [payment.id, JSON.stringify({ invoiceId: providerResult.providerRef })]
            );
          }
          await tx.query(
            "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_PENDING_ON_COMMIT', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
            [job.id]
          );
          return false;
        }

        await tx.query(
          "UPDATE provider_jobs SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        return true;
      });

      if (succeeded) stats.succeeded++;
      continue;
    }

    // Emit only a stable code, never provider response bodies or credentials.
    const code = /^(?:XENDIT|INVOICE|ORDER)_[A-Z0-9_]+$/.test(providerResult.error ?? '')
      ? providerResult.error : 'PROVIDER_ERROR';
    console.error(JSON.stringify({ event: 'payment.provider.failed', requestId: correlationId ?? crypto.randomUUID(),
      providerJobId: job.id, paymentId: payment.id, code }));

    if (providerResult.permanent) {
      const failed = await withTransaction(db, async (tx: Queryable) => {
        const updateRes = await tx.query(
          "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING' RETURNING id",
          [payment.id]
        );
        if (updateRes.rows.length === 0) {
          await tx.query(
            "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_PENDING_ON_COMMIT', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
            [job.id]
          );
          return false;
        }

        await tx.query(
          "UPDATE provider_jobs SET status = 'FAILED', last_error = $1, updated_at = NOW() WHERE id = $2 AND status = 'RUNNING'",
          [providerResult.error, job.id]
        );
        await writeOutboxEvent(
          tx,
          buildPaymentEvent({ ...payment, correlation_id: correlationId }, 'payment.failed', 'FAILED')
        );
        return true;
      });

      if (failed) stats.failedPermanently++;
      continue;
    }

    const attempts = Number(job.attempts) + 1;
    const outcome = await withTransaction(db, async (tx: Queryable) => {
      const paymentStatus = await tx.query(
        'SELECT status FROM payment WHERE id = $1 FOR UPDATE',
        [payment.id]
      );
      if ((paymentStatus.rows[0] as { status: string } | undefined)?.status !== 'PENDING') {
        await tx.query(
          "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_PENDING', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
          [job.id]
        );
        return 'stopped' as const;
      }

      if (attempts >= 5) {
        const updateRes = await tx.query(
          "UPDATE payment SET status = 'FAILED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING' RETURNING id",
          [payment.id]
        );
        if (updateRes.rows.length === 0) {
          await tx.query(
            "UPDATE provider_jobs SET status = 'FAILED', last_error = 'PAYMENT_NOT_PENDING_ON_COMMIT', updated_at = NOW() WHERE id = $1 AND status = 'RUNNING'",
            [job.id]
          );
          return 'stopped' as const;
        }

        await tx.query(
          "UPDATE provider_jobs SET status = 'FAILED', attempts = $1, last_error = $2, updated_at = NOW() WHERE id = $3 AND status = 'RUNNING'",
          [attempts, providerResult.error, job.id]
        );
        await writeOutboxEvent(
          tx,
          buildPaymentEvent({ ...payment, correlation_id: correlationId }, 'payment.failed', 'FAILED')
        );
        return 'failed' as const;
      }

      const delaySeconds = 5 * attempts;
      await tx.query(
        "UPDATE provider_jobs SET attempts = $1, status = 'PENDING', next_retry_at = NOW() + ($2 * INTERVAL '1 second'), last_error = $3, updated_at = NOW() WHERE id = $4 AND status = 'RUNNING'",
        [attempts, delaySeconds, providerResult.error, job.id]
      );
      return 'retried' as const;
    });

    if (outcome === 'retried') stats.retried++;
    if (outcome === 'failed') stats.failedPermanently++;
    if (outcome === 'stopped') stats.failedPermanently++;
  }

  // Sweep READY payments whose invoice expiry time has passed in case the provider expiry webhook was missed or delayed.
  const overdueRes = await db.query(
    `SELECT id, order_id, buyer_id, amount, currency, status, expires_at, provider_ref
     FROM payment
     WHERE status = 'READY' AND expires_at <= NOW()
     ORDER BY expires_at, id
     LIMIT 10`
  );
  for (const payment of overdueRes.rows as PaymentRow[]) {
    if (await expirePayment(db, providerClient, payment) === 'expired') stats.expired++;
  }

  return stats;
}
