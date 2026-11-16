import { Pool } from '@neondatabase/serverless';

export type UserRole = 'buyer' | 'seller' | 'admin';
export interface UserAccess { id: string; role: UserRole; status: 'ACTIVE' | 'SUSPENDED' }
export interface UserFilters { q: string; role: string; status: string }
export type ApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface Application {
  id: string; userId: string; shopName: string; shopDescription: string; status: ApplicationStatus;
  createdAt: string; reviewedAt: string | null; reviewedBy: string | null; reason: string | null;
}
export interface Query { query(sql: string, values?: any[]): Promise<{ rows: any[] }> }
export interface Database extends Query { transaction<T>(work: (tx: Query) => Promise<T>): Promise<T>; close(): Promise<void> }
export class AccountError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 503, readonly code: string, message: string, readonly userId?: string) { super(message); }
}
const denied = () => new AccountError(403, 'FORBIDDEN', 'Akun atau izin tidak sesuai');
const conflict = () => new AccountError(409, 'CONFLICT', 'Status sudah berubah atau operasi tidak diizinkan');
export const applicationColumns = `id, user_id AS "userId", shop_name AS "shopName", shop_description AS "shopDescription",
  status, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
  to_char(reviewed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "reviewedAt", reviewed_by AS "reviewedBy", reason`;
function application(row: any): Application {
  return { ...row };
}
export function postgresAccounts(connection: string): Database {
  const url = new URL(connection);
  if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error('AUTH_TLS_REQUIRED');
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

export function createAccounts(db: Database) {
  async function transaction<T>(work: (tx: Query) => Promise<T>): Promise<T> {
    try {
      return await db.transaction(async tx => {
        // A short database lock serializes Auth decisions across Worker instances,
        // including last-admin checks. No network/provider calls occur in this lock.
        const lock = await tx.query('SELECT singleton FROM auth_onboarding_lock WHERE singleton = true FOR UPDATE');
        if (lock.rows.length !== 1) throw new Error('AUTH_LOCK_MISSING');
        return work(tx);
      });
    } catch (error) {
      if (error instanceof AccountError) throw error;
      if ((error as { code?: string })?.code === '23505') throw conflict();
      throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Penyimpanan Auth belum tersedia');
    }
  }
  async function actor(tx: Query, id: string, roles: UserRole[]) {
    const user = (await tx.query('SELECT id, role, status FROM auth_users WHERE id=$1', [id])).rows[0] as UserAccess | undefined;
    if (!user || user.status !== 'ACTIVE' || !roles.includes(user.role)) throw denied();
    return user;
  }
  // Written inside the same transaction as the decision. Only internal IDs are stored (NFR-SEC-10).
  async function audit(tx: Query, adminId: string, action: string, targetUserId: string, targetRef: string | null, correlationId?: string) {
    await tx.query('INSERT INTO auth_admin_audit_log(admin_id,action,target_user_id,target_ref,correlation_id) VALUES($1,$2,$3,$4,$5)',
      [adminId, action, targetUserId, targetRef, correlationId ?? null]);
  }
  return {
    requestReactivation(userId: string, ticketId: string, reason: string) {
      return transaction(async tx => {
        const user = (await tx.query('SELECT status FROM auth_users WHERE id=$1', [userId])).rows[0];
        if (user?.status !== 'SUSPENDED') throw conflict();
        const pending = (await tx.query("SELECT id,status FROM auth_reactivation_requests WHERE user_id=$1 AND status='PENDING'", [userId])).rows[0];
        if (pending) return pending;
        const recent = (await tx.query("SELECT id FROM auth_reactivation_requests WHERE user_id=$1 AND (ticket_id=$2 OR reviewed_at > now()-interval '24 hours') LIMIT 1", [userId, ticketId])).rows[0];
        if (recent) throw new AccountError(409, 'REQUEST_REVIEWED', 'Permohonan sudah ditinjau. Pengajuan baru dapat dibuat 24 jam setelah peninjauan.');
        return (await tx.query('INSERT INTO auth_reactivation_requests(user_id,ticket_id,reason) VALUES($1,$2,$3) RETURNING id,status', [userId,ticketId,reason])).rows[0];
      });
    },
    reactivations(adminId: string, after?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const rows = (await tx.query(`SELECT r.id,r.user_id AS "userId",r.reason,r.status,r.created_at AS "createdAt",u.email,u.display_name AS "displayName"
          FROM auth_reactivation_requests r JOIN auth_users u ON u.id=r.user_id
          WHERE r.status='PENDING' AND ($1::uuid IS NULL OR r.id > $1::uuid) ORDER BY r.id LIMIT 21`, [after ?? null])).rows;
        return { items: rows.slice(0,20), nextCursor: rows.length > 20 ? rows[19].id : null };
      });
    },
    reviewReactivation(adminId: string, id: string, approved: boolean, reason: string | null, correlationId?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const row = (await tx.query("SELECT user_id FROM auth_reactivation_requests WHERE id=$1 AND status='PENDING'", [id])).rows[0];
        if (!row) throw conflict();
        if (row.user_id === adminId) throw denied();
        if (approved) {
          const user = (await tx.query("UPDATE auth_users SET status='ACTIVE',updated_at=now() WHERE id=$1 AND status='SUSPENDED' RETURNING id", [row.user_id])).rows[0];
          if (!user) throw conflict();
        }
        const reviewed = (await tx.query(`UPDATE auth_reactivation_requests SET status=$2,reviewed_at=now(),reviewed_by=$3,review_reason=$4 WHERE id=$1 RETURNING id,status`,
          [id,approved ? 'APPROVED' : 'REJECTED',adminId,reason])).rows[0];
        await audit(tx, adminId, approved ? 'REACTIVATION_REQUEST_APPROVED' : 'REACTIVATION_REQUEST_REJECTED', row.user_id, id, correlationId);
        return reviewed;
      });
    },
    users(adminId: string, filters: UserFilters, limit: number, after?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const rows = (await tx.query(`SELECT id, email, display_name AS "displayName", role, status
          FROM auth_users WHERE ($1 = '' OR strpos(lower(display_name),lower($1)) > 0 OR strpos(lower(email),lower($1)) > 0)
          AND ($2 = '' OR role = $2) AND ($3 = '' OR status = $3)
          AND ($4::text IS NULL OR id > $4) ORDER BY id ASC LIMIT $5`,
        [filters.q, filters.role, filters.status, after ?? null, limit + 1])).rows;
        const items = rows.slice(0, limit);
        const nextCursor = rows.length > limit ? btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({
          after: items.at(-1)!.id, ...filters,
        })))) : null;
        return { items, nextCursor };
      });
    },
    profile(userId: string) {
      return transaction(async tx => {
        await actor(tx, userId, ['buyer', 'seller', 'admin']);
        return (await tx.query('SELECT id, email, display_name AS "displayName", role, status FROM auth_users WHERE id=$1', [userId])).rows[0];
      });
    },
    login(profile: { subject: string; email: string; name: string }, admins: string[]) {
      return transaction(async tx => {
        const previous = (await tx.query('SELECT id, role, status FROM auth_users WHERE google_sub=$1', [profile.subject])).rows[0] as UserAccess | undefined;
        if (previous?.status === 'SUSPENDED') throw new AccountError(403, 'ACCOUNT_SUSPENDED', 'Akun Anda sedang ditangguhkan. Hubungi admin.', previous.id);
        const result = await tx.query(`INSERT INTO auth_users(id,google_sub,email,display_name,role)
          VALUES($1,$2,$3,$4,$5) ON CONFLICT(google_sub) DO UPDATE SET
          email=EXCLUDED.email, display_name=EXCLUDED.display_name, updated_at=now() RETURNING id,role,status`,
        [previous?.id || `user:${crypto.randomUUID()}`, profile.subject, profile.email, profile.name, admins.includes(profile.subject) ? 'admin' : 'buyer']);
        return result.rows[0] as UserAccess;
      });
    },
    submit(userId: string, input: { shopName: string; shopDescription: string }) {
      return transaction(async tx => {
        await actor(tx, userId, ['buyer']);
        return application((await tx.query(`INSERT INTO auth_seller_applications(user_id,shop_name,shop_description)
          VALUES($1,$2,$3) RETURNING ${applicationColumns}`, [userId, input.shopName, input.shopDescription])).rows[0]);
      });
    },
    own(userId: string) {
      return transaction(async tx => {
        await actor(tx, userId, ['buyer', 'seller']);
        const row = (await tx.query(`SELECT ${applicationColumns} FROM auth_seller_applications
          WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1`, [userId])).rows[0];
        if (!row) throw new AccountError(404, 'NOT_FOUND', 'Pengajuan belum tersedia');
        return application(row);
      });
    },
    list(adminId: string, status: ApplicationStatus, limit: number, cursor?: { date: string; id: string }) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const rows = (await tx.query(`SELECT ${applicationColumns} FROM auth_seller_applications WHERE status=$1
          ${cursor ? 'AND (created_at,id) < ($3::timestamptz,$4::uuid)' : ''}
          ORDER BY created_at DESC,id DESC LIMIT $2`, [status, limit + 1, ...(cursor ? [cursor.date, cursor.id] : [])])).rows;
        const items = rows.slice(0, limit).map(application);
        const last = items.at(-1);
        return { items, nextCursor: rows.length > limit && last ? btoa(JSON.stringify({ status, date: last.createdAt, id: last.id })) : null };
      });
    },
    decide(adminId: string, id: string, approved: boolean, reason: string | null, correlationId?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const row = (await tx.query(`SELECT ${applicationColumns} FROM auth_seller_applications WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        if (!row) throw new AccountError(404, 'NOT_FOUND', 'Pengajuan tidak ditemukan');
        if (row.status !== 'PENDING' || row.userId === adminId) throw conflict();
        if (approved) {
          const user = (await tx.query("UPDATE auth_users SET role='seller',updated_at=now() WHERE id=$1 AND role='buyer' AND status='ACTIVE' RETURNING id", [row.userId])).rows[0];
          if (!user) throw conflict();
        }
        const decided = application((await tx.query(`UPDATE auth_seller_applications SET status=$2,reviewed_at=now(),reviewed_by=$3,reason=$4
          WHERE id=$1 AND status='PENDING' RETURNING ${applicationColumns}`, [id, approved ? 'APPROVED' : 'REJECTED', adminId, reason])).rows[0]);
        await audit(tx, adminId, approved ? 'SELLER_APPLICATION_APPROVED' : 'SELLER_APPLICATION_REJECTED', row.userId, id, correlationId);
        return decided;
      });
    },
    reactivate(adminId: string, id: string, correlationId?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const user = (await tx.query('SELECT id,role,status FROM auth_users WHERE id=$1', [id])).rows[0] as UserAccess | undefined;
        if (!user) throw new AccountError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');
        if (user.status !== 'SUSPENDED') throw conflict();
        await tx.query("UPDATE auth_reactivation_requests SET status='APPROVED',reviewed_at=now(),reviewed_by=$2 WHERE user_id=$1 AND status='PENDING'", [id, adminId]);
        const reactivated = (await tx.query("UPDATE auth_users SET status='ACTIVE',updated_at=now() WHERE id=$1 AND status='SUSPENDED' RETURNING id,role,status", [id])).rows[0] as UserAccess;
        await audit(tx, adminId, 'USER_REACTIVATED', id, null, correlationId);
        return reactivated;
      });
    },
    suspend(adminId: string, id: string, correlationId?: string) {
      return transaction(async tx => {
        await actor(tx, adminId, ['admin']);
        const user = (await tx.query('SELECT id,role,status FROM auth_users WHERE id=$1', [id])).rows[0] as UserAccess | undefined;
        if (!user) throw new AccountError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');
        if (user.id === adminId || user.status !== 'ACTIVE') throw conflict();
        if (user.role === 'admin' && Number((await tx.query("SELECT count(*) FROM auth_users WHERE role='admin' AND status='ACTIVE'")).rows[0].count) <= 1) throw conflict();
        const suspended = (await tx.query("UPDATE auth_users SET status='SUSPENDED',updated_at=now() WHERE id=$1 RETURNING id,role,status", [id])).rows[0] as UserAccess;
        await audit(tx, adminId, 'USER_SUSPENDED', id, null, correlationId);
        return suspended;
      });
    },
  };
}
