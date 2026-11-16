import { withTransaction, type Queryable } from '../lib/db.js';
import type { XenditClient } from '../lib/xendit-client.js';
import { buildPaymentEvent, writeOutboxEvent } from '../lib/outbox.js';

// Terminal rows keep their URL until the provider confirms closure. A failed API
// request leaves durable work for the next Cron; no network call holds a SQL lock.
export async function maintainXenditInvoices(db: Queryable, client: XenditClient) {
  const rows = await db.query(`SELECT id FROM payment
    WHERE (status IN ('PENDING', 'READY') AND expires_at <= NOW())
       OR (status IN ('CANCELLED', 'EXPIRED') AND payment_url IS NOT NULL AND provider_ref IS NOT NULL)
    ORDER BY updated_at LIMIT 10`);
  for (const row of rows.rows) {
    const payment = await withTransaction(db, async tx => {
      const result = await tx.query('SELECT * FROM payment WHERE id = $1 FOR UPDATE', [row.id]);
      const payment = result.rows[0];
      if (!payment) return null;
      if (['PENDING', 'READY'].includes(payment.status) && new Date(payment.expires_at).getTime() <= Date.now()) {
        await tx.query("UPDATE payment SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1", [payment.id]);
        await tx.query("UPDATE provider_jobs SET status = 'FAILED', last_error = 'ORDER_EXPIRED', updated_at = NOW() WHERE payment_id = $1 AND status IN ('PENDING', 'RUNNING')", [payment.id]);
        await writeOutboxEvent(tx, buildPaymentEvent(payment, 'payment.expired'));
        payment.status = 'EXPIRED';
      }
      return ['CANCELLED', 'EXPIRED'].includes(payment.status) ? payment : null;
    });
    if (!payment?.provider_ref || !payment.payment_url) continue;
    // Rotate failed cleanup attempts so one unreachable invoice cannot starve later work.
    await db.query("UPDATE payment SET updated_at = NOW() WHERE id = $1 AND status IN ('CANCELLED', 'EXPIRED')", [payment.id]);
    const state = await client.getInvoiceStatus(payment.provider_ref);
    if (!state.ok) continue;
    const invoice = state.snapshot;
    if (invoice.id !== payment.provider_ref || invoice.externalId !== payment.order_id || invoice.currency !== payment.currency) continue;
    if (['PAID', 'SETTLED'].includes(invoice.status)) {
      await db.query('UPDATE payment SET requires_reconciliation = TRUE, payment_url = NULL, updated_at = NOW() WHERE id = $1 AND status IN (\'CANCELLED\', \'EXPIRED\')', [payment.id]);
    } else if (invoice.status === 'EXPIRED' || (invoice.status === 'PENDING' && (await client.expireInvoice(payment.provider_ref)).ok)) {
      await db.query('UPDATE payment SET payment_url = NULL, updated_at = NOW() WHERE id = $1 AND status IN (\'CANCELLED\', \'EXPIRED\')', [payment.id]);
    }
  }
}
