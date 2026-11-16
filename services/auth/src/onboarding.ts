import type { Context, Hono } from 'hono';
import { hasScope, verifyToken } from '../../../packages/security/src/index.js';
import { AccountError, createAccounts, postgresAccounts, type Database, type ApplicationStatus, type UserRole } from './accounts.js';
import { readReactivationTicket } from './reactivation-ticket.js';
import type { AuthEnv } from './types.js';

export type AuthBindings = { Bindings: AuthEnv; Variables: { correlationId: string } };
export async function withAccounts<T>(env: AuthEnv, injected: Database | undefined, work: (accounts: ReturnType<typeof createAccounts>) => Promise<T>): Promise<T> {
  if (env.AUTH_STORAGE !== 'postgres') throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Mode database Auth belum diaktifkan');
  let db: Database;
  try {
    if (!injected && !env.AUTH_DATABASE_URL) throw new Error();
    db = injected || postgresAccounts(env.AUTH_DATABASE_URL!);
  } catch { throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Konfigurasi database Auth belum valid'); }
  try { return await work(createAccounts(db)); }
  finally { if (!injected) await db.close().catch(() => {}); }
}
export function bootstrapAdmins(value: string | undefined): string[] {
  let parsed: unknown;
  try { parsed = JSON.parse(value || '[]'); } catch { throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Konfigurasi admin belum valid'); }
  if (!Array.isArray(parsed) || parsed.length > 100 || parsed.some(v => typeof v !== 'string' || !v || v.length > 255)) throw new AccountError(503, 'SERVICE_UNAVAILABLE', 'Konfigurasi admin belum valid');
  return parsed;
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const bad = () => new AccountError(400, 'BAD_REQUEST', 'Input atau cursor tidak valid');
async function body(c: Context<AuthBindings>, fields: string[]) {
  if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    (c.req.header('Content-Encoding') && c.req.header('Content-Encoding') !== 'identity')) return { status: 415 as const };
  const reader = c.req.raw.body?.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  if (reader) try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      length += next.value.byteLength;
      if (length > 65536) { await reader.cancel(); return { status: 413 as const }; }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  let input: Record<string, unknown>;
  try {
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !fields.includes(key)) || Object.keys(input).length !== fields.length) throw bad();
    for (const key of fields) {
      if (typeof input[key] !== 'string') throw bad();
      input[key] = (input[key] as string).trim();
      const max = key === 'ticket' ? 4096 : key === 'shopName' ? 120 : key === 'shopDescription' ? 2000 : 500;
      if ([...(input[key] as string)].length < 1 || [...(input[key] as string)].length > max) throw bad();
    }
  } catch { throw bad(); }
  return { input };
}
export function mountOnboarding(app: Hono<AuthBindings>, database?: Database) {
  function handler(roles: UserRole[], fields: string[] | null, run: (accounts: ReturnType<typeof createAccounts>, userId: string, c: Context<AuthBindings>, input: any) => Promise<unknown>, created = false, scope?: string) {
    return async (c: Context<AuthBindings>) => {
      const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503, code: string, message: string) => c.json({ error: { code, message, correlationId: c.get('correlationId') } }, status);
      let caller;
      try {
        const token = /^Bearer ([^\s]{1,8192})$/i.exec(c.req.header('Authorization') || '')?.[1];
        if (!token) throw new Error();
        caller = await verifyToken(token, c.env);
      } catch { return fail(401, 'UNAUTHENTICATED', 'Token tidak valid atau kedaluwarsa'); }
      if (!roles.includes(caller.role as UserRole) || !hasScope(caller, scope ?? (roles.includes('admin') ? 'manage:accounts' : 'read:catalog'))) return fail(403, 'FORBIDDEN', 'Izin tidak sesuai');
      try {
        const query = new URL(c.req.url).searchParams;
        const list = c.req.path === '/admin/seller-applications';
        const allowed = c.req.path === '/admin/reactivation-requests' ? ['cursor'] : c.req.path === '/admin/users' ? ['q', 'role', 'status', 'limit', 'cursor'] : list ? ['status', 'limit', 'cursor'] : [];
        for (const key of query.keys()) if (!allowed.includes(key) || query.getAll(key).length !== 1) throw bad();
        let input: any = {};
        if (fields) {
          const parsed = await body(c, fields);
          if ('status' in parsed) return fail(parsed.status!, parsed.status === 413 ? 'BODY_TOO_LARGE' : 'UNSUPPORTED_MEDIA_TYPE', 'Body atau Content-Type tidak sesuai');
          input = parsed.input;
        }
        const result = await withAccounts(c.env, database, accounts => run(accounts, caller.sub, c, input));
        return c.json(result as object, created ? 201 : 200);
      } catch (error) {
        const known = error instanceof AccountError ? error : new AccountError(503, 'SERVICE_UNAVAILABLE', 'Penyimpanan Auth belum tersedia');
        return fail(known.status, known.code, known.message);
      }
    };
  }
  app.post('/auth/reactivation-requests', async c => {
    const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503, code: string, message: string) => c.json({ error: { code, message, correlationId: c.get('correlationId') } }, status);
    try {
      if (new URL(c.req.url).search) throw bad();
      const parsed = await body(c, ['ticket','reason']);
      if ('status' in parsed) return fail(parsed.status!, 'INVALID_BODY', 'Body atau Content-Type tidak sesuai');
      let identity;
      try { identity = await readReactivationTicket(parsed.input!.ticket as string, c.env); }
      catch { return fail(401,'INVALID_TICKET','Sesi pengajuan berakhir. Masuk ulang dengan Google untuk mengajukan aktivasi.'); }
      const result = await withAccounts(c.env, database, a => a.requestReactivation(identity.userId,identity.ticketId,parsed.input!.reason as string));
      return c.json(result, 200);
    } catch (error) {
      const known = error instanceof AccountError ? error : new AccountError(503,'SERVICE_UNAVAILABLE','Layanan pengajuan belum tersedia');
      return fail(known.status,known.code,known.message);
    }
  });
  app.get('/admin/reactivation-requests', handler(['admin'], null, (a,user,c) => {
    const cursor = c.req.query('cursor'); if (cursor !== undefined && !uuid.test(cursor)) throw bad();
    return a.reactivations(user,cursor);
  }));
  for (const action of ['approve','reject']) app.post(`/admin/reactivation-requests/:requestId/${action}`,
    handler(['admin'], action === 'reject' ? ['reason'] : [], (a,user,c,input) => {
      const id = c.req.param('requestId'); if (!id || !uuid.test(id)) throw bad();
      return a.reviewReactivation(user,id,action === 'approve',input.reason || null,c.get('correlationId'));
    }));
  app.get('/auth/me', handler(['buyer', 'seller', 'admin'], null, (a, user) => a.profile(user), false, 'read:catalog'));
  app.get('/admin/users', handler(['admin'], null, (a, user, c) => {
    const query = new URL(c.req.url).searchParams;
    const filters = { q: (query.get('q') ?? '').trim(), role: query.get('role') ?? '', status: query.get('status') ?? '' };
    const rawLimit = query.get('limit') ?? '20';
    if ([...filters.q].length > 120 || /[\u0000-\u001f\u007f]/.test(filters.q) ||
      !['', 'buyer', 'seller', 'admin'].includes(filters.role) || !['', 'ACTIVE', 'SUSPENDED'].includes(filters.status) ||
      !/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 50) throw bad();
    let after: string | undefined;
    if (query.has('cursor')) {
      try {
        const raw = query.get('cursor')!;
        if (!raw || raw.length > 2048) throw bad();
        const decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(raw), char => char.charCodeAt(0))));
        if (!decoded || Object.keys(decoded).sort().join(',') !== 'after,q,role,status' ||
          typeof decoded.after !== 'string' || !decoded.after || [...decoded.after].length > 200 ||
          /[\u0000-\u001f\u007f]/.test(decoded.after) || decoded.q !== filters.q || decoded.role !== filters.role || decoded.status !== filters.status) throw bad();
        after = decoded.after;
      } catch { throw bad(); }
    }
    return a.users(user, filters, Number(rawLimit), after);
  }));
  app.post('/seller-applications', handler(['buyer'], ['shopName', 'shopDescription'], (a, user, _c, input) => a.submit(user, input), true));
  app.get('/seller-applications/me', handler(['buyer', 'seller'], null, (a, user) => a.own(user)));
  app.get('/admin/seller-applications', handler(['admin'], null, (a, user, c) => {
    const query = new URL(c.req.url).searchParams;
    const status = query.get('status') ?? 'PENDING';
    const rawLimit = query.get('limit') ?? '20'; const limit = Number(rawLimit);
    if (!['PENDING', 'APPROVED', 'REJECTED'].includes(status) || !/^\d+$/.test(rawLimit) || limit < 1 || limit > 50) throw bad();
    let cursor: { date: string; id: string } | undefined;
    if (query.has('cursor')) {
      try {
        const raw = query.get('cursor')!; if (!raw || raw.length > 512) throw bad();
        const value = JSON.parse(atob(raw));
        if (!value || value.status !== status || typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value.date) || !Number.isFinite(Date.parse(value.date)) || new Date(value.date).toISOString() !== value.date.slice(0, 23) + 'Z' || !uuid.test(value.id)) throw bad();
        cursor = { date: value.date, id: value.id };
      } catch { throw bad(); }
    }
    return a.list(user, status as ApplicationStatus, limit, cursor);
  }));
  for (const action of ['approve', 'reject']) app.post(`/admin/seller-applications/:applicationId/${action}`,
    handler(['admin'], action === 'reject' ? ['reason'] : [], (a, user, c, input) => {
      const id = c.req.param('applicationId'); if (!id || !uuid.test(id)) throw bad();
      return a.decide(user, id, action === 'approve', input.reason || null, c.get('correlationId'));
    }));
  app.post('/admin/users/:userId/suspend', handler(['admin'], [], (a, user, c) => {
    const id = c.req.param('userId'); if (!id || [...id].length > 200) throw bad();
    return a.suspend(user, id, c.get('correlationId'));
  }));
  app.post('/admin/users/:userId/reactivate', handler(['admin'], [], (a, user, c) => {
    const id = c.req.param('userId'); if (!id || [...id].length > 200) throw bad();
    return a.reactivate(user, id, c.get('correlationId'));
  }));
}
