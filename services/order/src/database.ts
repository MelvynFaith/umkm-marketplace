import { Pool } from '@neondatabase/serverless';

export interface Query { query(sql: string, values?: any[]): Promise<{ rows: any[] }> }
export interface Database extends Query { transaction<T>(work: (tx: Query) => Promise<T>): Promise<T>; close(): Promise<void> }

export function postgresDatabase(connection: string): Database {
  const url = new URL(connection);
  if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error('ORDER_TLS_REQUIRED');
  const pool = new Pool({ connectionString: connection, max: 1, connectionTimeoutMillis: 5000 });
  return {
    query: async (sql, values) => pool.query(sql, values), close: () => pool.end(),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SET LOCAL statement_timeout = '4000ms'");
        await client.query("SET LOCAL lock_timeout = '3000ms'");
        const value = await work(client);
        await client.query('COMMIT'); return value;
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      finally { client.release(); }
    },
  };
}
