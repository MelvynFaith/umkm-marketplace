import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { servicePage, servicePageCsp } from '../../../packages/service-page.js';
import DataLoader from 'dataloader';
import { createSchema, createYoga } from 'graphql-yoga';
import { GraphQLError, Kind, parse, validate, valueFromASTUntyped, type DocumentNode, type SelectionSetNode } from 'graphql';
import { hasScope, matchesSecret, verifyToken, type Identity } from '../../../packages/security/src/index.js';
import { createStore } from './store.js';
import { typeDefs } from './schema.js';
import type { CatalogEnv, CatalogStore, Product, ProductChanges, ProductFilter, Shop } from './types.js';

interface Context {
  identity?: Identity;
  store: CatalogStore;
  shops: DataLoader<string, Shop | null>;
  correlationId: string;
}
interface Variables { correlationId: string }
const fail = (code: string, message: string): never => { throw new GraphQLError(message, { extensions: { code } }); };
const integer = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 2147483647;
const cursor = (id: string) => btoa(id).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
function readCursor(after?: string): string {
  if (!after) return '';
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(after)) return fail('BAD_USER_INPUT', 'Cursor tidak valid');
  try { return atob(after.replaceAll('-', '+').replaceAll('_', '/')); }
  catch { return fail('BAD_USER_INPUT', 'Cursor tidak valid'); }
}
function productFields() {
  return {
    currency: () => 'IDR',
    available: (p: Product) => p.onHand - p.reserved,
    shop: (p: Product, _args: unknown, context: Context) => context.shops.load(p.shopId),
  };
}
const schema = createSchema<Context>({
  typeDefs,
  resolvers: {
    Product: { __resolveType: (p: Product) => p.category === 'FOOD' ? 'FoodProduct' : 'ClothingProduct' },
    FoodProduct: productFields(), ClothingProduct: productFields(),
    Query: {
      async myProducts(_parent, { first = 20, after }: { first?: number; after?: string }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        if (!Number.isInteger(first) || first < 1 || first > 50) return fail('BAD_USER_INPUT', 'first harus 1 sampai 50');
        const records = await ctx.store.list({}, first + 1, readCursor(after), ctx.identity.sub);
        const nodes = records.slice(0, first);
        return { nodes, pageInfo: { hasNextPage: records.length > first, endCursor: nodes.length ? cursor(nodes.at(-1)!.id) : null } };
      },
      async products(_parent, { filter = {}, first = 20, after }: { filter?: ProductFilter; first?: number; after?: string }, ctx) {
        if (!Number.isInteger(first) || first < 1 || first > 50) return fail('BAD_USER_INPUT', 'first harus 1 sampai 50');
        if (filter === null || (filter.minPrice !== undefined && !integer(filter.minPrice)) || (filter.maxPrice !== undefined && !integer(filter.maxPrice)) ||
          (filter.minPrice !== undefined && filter.maxPrice !== undefined && filter.minPrice > filter.maxPrice)) return fail('BAD_USER_INPUT', 'Filter harga tidak valid');
        const records = await ctx.store.list(filter, first + 1, readCursor(after));
        const nodes = records.slice(0, first);
        return { nodes, pageInfo: { hasNextPage: records.length > first, endCursor: nodes.length ? cursor(nodes.at(-1)!.id) : null } };
      },
      product: (_parent, { id }: { id: string }, ctx) => ctx.store.get(id),
      shop: (_parent, { id }: { id: string }, ctx) => ctx.shops.load(id),
    },
    Mutation: {
      async createShop(_parent, { input }: { input: { name: string } }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        const name = input.name.trim();
        if (!name || name.length > 120) return fail('BAD_USER_INPUT', 'Nama toko harus 1 sampai 120 karakter');
        const shop = await ctx.store.createShop(crypto.randomUUID(), name, ctx.identity.sub);
        if (!shop) return fail('CONFLICT', 'Seller sudah memiliki toko');
        return shop;
      },
      async updateProduct(_parent, { input }: { input: { id: string } & ProductChanges }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        const product = await ctx.store.get(input.id);
        const shop = product && await ctx.shops.load(product.shopId);
        if (!product || shop?.ownerUserId !== ctx.identity.sub) return fail('FORBIDDEN', 'Akses ditolak');
        const { id, ...changes } = input;
        if (!Object.keys(changes).length || Object.values(changes).some(value => value === null)) return fail('BAD_USER_INPUT', 'Isi setidaknya satu perubahan non-null');
        if (changes.name !== undefined) {
          if (!changes.name.trim() || changes.name.length > 120) return fail('BAD_USER_INPUT', 'Nama produk tidak valid');
          changes.name = changes.name.trim();
        }
        if ((changes.price !== undefined && !integer(changes.price)) || (changes.onHand !== undefined && !integer(changes.onHand))) return fail('BAD_USER_INPUT', 'Harga dan stok harus integer nonnegatif');
        if (changes.onHand !== undefined && changes.onHand < product.reserved) return fail('STOCK_CONFLICT', 'Stok tidak boleh kurang dari reserved');
        if (changes.expiryDate !== undefined && (product.category !== 'FOOD' || !/^\d{4}-\d{2}-\d{2}$/.test(changes.expiryDate) ||
          changes.expiryDate.startsWith('0000-') ||
          !Number.isFinite(Date.parse(changes.expiryDate)) || new Date(changes.expiryDate).toISOString().slice(0, 10) !== changes.expiryDate)) return fail('BAD_USER_INPUT', 'expiryDate hanya untuk makanan dan harus tanggal valid');
        if (changes.size !== undefined && (product.category !== 'CLOTHING' || !changes.size.trim() || changes.size.length > 20)) return fail('BAD_USER_INPUT', 'size hanya untuk pakaian dan maksimal 20 karakter');
        const updated = await ctx.store.update(id, ctx.identity.sub, changes);
        if (!updated) return fail('STOCK_CONFLICT', 'Produk berubah; ulangi permintaan');
        return updated;
      },
    },
  },
});

function checkBudget(document: DocumentNode, variables: Record<string, unknown>): boolean {
  const fragments = new Map(document.definitions.filter(d => d.kind === Kind.FRAGMENT_DEFINITION).map(d => [d.name.value, d]));
  let visited = 0, cost = 0;
  let classificationVisits = 0;
  function isIntrospection(set: SelectionSetNode, depth = 0): boolean {
    if (++classificationVisits > 4000 || depth > 32) return false;
    return set.selections.every(s => s.kind === Kind.FRAGMENT_SPREAD ? isIntrospection(fragments.get(s.name.value)!.selectionSet, depth + 1) :
      s.kind === Kind.INLINE_FRAGMENT ? isIntrospection(s.selectionSet, depth + 1) : ['__schema', '__type', '__typename'].includes(s.name.value));
  }
  function walk(set: SelectionSetNode | undefined, depth: number, multiplier: number, introspection: boolean): boolean {
    if (!set) return true;
    if (depth > (introspection ? 32 : 8)) return false;
    for (const selection of set.selections) {
      if (++visited > 4000) return false;
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        if (!walk(fragments.get(selection.name.value)!.selectionSet, depth, multiplier, introspection)) return false;
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        if (!walk(selection.selectionSet, depth, multiplier, introspection)) return false;
      } else {
        cost += multiplier;
        if (cost > (introspection ? 10000 : 1000)) return false;
        const first = selection.arguments?.find(arg => arg.name.value === 'first');
        const pageSize = first ? valueFromASTUntyped(first.value, variables) : 20;
        const childMultiplier = ['products', 'myProducts'].includes(selection.name.value) ? multiplier * (Number.isInteger(pageSize) ? Math.min(Math.max(Number(pageSize), 1), 50) : 50) : multiplier;
        if (!walk(selection.selectionSet, depth + 1, childMultiplier, introspection)) return false;
      }
    }
    return true;
  }
  // Standard validation runs first, so fragment cycles and unresolved fragments are already rejected.
  return document.definitions.filter(d => d.kind === Kind.OPERATION_DEFINITION).every(d => walk(d.selectionSet, 1, 1, d.operation === 'query' && isIntrospection(d.selectionSet)));
}

async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 65536) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(buffer);
}

export function createCatalogApp(options: { store?: CatalogStore } = {}) {
  const app = new Hono<{ Bindings: CatalogEnv; Variables: Variables }>();
  let developmentStore: CatalogStore | undefined;
  const yoga = createYoga<Context>({ schema, graphqlEndpoint: '/graphql', graphiql: false, logging: false,
    maskedErrors: { errorMessage: 'Kesalahan internal' },
    plugins: [{ onResultProcess({ result, serverContext }) {
      if (!('errors' in result) || !result.errors) return;
      const correlationId = (serverContext as typeof serverContext & Partial<Context>).correlationId;
      for (const error of result.errors) Object.assign(error.extensions, { correlationId });
    } }],
  });
  app.use('*', async (c, next) => {
    const provided = c.req.header('X-Correlation-ID');
    c.set('correlationId', provided && /^[a-f\d-]{36}$/i.test(provided) ? provided : crypto.randomUUID());
    await next();
    c.header('X-Correlation-ID', c.get('correlationId'));
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-store');
  });
  app.use('*', cors({ origin: (origin, c) => {
    const allowed = ['https://studio.apollographql.com', ...(c.env.ALLOWED_ORIGINS || '').split(',').map((s: string) => s.trim()).filter(Boolean)];
    return allowed.includes(origin) ? origin : undefined;
  }, allowMethods: ['POST', 'PATCH', 'GET', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Correlation-ID'] }));
  const error = (code: string, message: string, id: string) => ({ error: { code, message, correlationId: id } });
  function storeFor(env: CatalogEnv): CatalogStore {
    if (options.store) return options.store;
    if (env.CATALOG_STORAGE === 'memory' && env.APP_ENV !== 'production') return developmentStore ??= createStore(env);
    return createStore(env);
  }
  app.on('GET', ['/', '/graphql'], c => {
    c.header('Content-Security-Policy', servicePageCsp);
    return c.html(servicePage('catalog', c.env));
  });
  app.get('/health', c => c.json({ service: 'catalog', status: 'ok', storage: c.env.CATALOG_STORAGE }));
  app.post('/graphql', async c => {
    const id = c.get('correlationId');
    let identity: Identity | undefined;
    const supplied = c.req.header('Authorization');
    if (supplied !== undefined) {
      const token = /^Bearer ([^\s]+)$/i.exec(supplied)?.[1];
      try { if (!token) throw new Error(); identity = await verifyToken(token, c.env); }
      catch { return c.json(error('UNAUTHENTICATED', 'Token tidak valid atau kedaluwarsa', id), 401); }
    }
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) return c.json(error('BAD_REQUEST', 'Gunakan application/json', id), 415);
    const text = await readBody(c.req.raw);
    if (text === null) return c.json(error('BODY_TOO_LARGE', 'Body maksimal 64 KiB', id), 413);
    let payload: { query: string; variables?: Record<string, unknown>; operationName?: string };
    let document: DocumentNode;
    try {
      payload = JSON.parse(text);
      if (!payload || typeof payload.query !== 'string' || payload.query.length > 16000 ||
        (payload.variables != null && (typeof payload.variables !== 'object' || Array.isArray(payload.variables))) ||
        (payload.operationName != null && typeof payload.operationName !== 'string')) throw new Error();
      document = parse(payload.query, { maxTokens: 4096 });
    } catch { return c.json(error('BAD_REQUEST', 'Body atau sintaks GraphQL tidak valid', id), 400); }
    const validation = validate(schema, document, undefined, { maxErrors: 20 });
    if (validation.length) return c.json({ errors: validation.map(e => ({ message: e.message, extensions: { code: 'GRAPHQL_VALIDATION_FAILED', correlationId: id } })) }, 400);
    if (!checkBudget(document, payload.variables || {})) return c.json(error('QUERY_TOO_COMPLEX', 'Query melebihi batas kedalaman atau biaya', id), 400);
    const store = storeFor(c.env);
    try {
      const shops = new DataLoader<string, Shop | null>(async ids => {
        const records = await store.shops(ids);
        return ids.map(id => records.find(shop => shop.id === id) || null);
      });
      const request = new Request(c.req.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text });
      return await yoga.fetch(request, { identity, store, shops, correlationId: id });
    } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
  });
  app.patch('/partner/products/:id/stock', async c => {
    const correlationId = c.get('correlationId');
    let keys: { hash: string; shopId: string; scope: string; expiresAt: string; revoked?: boolean }[];
    try { keys = JSON.parse(c.env.PARTNER_KEYS_JSON || '[]'); if (!Array.isArray(keys)) throw new Error(); }
    catch { return c.json(error('CONFIGURATION_ERROR', 'Konfigurasi partner tidak tersedia', correlationId), 503); }
    let selected: (typeof keys)[number] | undefined;
    for (const key of keys) if (await matchesSecret(c.req.header('X-API-Key') || '', key.hash)) { selected = key; break; }
    if (!selected || selected.revoked || selected.scope !== 'write:stock' || !selected.shopId ||
      !Number.isFinite(Date.parse(selected.expiresAt)) || Date.now() >= Date.parse(selected.expiresAt)) return c.json(error('UNAUTHENTICATED', 'API key tidak valid atau kedaluwarsa', correlationId), 401);
    const text = await readBody(c.req.raw);
    if (text === null) return c.json(error('BODY_TOO_LARGE', 'Body maksimal 64 KiB', correlationId), 413);
    let body: { onHand: number };
    try { body = JSON.parse(text); if (!body || Object.keys(body).length !== 1 || !integer(body.onHand)) throw new Error(); }
    catch { return c.json(error('BAD_REQUEST', 'Body hanya boleh berisi onHand integer nonnegatif', correlationId), 400); }
    const store = storeFor(c.env);
    try {
      const product = await store.get(c.req.param('id'));
      if (!product || product.shopId !== selected.shopId) return c.json(error('FORBIDDEN', 'Produk tidak dapat diakses partner ini', correlationId), 403);
      if (body.onHand < product.reserved) return c.json(error('STOCK_CONFLICT', 'Stok tidak boleh kurang dari reserved', correlationId), 409);
      const updated = await store.updateStock(product.id, selected.shopId, body.onHand);
      if (!updated) return c.json(error('STOCK_CONFLICT', 'Stok berubah; ulangi permintaan', correlationId), 409);
      return c.json({ id: updated.id, onHand: updated.onHand, reserved: updated.reserved, available: updated.onHand - updated.reserved });
    } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
  });
  app.notFound(c => c.json(error('NOT_FOUND', 'Route tidak ditemukan', c.get('correlationId')), 404));
  app.onError((_err, c) => c.json(error('INTERNAL_SERVER_ERROR', 'Kesalahan internal', c.get('correlationId')), 500));
  return app;
}

export default createCatalogApp();
