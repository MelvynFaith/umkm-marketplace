import type { Queryable } from './db.js';

export async function isAlreadyProcessed(
  db: Queryable,
  consumerName: string,
  eventId: string
): Promise<boolean> {
  const result = await db.query(
    'SELECT 1 FROM inbox WHERE consumer_name = $1 AND event_id = $2',
    [consumerName, eventId]
  );
  return result.rows.length > 0;
}

export async function markProcessed(
  db: Queryable,
  consumerName: string,
  eventId: string,
  eventType: string
): Promise<void> {
  await db.query(
    'INSERT INTO inbox (consumer_name, event_id, event_type) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [consumerName, eventId, eventType]
  );
}
