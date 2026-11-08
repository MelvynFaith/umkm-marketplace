import { withTransaction, type Queryable } from '../lib/db.js';

export interface QueueProducer {
  send(message: unknown, options?: { contentType?: string }): Promise<void>;
}

export interface RelayStats {
  processed: number;
  published: number;
  retried: number;
  deadLettered: number;
}

interface OutboxRow {
  id: string;
  event_id: string;
  event_type: string;
  aggregate_id: string;
  payload: Record<string, unknown> | string;
  attempts: number | string;
}

interface OutboxUpdateResult {
  rows: Array<{ id?: string; attempts?: number | string; status?: string }>;
}

const claimLeaseSeconds = 30;

function isSkipLockedUnsupported(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; message?: string };
  if (candidate.code === '0A000') return true;
  return (
    candidate.code === '42601' &&
    /skip locked|for update/i.test(candidate.message ?? '')
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 255);
  return String(error).slice(0, 255);
}

async function selectPendingRows(db: any): Promise<OutboxRow[]> {
  const select = (skipLocked: boolean) =>
    withTransaction(db, async (tx: Queryable) => {
      const lockClause = skipLocked ? 'FOR UPDATE SKIP LOCKED' : '';
      const result = await tx.query(
        `SELECT id, event_id, event_type, aggregate_id, payload, attempts, next_retry_at
         FROM outbox
         WHERE status = 'PENDING' AND next_retry_at <= NOW()
         ORDER BY created_at ASC
         LIMIT 20 ${lockClause}`
      );
      const claimed: OutboxRow[] = [];
      for (const row of result.rows as OutboxRow[]) {
        const lease = await tx.query(
          `UPDATE outbox
           SET next_retry_at = NOW() + ($2 * INTERVAL '1 second')
           WHERE id = $1 AND status = 'PENDING' AND next_retry_at <= NOW()
           RETURNING id`,
          [row.id, claimLeaseSeconds]
        );
        if (lease.rows.length === 1) claimed.push(row);
      }
      return claimed;
    });

  try {
    return await select(true);
  } catch (error) {
    if (!isSkipLockedUnsupported(error)) throw error;
    return select(false);
  }
}

function eventPayload(row: OutboxRow): Record<string, unknown> {
  const payload =
    typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.eventId !== row.event_id ||
    payload.type !== row.event_type ||
    payload.aggregateId !== row.aggregate_id
  ) {
    throw new Error(`OUTBOX_ENVELOPE_MISMATCH: ${row.event_id}`);
  }
  return payload;
}

export async function runOutboxRelay(
  db: any,
  queue: QueueProducer
): Promise<RelayStats> {
  const stats: RelayStats = {
    processed: 0,
    published: 0,
    retried: 0,
    deadLettered: 0,
  };
  const rows = await selectPendingRows(db);

  for (const row of rows) {
    stats.processed++;
    let payload: Record<string, unknown>;

    try {
      payload = eventPayload(row);
    } catch (error) {
      const failure = errorMessage(error);
      const result = await db.query(
        `UPDATE outbox
         SET attempts = attempts + 1,
             status = CASE WHEN attempts + 1 >= 5 THEN 'FAILED' ELSE 'PENDING' END,
             next_retry_at = CASE
               WHEN attempts + 1 >= 5 THEN NOW()
               ELSE NOW() + ((5 * (attempts + 1)) * INTERVAL '1 second')
             END,
             last_error = CASE
               WHEN attempts + 1 >= 5 THEN LEFT($1 || ' (max retries reached)', 255)
               ELSE LEFT($1, 255)
             END
         WHERE id = $2 AND status = 'PENDING'
         RETURNING attempts, status`,
        [failure, row.id]
      ) as OutboxUpdateResult;
      const updated = result.rows[0];
      if (updated?.status === 'FAILED') {
        stats.deadLettered++;
        console.error('[relay] Invalid outbox event moved to FAILED:', failure);
      } else if (updated?.status === 'PENDING') {
        stats.retried++;
      }
      continue;
    }

    try {
      await queue.send(payload, { contentType: 'json' });
      stats.published++;
    } catch (error) {
      const failure = errorMessage(error);
      const result = await db.query(
        `UPDATE outbox
         SET attempts = attempts + 1,
             status = CASE WHEN attempts + 1 >= 5 THEN 'FAILED' ELSE 'PENDING' END,
             next_retry_at = CASE
               WHEN attempts + 1 >= 5 THEN NOW()
               ELSE NOW() + ((5 * (attempts + 1)) * INTERVAL '1 second')
             END,
             last_error = CASE
               WHEN attempts + 1 >= 5 THEN LEFT($1 || ' (max retries reached)', 255)
               ELSE LEFT($1, 255)
             END
         WHERE id = $2 AND status = 'PENDING'
         RETURNING attempts, status`,
        [failure, row.id]
      ) as OutboxUpdateResult;
      const updated = result.rows[0];
      if (updated?.status === 'FAILED') {
        stats.deadLettered++;
        console.error('[relay] Outbox event moved to FAILED:', failure);
      } else if (updated?.status === 'PENDING') {
        stats.retried++;
      }
      continue;
    }

    const result = await db.query(
      `UPDATE outbox
       SET status = 'SENT', sent_at = NOW(), last_error = NULL
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id`,
      [row.id]
    ) as OutboxUpdateResult;
  }

  return stats;
}
