import { getPool, type Env } from './db.js';
import { createXenditClient, type XenditClient } from './xendit-client.js';
import { createCloudflareQueueAdapter } from './queue-adapter.js';
import { runProviderWorker } from '../jobs/provider-worker.js';
import { runOutboxRelay } from '../relay/outbox-relay.js';

export interface RunNowOptions {
  /** Create invoices for pending provider jobs. */
  providers?: boolean;
  /** Publish pending outbox events. */
  relay?: boolean;
}

/**
 * Process pending work right after the event that created it (NFR-PERF-04, ADR-0006).
 * The Cron trigger stays as the retry safety net; this call only removes the wait for it.
 * Both steps claim rows with FOR UPDATE SKIP LOCKED, so a Cron run in parallel is safe.
 * A failure is logged and swallowed: the work stays PENDING and Cron retries it.
 */
export async function runNow(
  db: any,
  client: XenditClient | null,
  queue: Parameters<typeof runOutboxRelay>[1] | null,
  options: RunNowOptions
): Promise<void> {
  try {
    if (options.providers && client) await runProviderWorker(db, client);
    if (options.relay && queue) await runOutboxRelay(db, queue);
  } catch (error) {
    console.error('[run-now] failed, Cron will retry:', error instanceof Error ? error.name : 'unknown');
  }
}

export async function runNowForEnv(env: Env, options: RunNowOptions): Promise<void> {
  if (!env?.PAYMENT_DATABASE_URL) return;
  let db: ReturnType<typeof getPool> = null;
  try {
    db = getPool(env);
    if (!db) return;
    const client = options.providers && env.XENDIT_SECRET_KEY ? createXenditClient(env) : null;
    const queue = options.relay && env.PAYMENT_QUEUE ? createCloudflareQueueAdapter(env.PAYMENT_QUEUE) : null;
    await runNow(db, client, queue, options);
  } catch (error) {
    console.error('[run-now] setup failed, Cron will retry:', error instanceof Error ? error.name : 'unknown');
  } finally {
    await db?.close().catch(() => {});
  }
}
