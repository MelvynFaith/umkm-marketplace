import { Pool } from '@neondatabase/serverless';

export interface Env {
  PAYMENT_DATABASE_URL?: string;
  JWT_PUBLIC_JWK: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  PAYMENT_PROVIDER?: string;
  XENDIT_TEST_MODE?: string;
  XENDIT_RECOVERY_PROBE_ORDER_ID?: string;
  XENDIT_SECRET_KEY?: string;
  XENDIT_CALLBACK_TOKEN?: string;
  PAYMENT_QUEUE?: {
    send(message: unknown, options?: { contentType?: string }): Promise<void>;
  };
  PAYMENT_EXPIRY_QUEUE?: {
    send(message: unknown, options: { delaySeconds: number }): Promise<void>;
  };
  APP_ENV: string;
}

export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>;
}

export interface DatabasePool extends Queryable {
  connect(): Promise<{
    query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>;
    release(): void;
  }>;
  close(): Promise<void>;
}

export function getPool(env: Env): DatabasePool | null {
  if (!env.PAYMENT_DATABASE_URL) return null;
  const url = new URL(env.PAYMENT_DATABASE_URL);
  if (url.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error('PAYMENT_DATABASE_URL wajib sslmode=verify-full');
  }
  const pool = new Pool({
    connectionString: env.PAYMENT_DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
  });

  return {
    query: (sql, values) => pool.query(sql, values),
    connect: async () => {
      const client = await pool.connect();
      return {
        query: (sql, values) => client.query(sql, values),
        release: () => client.release(),
      };
    },
    close: () => pool.end(),
  };
}

export async function getPgliteForTest() {
  const { PGlite } = await import('@electric-sql/pglite');
  return new PGlite();
}

export async function withTransaction<T>(
  db: any,
  work: (tx: Queryable) => Promise<T>
): Promise<T> {
  const client = typeof db.connect === 'function' ? await db.connect() : db;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '4000ms'");
    await client.query("SET LOCAL lock_timeout = '3000ms'");
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    if (typeof client.release === 'function') {
      client.release();
    }
  }
}
