import { maintainXenditInvoices } from './xendit-maintenance.js';
import { withTransaction, type Queryable } from '../lib/db.js';
import type { MidtransClient } from '../lib/midtrans-client.js';
import type { XenditClient } from '../lib/xendit-client.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';

export type ProviderClient = MidtransClient | XenditClient;

export interface ProviderWorkerResult {
  processed: number;
  succeeded: number;
  retried: number;
  failedPermanently: number;
}

interface ProviderJobRow {
  id: string;
  payment_id: string;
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
      // Reclaim a job abandoned by a crashed invocation; recovery queries the provider first.
      await tx.query("UPDATE provider_jobs SET status = 'PENDING', attempts = attempts + 1, updated_at = NOW() WHERE status = 'RUNNING' AND updated_at < NOW() - INTERVAL '2 minutes'");
      const lockClause = useSkipLocked ? 'FOR UPDATE SKIP LOCKED' : '';
      const result = await tx.query(
        `SELECT id, payment_id, attempts
         FROM provider_jobs
         WHERE status = 'PENDING' AND next_retry_at <= NOW() AND job_type = 'CREATE_SNAP'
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

export async function runProviderWorker(
  db: any,
  providerClient: ProviderClient
): Promise<ProviderWorkerResult> {
  const stats: ProviderWorkerResult = {
    processed: 0,
    succeeded: 0,
    retried: 0,
    failedPermanently: 0,
  };
  if ('createInvoice' in providerClient) await maintainXenditInvoices(db, providerClient);
  const jobs = await claimPendingJobs(db);

  for (const job of jobs) {
    stats.processed++;

    const paymentRes = await db.query(
      'SELECT id, order_id, buyer_id, amount, currency, status, expires_at FROM payment WHERE id = $1',
      [job.payment_id]
    );
    const payment = paymentRes.rows[0] as PaymentRow | undefined;

    if (payment && 'createInvoice' in providerClient) {
      const cancelled = await db.query('SELECT 1 FROM cancelled_orders WHERE order_id = $1', [payment.order_id]);
      if (cancelled.rows.length) {
        await db.query("UPDATE payment SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING'", [payment.id]);
        payment.status = 'CANCELLED';
      }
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

    if ('createInvoice' in providerClient && expiresAt.getTime() <= Date.now()) {
      await withTransaction(db, async tx => {
        const result = await tx.query("UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1 AND status = 'PENDING' RETURNING id", [payment.id]);
        if (result.rows.length) await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.expired'));
        await tx.query("UPDATE provider_jobs SET status = 'FAILED', last_error = 'ORDER_EXPIRED', updated_at = NOW() WHERE id = $1", [job.id]);
      });
      stats.failedPermanently++; continue;
    }

    let providerResult: {
      ok: boolean;
      permanent?: boolean;
      error?: string;
      redirectUrl?: string;
      providerRef?: string;
    };

    if ('createInvoice' in providerClient) {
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
    } else {
      const snapResult = await providerClient.createSnapTransaction({
        orderId: payment.order_id,
        amount: Number(payment.amount),
        expiresAt,
        buyerId: payment.buyer_id,
      });
      providerResult = snapResult;
    }

    if (providerResult.ok) {
      const succeeded = await withTransaction(db, async (tx: Queryable) => {
        const updateRes = await tx.query(
          "UPDATE payment SET status = 'READY', payment_url = $1, provider_ref = $2, updated_at = NOW() WHERE id = $3 AND status = 'PENDING' RETURNING id",
          [providerResult.redirectUrl, providerResult.providerRef, payment.id]
        );

        if (updateRes.rows.length === 0) {
          // Preserve the invoice created during a cancellation race so Cron can close it.
          if ('createInvoice' in providerClient) await tx.query(
            "UPDATE payment SET provider_ref = $1, payment_url = $2, updated_at = NOW() WHERE id = $3 AND status IN ('CANCELLED', 'EXPIRED')",
            [providerResult.providerRef, providerResult.redirectUrl, payment.id]
          );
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
          buildPaymentEvent(payment, 'payment.failed', 'FAILED')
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
          buildPaymentEvent(payment, 'payment.failed', 'FAILED')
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

  if ('createInvoice' in providerClient) await maintainXenditInvoices(db, providerClient);
  return stats;
}
