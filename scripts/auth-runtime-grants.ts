import type { Query } from '../services/auth/src/accounts.js';

export async function authRuntimeGrants(db: Query): Promise<boolean> {
  // A comma-separated privilege list checks ANY privilege, not ALL.
  for (const [table, permissions] of [
    ['auth_users', ['SELECT', 'INSERT', 'UPDATE']],
    ['auth_seller_applications', ['SELECT', 'INSERT', 'UPDATE']],
    ['auth_reactivation_requests', ['SELECT', 'INSERT', 'UPDATE']],
    ['auth_onboarding_lock', ['SELECT', 'UPDATE']],
    ['auth_admin_audit_log', ['SELECT', 'INSERT']],
  ] as const) {
    for (const permission of permissions) {
      const result = await db.query('SELECT has_table_privilege(current_user,$1,$2) AS ok', [table, permission]);
      if (!result.rows[0]?.ok) return false;
    }
  }
  return true;
}
