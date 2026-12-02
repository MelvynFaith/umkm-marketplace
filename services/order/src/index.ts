import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyToken, type Identity, type SecurityEnv } from '../../../packages/security/src/index.js';
import { bindingCatalog, CatalogUnavailable, type Catalog, type CatalogBindings, type OrderItemInput } from './catalog.js';
import { postgresDatabase, type Database } from './database.js';
import { createOrders, orderStatuses, requestHash, type OrderRecord, type OrderStatus } from './orders.js';
import { endPending } from './lifecycle.js';
import { consumerName, handlePaymentEvent, parsePaymentEvent, relayOutbox, runJobs, type EventQueue } from './events.js';

// Business routes report 503 until JWT, database and Catalog settings exist, so the health-only deployment keeps working.
export interface OrderEnv extends Partial<SecurityEnv>, CatalogBindings {
  APP_ENV: 'development' | 'test' | 'production';
  ORDER_DATABASE_URL?: string;
  ORDER_EVENTS?: EventQueue;
}
export interface OrderDependencies { database?: Database; catalog?: Catalog; queue?: EventQueue }

// Opens the Order database for one unit of work and closes it afterwards, unless a test injected one.
async function withDatabase<T>(env: OrderEnv, injected: Database | undefined, work: (orders: ReturnType<typeof createOrders>) => Promise<T>): Promise<T> {
  let db: Database;
  try {
    if (!injected && !env.ORDER_DATABASE_URL) throw new Error();
    db = injected || postgresDatabase(env.ORDER_DATABASE_URL!);
  } catch { throw new OrderError(503, 'SERVICE_UNAVAILABLE', 'Database Order belum tersedia'); }
  try { return await work(createOrders(db)); }
  finally { if (!injected) await db.close().catch(() => {}); }
}
interface Variables { correlationId: string }
type OrderContext = Context<{ Bindings: OrderEnv; Variables: Variables }>;
class OrderError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503, readonly code: string, message: string) { super(message); }
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function links(order: OrderRecord, identity: Identity) {
  const self = `/orders/${order.id}`;
  const result: Record<string, { href: string; method: 'GET' | 'POST' }> = { self: { href: self, method: 'GET' } };
  const buyer = identity.role === 'buyer';
  if (buyer && order.status === 'PENDING_PAYMENT') {
    if (Date.parse(order.expiresAt) > Date.now()) {
      result.pay = { href: `/payments?orderId=${order.id}`, method: 'GET' };
    }
    result.cancel = { href: `${self}/cancel`, method: 'POST' };
  }
  if (identity.role === 'seller' && order.status === 'PAID') result.ship = { href: `${self}/ship`, method: 'POST' };
  if (buyer && order.status === 'SHIPPED') result.complete = { href: `${self}/complete`, method: 'POST' };
  return result;
}
// sellerId and reservationId stay internal; the contract exposes the shop, not the owner's account or Catalog's IDs.
function present(order: OrderRecord, identity: Identity) {
  const { sellerId: _, reservationId: __, ...visible } = order;
  return { ...visible, _links: links(order, identity) };
}
function visibleTo(order: OrderRecord | undefined, identity: Identity): order is OrderRecord {
  return !!order && ((identity.role === 'buyer' && order.buyerId === identity.sub) || (identity.role === 'seller' && order.sellerId === identity.sub));
}
function parseItems(body: unknown): OrderItemInput[] {
  const invalid = () => new OrderError(400, 'BAD_REQUEST', 'Body order tidak valid');
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'items')) throw invalid();
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 20) throw invalid();
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => key !== 'productId' && key !== 'quantity')) throw invalid();
    const { productId, quantity } = item as Record<string, unknown>;
    if (typeof productId !== 'string' || productId.length < 1 || productId.length > 100 || seen.has(productId)) throw invalid();
    if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 100) throw invalid();
    seen.add(productId);
  }
  return items.map(({ productId, quantity }) => ({ productId, quantity }));
}
function parseCursor(value: string): [string, string] {
  try {
    const decoded = JSON.parse(atob(value.replaceAll('-', '+').replaceAll('_', '/')));
    if (Array.isArray(decoded) && decoded.length === 2 && !Number.isNaN(Date.parse(decoded[0])) && uuid.test(decoded[1])) return decoded as [string, string];
  } catch { /* falls through to the error below */ }
  throw new OrderError(400, 'BAD_REQUEST', 'Cursor tidak valid');
}
const encodeCursor = (value: string) => btoa(value).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export function createOrderApp(dependencies: OrderDependencies = {}) {
  const app = new Hono<{ Bindings: OrderEnv; Variables: Variables }>();
  app.use('*', async (c, next) => {
    const provided = c.req.header('X-Correlation-ID');
    c.set('correlationId', provided && /^[a-f\d-]{36}$/i.test(provided) ? provided : crypto.randomUUID());
    await next();
    c.header('X-Correlation-ID', c.get('correlationId'));
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-store');
  });
  const error = (code: string, message: string, id: string) => ({ error: { code, message, correlationId: id } });

  async function authenticate(c: OrderContext): Promise<Identity> {
    const { JWT_ISSUER, JWT_AUDIENCE, JWT_PUBLIC_JWK } = c.env;
    if (!JWT_ISSUER || !JWT_AUDIENCE || !JWT_PUBLIC_JWK) throw new OrderError(503, 'SERVICE_UNAVAILABLE', 'Konfigurasi token Order belum tersedia');
    const token = /^Bearer ([^\s]+)$/i.exec(c.req.header('Authorization') || '')?.[1];
    if (!token) throw new OrderError(401, 'UNAUTHENTICATED', 'Token diperlukan');
    try { return await verifyToken(token, { JWT_ISSUER, JWT_AUDIENCE, JWT_PUBLIC_JWK }); }
    catch { throw new OrderError(401, 'UNAUTHENTICATED', 'Token tidak valid'); }
  }
  const withOrders = <T>(env: OrderEnv, work: (orders: ReturnType<typeof createOrders>) => Promise<T>) => withDatabase(env, dependencies.database, work);
  // ADR-0006: publish the outbox rows of one order right after the response. The per-minute Cron sends
  // whatever this misses, so a failure here only delays the event.
  function publish(c: OrderContext, orderId: string) {
    const queue = dependencies.queue || c.env.ORDER_EVENTS;
    if (!queue) return;
    const work = withOrders(c.env, orders => relayOutbox(orders, queue, { olderThanSeconds: 0, limit: 10, aggregateId: orderId })).catch(() => 0);
    try { c.executionCtx.waitUntil(work); } catch { /* No execution context outside Workers; the promise still runs. */ }
  }

  // Liveness only; it does not prove Neon, Catalog or Queues are reachable.
  app.get('/health', c => c.json({ service: 'order', status: 'ok' }));

  app.post('/orders', bodyLimit({ maxSize: 64 * 1024, onError: c => c.json(error('BODY_TOO_LARGE', 'Body melebihi 64 KiB', c.get('correlationId')), 413) }), async c => {
    const correlationId = c.get('correlationId');
    const identity = await authenticate(c);
    if (identity.role !== 'buyer') throw new OrderError(403, 'FORBIDDEN', 'Hanya buyer yang dapat membuat order');
    const key = c.req.header('Idempotency-Key');
    if (!key || !uuid.test(key)) throw new OrderError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key berupa UUID wajib diisi');
    if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new OrderError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Gunakan application/json');
    let body: unknown;
    try { body = await c.req.json(); } catch { throw new OrderError(400, 'BAD_REQUEST', 'Body bukan JSON yang valid'); }
    const items = parseItems(body);
    const catalog = dependencies.catalog || bindingCatalog(c.env);
    const hash = await requestHash(items);
    return withOrders(c.env, async orders => {
      const created = (order: OrderRecord, replayed: boolean) => {
        c.header('Location', `/orders/${order.id}`);
        if (replayed) c.header('Idempotent-Replayed', 'true');
        return c.json(present(order, identity), 201);
      };
      const claim = await orders.claim(identity.sub, key, hash);
      if (claim.kind === 'conflict') throw new OrderError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key sudah dipakai untuk body lain');
      if (claim.kind === 'busy') throw new OrderError(409, 'REQUEST_IN_PROGRESS', 'Request dengan key ini masih diproses; ulangi beberapa saat lagi');
      if (claim.kind === 'replay') {
        const order = await orders.get(claim.orderId);
        if (!order) throw new Error('IDEMPOTENT_ORDER_MISSING');
        return created(order, true);
      }
      let result;
      try { result = await catalog.reserve(claim.orderId, items, correlationId); }
      catch (failure) {
        // The reservation may exist; keep the orderId so a retry replays it instead of reserving twice.
        await orders.unlock(identity.sub, key);
        if (failure instanceof CatalogUnavailable) throw new OrderError(503, 'CATALOG_UNAVAILABLE', 'Catalog tidak dapat dihubungi; ulangi dengan Idempotency-Key yang sama');
        throw failure;
      }
      if (!result.ok) {
        await orders.forget(identity.sub, key);
        if (result.status === 409 && result.code === 'STOCK_CONFLICT') throw new OrderError(409, 'STOCK_CONFLICT', 'Stok tidak cukup');
        if (result.status === 400 && ['PRODUCT_NOT_FOUND', 'MULTIPLE_SHOPS', 'BAD_REQUEST'].includes(result.code)) throw new OrderError(400, result.code, 'Item order ditolak Catalog');
        throw new Error('UNEXPECTED_CATALOG_REJECTION');
      }
      const { reservation } = result;
      if (reservation.status !== 'ACTIVE' || Date.parse(reservation.expiresAt) <= Date.now()) {
        // A late retry found an old reservation that can no longer be paid; start over on the next attempt.
        await catalog.release(reservation.reservationId, reservation.orderId, correlationId).catch(() => {});
        await orders.forget(identity.sub, key);
        throw new OrderError(503, 'CATALOG_UNAVAILABLE', 'Reservasi sebelumnya sudah berakhir; ulangi checkout');
      }
      let order: OrderRecord;
      try { order = await orders.create(identity.sub, key, reservation, correlationId); }
      catch (failure) {
        // Compensate (ADR-0006). If release also fails, Catalog's expiry job frees the stock after commitDeadline.
        const released = await catalog.release(reservation.reservationId, reservation.orderId, correlationId).then(result => result.ok, () => false);
        await (released ? orders.forget(identity.sub, key) : orders.unlock(identity.sub, key)).catch(() => {});
        throw failure;
      }
      publish(c, order.id);
      return created(order, false);
    });
  });

  app.get('/orders', async c => {
    const identity = await authenticate(c);
    if (identity.role !== 'buyer' && identity.role !== 'seller') throw new OrderError(403, 'FORBIDDEN', 'Role tidak diizinkan');
    const status = c.req.query('status'), limitText = c.req.query('limit'), cursor = c.req.query('cursor');
    if (status !== undefined && !orderStatuses.includes(status as OrderStatus)) throw new OrderError(400, 'BAD_REQUEST', 'Status tidak valid');
    const limit = limitText === undefined ? 20 : Number(limitText);
    if (!/^\d+$/.test(limitText ?? '20') || limit < 1 || limit > 50) throw new OrderError(400, 'BAD_REQUEST', 'Limit harus 1 sampai 50');
    if (cursor !== undefined && cursor.length > 512) throw new OrderError(400, 'BAD_REQUEST', 'Cursor tidak valid');
    const after = cursor === undefined ? undefined : parseCursor(cursor);
    const owner = { column: identity.role === 'buyer' ? 'buyer_id' as const : 'seller_id' as const, id: identity.sub };
    const page = await withOrders(c.env, orders => orders.list(owner, { status: status as OrderStatus | undefined, limit, after }));
    return c.json({
      nodes: page.orders.map(order => present(order, identity)),
      pageInfo: { hasNextPage: page.nextCursor !== null, nextCursor: page.nextCursor && encodeCursor(page.nextCursor) },
    });
  });

  app.get('/orders/:orderId', async c => {
    const identity = await authenticate(c);
    const id = c.req.param('orderId');
    // Unknown, malformed and other users' orders look the same to the caller.
    const order = uuid.test(id) ? await withOrders(c.env, orders => orders.get(id)) : undefined;
    if (!visibleTo(order, identity)) throw new OrderError(404, 'NOT_FOUND', 'Order tidak ditemukan');
    return c.json(present(order, identity));
  });

  // Status actions (FR-ORD-06/09/10). Repeating an action on an order already in the target status returns 200.
  const actions = {
    cancel: { role: 'buyer', from: 'PENDING_PAYMENT', to: 'CANCELLED' },
    ship: { role: 'seller', from: 'PAID', to: 'SHIPPED' },
    complete: { role: 'buyer', from: 'SHIPPED', to: 'COMPLETED' },
  } as const;
  for (const [action, rule] of Object.entries(actions) as [keyof typeof actions, (typeof actions)[keyof typeof actions]][]) {
    app.post(`/orders/:orderId/${action}`, async c => {
      const correlationId = c.get('correlationId');
      const identity = await authenticate(c);
      const id = c.req.param('orderId');
      return withOrders(c.env, async orders => {
        const order = uuid.test(id) ? await orders.get(id) : undefined;
        if (!visibleTo(order, identity)) throw new OrderError(404, 'NOT_FOUND', 'Order tidak ditemukan');
        if (identity.role !== rule.role) throw new OrderError(403, 'FORBIDDEN', 'Role tidak diizinkan untuk aksi ini');
        const invalid = () => new OrderError(409, 'INVALID_TRANSITION', `Order berstatus ${order.status} tidak dapat di-${action}`);
        const answer = async () => {
          const current = (await orders.get(id))!;
          if (current.status !== rule.to) throw invalid();
          return c.json(present(current, identity));
        };
        if (order.status === rule.to) return c.json(present(order, identity));
        if (order.status !== rule.from) throw invalid();
        if (action === 'ship') { await orders.ship(id); return answer(); }
        if (action === 'complete') { await orders.complete(id); return answer(); }
        const catalog = dependencies.catalog || bindingCatalog(c.env);
        let outcome;
        try { outcome = await endPending(orders, catalog, order, 'BUYER_CANCELLED', correlationId); }
        catch (failure) {
          if (failure instanceof CatalogUnavailable) throw new OrderError(503, 'CATALOG_UNAVAILABLE', 'Catalog tidak dapat dihubungi; status order tidak berubah');
          throw failure;
        }
        // Payment already took the stock; the order continues to PAID through the payment event.
        if (outcome === 'committed') throw new OrderError(409, 'INVALID_TRANSITION', 'Pembayaran sudah diterima; order tidak dapat dibatalkan');
        if (outcome === 'done') publish(c, id);
        return answer();
      });
    });
  }

  app.notFound(c => c.json(error('NOT_FOUND', 'Route tidak ditemukan', c.get('correlationId')), 404));
  app.onError((err, c) => {
    if (err instanceof OrderError) return c.json(error(err.code, err.message, c.get('correlationId')), err.status);
    return c.json(error('INTERNAL_SERVER_ERROR', 'Kesalahan internal', c.get('correlationId')), 500);
  });
  return app;
}

// Queue consumer for payment-events. Every message gets an explicit ack or retry: Queues acks unmarked
// messages when the handler returns (ADR-0006).
export async function consumePaymentEvents(batch: MessageBatch<unknown>, env: OrderEnv, dependencies: OrderDependencies = {}) {
  const catalog = dependencies.catalog || bindingCatalog(env);
  for (const message of batch.messages) {
    const parsed = parsePaymentEvent(message.body);
    if (!parsed.ok) {
      // Not retryable: a malformed event stays malformed. Logged without its body.
      console.error(JSON.stringify({ level: 'error', consumer: consumerName, messageId: message.id, error: parsed.error }));
      message.ack();
      continue;
    }
    try {
      const result = await withDatabase(env, dependencies.database, orders => handlePaymentEvent(orders, catalog, parsed.event));
      if (result === 'ack') message.ack(); else message.retry();
    } catch (failure) {
      console.error(JSON.stringify({ level: 'error', consumer: consumerName, eventId: parsed.event.eventId, error: (failure as Error).message }));
      message.retry();
    }
  }
}

export async function runScheduled(env: OrderEnv, dependencies: OrderDependencies = {}) {
  const catalog = dependencies.catalog || bindingCatalog(env);
  const result = await withDatabase(env, dependencies.database, orders => runJobs(orders, catalog, dependencies.queue || env.ORDER_EVENTS));
  console.log(JSON.stringify({ level: 'info', job: 'order-cron', ...result }));
  return result;
}

const app = createOrderApp();
export default {
  fetch: app.fetch,
  queue: (batch: MessageBatch<unknown>, env: OrderEnv) => consumePaymentEvents(batch, env),
  scheduled: (_controller: ScheduledController, env: OrderEnv, ctx: ExecutionContext) => { ctx.waitUntil(runScheduled(env)); },
};
