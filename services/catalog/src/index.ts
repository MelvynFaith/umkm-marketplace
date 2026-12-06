import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { servicePage, servicePageCsp } from '../../../packages/service-page.js';
import DataLoader from 'dataloader';
import { createSchema, createYoga } from 'graphql-yoga';
import { GraphQLError, Kind, parse, validate, valueFromASTUntyped, type DocumentNode, type SelectionSetNode } from 'graphql';
import { hasScope, hashSecret, matchesSecret, verifyToken, type Identity } from '../../../packages/security/src/index.js';
import { createStore } from './store.js';
import { typeDefs } from './schema.js';
import type {
  CatalogEnv, CatalogStore, Product, ProductChanges, ProductFilter, ProductImageContentType, RequestedReservationItem, Shop,
} from './types.js';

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
function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-') &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
const catalogImagePath = /^\/catalog\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxImageBytes = 2 * 1024 * 1024;
const maxMultipartBytes = maxImageBytes + 16384;
function isAllowedImageType(value: string): value is ProductImageContentType {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp';
}
function matchesImageSignature(contentType: ProductImageContentType, bytes: Uint8Array): boolean {
  if (contentType === 'image/png') {
    return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (contentType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}
function normalizeImageUrl(value: string): string {
  const trimmed = value.trim();
  if (catalogImagePath.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch { /* Invalid URL. */ }
  return fail('BAD_USER_INPUT', 'URL foto produk harus berupa tautan https:// atau path foto katalog yang valid');
}
const partnerKeyLifetime = 90 * 24 * 60 * 60 * 1000;
function validPartnerKeyExpiry(value: string): boolean {
  const expiresAt = Date.parse(value);
  const now = Date.now();
  return Number.isFinite(expiresAt) && new Date(expiresAt).toISOString() === value &&
    expiresAt > now && expiresAt <= now + partnerKeyLifetime;
}
function newPartnerKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `umkm_partner_${[...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
const schema = createSchema<Context>({
  typeDefs,
  resolvers: {
    Product: { __resolveType: (p: Product) => p.category === 'FOOD' ? 'FoodProduct' : 'ClothingProduct' },
    FoodProduct: productFields(), ClothingProduct: productFields(),
    Query: {
      async myShop(_parent, _args, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        return ctx.store.shopByOwner(ctx.identity.sub);
      },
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
      async updateMyShop(_parent, { input }: { input: { name: string } }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        const name = input.name.trim();
        if (!name || name.length > 120) return fail('BAD_USER_INPUT', 'Nama toko harus 1 sampai 120 karakter');
        const shop = await ctx.store.updateShopByOwner(ctx.identity.sub, name);
        if (!shop) return fail('NOT_FOUND', 'Toko tidak ditemukan');
        return shop;
      },
      async createProduct(_parent, { input }: { input: {
        shopId: string; category: Product['category']; name: string; price: number; onHand: number;
        expiryDate?: string | null; size?: string | null; imageUrl?: string | null;
      } }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        const name = input.name.trim();
        if (!name || name.length > 120 || !integer(input.price) || !integer(input.onHand)) {
          return fail('BAD_USER_INPUT', 'Nama, harga, atau stok produk tidak valid');
        }
        let expiryDate: string | undefined;
        let size: string | undefined;
        const imageUrl = input.imageUrl?.trim() ? normalizeImageUrl(input.imageUrl) : undefined;
        if (input.category === 'FOOD') {
          if (typeof input.expiryDate !== 'string' || !validDate(input.expiryDate) || input.size !== undefined) {
            return fail('BAD_USER_INPUT', 'Produk FOOD memerlukan expiryDate dan tidak boleh memiliki size');
          }
          expiryDate = input.expiryDate;
        } else {
          if (input.expiryDate !== undefined || typeof input.size !== 'string' || !input.size.trim() || input.size.length > 20) {
            return fail('BAD_USER_INPUT', 'Produk CLOTHING memerlukan size maksimal 20 karakter dan tidak boleh memiliki expiryDate');
          }
          size = input.size.trim();
        }
        const product = await ctx.store.createProduct(crypto.randomUUID(), ctx.identity.sub, {
          shopId: input.shopId, category: input.category, name, price: input.price, onHand: input.onHand, expiryDate, size, imageUrl,
        });
        if (!product) return fail('FORBIDDEN', 'Toko tidak dapat diakses');
        return product;
      },
      async deleteProduct(_parent, { id }: { id: string }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'seller' || !hasScope(ctx.identity, 'write:catalog')) return fail('FORBIDDEN', 'Akses ditolak');
        const result = await ctx.store.deleteProduct(id, ctx.identity.sub);
        if (result === 'forbidden') return fail('FORBIDDEN', 'Produk tidak dapat diakses');
        if (result === 'active-reservation') return fail('RESERVATION_CONFLICT', 'Produk memiliki reservasi aktif');
        return true;
      },
      async issuePartnerKey(_parent, { input }: { input: { shopId: string; scope: string; expiresAt: string } }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'admin') return fail('FORBIDDEN', 'Akses ditolak');
        if (input.scope !== 'write:stock' || !validPartnerKeyExpiry(input.expiresAt)) {
          return fail('BAD_USER_INPUT', 'Scope atau masa berlaku API key tidak valid');
        }
        const key = newPartnerKey();
        const metadata = await ctx.store.issuePartnerKey({
          id: crypto.randomUUID(), hash: await hashSecret(key), shopId: input.shopId,
          scope: input.scope, expiresAt: input.expiresAt, revokedAt: null,
        });
        if (!metadata) return fail('NOT_FOUND', 'Toko tidak ditemukan');
        return { ...metadata, key };
      },
      async rotatePartnerKey(_parent, { id, expiresAt }: { id: string; expiresAt: string }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'admin') return fail('FORBIDDEN', 'Akses ditolak');
        if (!validPartnerKeyExpiry(expiresAt)) return fail('BAD_USER_INPUT', 'Masa berlaku API key tidak valid');
        const key = newPartnerKey();
        const metadata = await ctx.store.rotatePartnerKey(id, crypto.randomUUID(), await hashSecret(key), expiresAt);
        if (!metadata) return fail('NOT_FOUND', 'API key tidak ditemukan atau sudah dicabut');
        return { ...metadata, key };
      },
      async revokePartnerKey(_parent, { id }: { id: string }, ctx) {
        if (!ctx.identity) return fail('UNAUTHENTICATED', 'Login diperlukan');
        if (ctx.identity.role !== 'admin') return fail('FORBIDDEN', 'Akses ditolak');
        if (!await ctx.store.revokePartnerKey(id)) return fail('NOT_FOUND', 'API key tidak ditemukan');
        return true;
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
        if (changes.expiryDate !== undefined && (product.category !== 'FOOD' || !validDate(changes.expiryDate))) return fail('BAD_USER_INPUT', 'expiryDate hanya untuk makanan dan harus tanggal valid');
        if (changes.size !== undefined) {
          if (product.category !== 'CLOTHING') return fail('BAD_USER_INPUT', 'size hanya untuk pakaian dan maksimal 20 karakter');
          changes.size = changes.size.trim();
          if (!changes.size || changes.size.length > 20) return fail('BAD_USER_INPUT', 'size hanya untuk pakaian dan maksimal 20 karakter');
        }
        if (changes.imageUrl !== undefined) {
          changes.imageUrl = changes.imageUrl && changes.imageUrl.trim() ? normalizeImageUrl(changes.imageUrl) : null;
        }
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

async function readBytes(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > limit) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  return buffer;
}
async function readBody(request: Request): Promise<string | null> {
  const bytes = await readBytes(request, 65536);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function parseReserveRequest(value: unknown): { orderId: string; items: RequestedReservationItem[] } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).sort().join(',') !== 'items,orderId' || typeof body.orderId !== 'string' ||
    !uuid.test(body.orderId) || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) return null;
  const quantities = new Map<string, number>();
  for (const value of body.items) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    if (Object.keys(item).sort().join(',') !== 'productId,quantity' || typeof item.productId !== 'string' ||
      !item.productId.trim() || item.productId.length > 100 || item.productId !== item.productId.trim() ||
      !Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100) return null;
    const quantity = (quantities.get(item.productId) || 0) + Number(item.quantity);
    if (quantity > 100) return null;
    quantities.set(item.productId, quantity);
  }
  return {
    orderId: body.orderId,
    items: [...quantities].map(([productId, quantity]) => ({ productId, quantity })).sort((a, b) => a.productId.localeCompare(b.productId)),
  };
}
function parseReservationAction(value: unknown): { orderId: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === 1 && Object.keys(body)[0] === 'orderId' &&
    typeof body.orderId === 'string' && uuid.test(body.orderId) ? { orderId: body.orderId } : null;
}

async function authorizeService(request: Request, env: CatalogEnv, scope: string): Promise<'UNAUTHENTICATED' | 'FORBIDDEN' | null> {
  const authorization = request.headers.get('Authorization');
  const token = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return 'UNAUTHENTICATED';
  let identity: Identity;
  try { identity = await verifyToken(token, { ...env, JWT_AUDIENCE: 'umkm-api' }); }
  catch { return 'UNAUTHENTICATED'; }
  return identity.role === 'service' && hasScope(identity, scope) ? null : 'FORBIDDEN';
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
    const startedAt = Date.now();
    try {
      await next();
    } finally {
      c.header('X-Correlation-ID', c.get('correlationId'));
      c.header('X-Content-Type-Options', 'nosniff');
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
      console.log(JSON.stringify({
        event: 'http.request',
        service: 'catalog',
        correlationId: c.get('correlationId'),
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        status: c.res.status,
        durationMs: Date.now() - startedAt,
      }));
    }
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
  app.post('/images', async c => {
    const correlationId = c.get('correlationId');
    const supplied = c.req.header('Authorization');
    const token = supplied ? /^Bearer ([^\s]+)$/i.exec(supplied)?.[1] : undefined;
    let identity: Identity;
    try {
      if (!token) throw new Error();
      identity = await verifyToken(token, c.env);
    } catch { return c.json(error('UNAUTHENTICATED', 'Token tidak valid atau kedaluwarsa', correlationId), 401); }
    if (identity.role !== 'seller' || !hasScope(identity, 'write:catalog')) {
      return c.json(error('FORBIDDEN', 'Akses ditolak', correlationId), 403);
    }
    const rawContentType = c.req.header('Content-Type') || '';
    const baseMime = rawContentType.split(';')[0]!.trim().toLowerCase();
    let contentType: ProductImageContentType;
    let bytes: Uint8Array;
    if (isAllowedImageType(baseMime)) {
      const rawBytes = await readBytes(c.req.raw, maxImageBytes);
      if (rawBytes === null) return c.json(error('BODY_TOO_LARGE', 'Ukuran foto maksimal 2 MiB', correlationId), 413);
      contentType = baseMime;
      bytes = rawBytes;
    } else if (baseMime === 'multipart/form-data') {
      const rawBytes = await readBytes(c.req.raw, maxMultipartBytes);
      if (rawBytes === null) return c.json(error('BODY_TOO_LARGE', 'Ukuran foto maksimal 2 MiB', correlationId), 413);
      let file: FormDataEntryValue | null;
      try {
        const form = await new Request(c.req.url, {
          method: 'POST', headers: { 'Content-Type': rawContentType }, body: rawBytes,
        }).formData();
        file = form.get('file');
      } catch {
        return c.json(error('BAD_REQUEST', 'Data unggahan foto tidak valid', correlationId), 400);
      }
      if (!(file instanceof File)) return c.json(error('BAD_REQUEST', 'Field file gambar wajib diisi', correlationId), 400);
      if (!isAllowedImageType(file.type)) return c.json(error('UNSUPPORTED_MEDIA_TYPE', 'Gunakan file JPG, PNG, atau WebP', correlationId), 415);
      if (file.size > maxImageBytes) return c.json(error('BODY_TOO_LARGE', 'Ukuran foto maksimal 2 MiB', correlationId), 413);
      contentType = file.type;
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      return c.json(error('UNSUPPORTED_MEDIA_TYPE', 'Gunakan file JPG, PNG, atau WebP', correlationId), 415);
    }
    if (bytes.byteLength === 0 || !matchesImageSignature(contentType, bytes)) {
      return c.json(error('BAD_REQUEST', 'File gambar tidak valid atau rusak', correlationId), 400);
    }
    const id = crypto.randomUUID();
    const store = storeFor(c.env);
    try {
      await store.saveImage(id, identity.sub, contentType, bytes);
      return c.json({ id, path: `/catalog/images/${id}`, contentType, size: bytes.byteLength }, 201);
    } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
  });
  app.get('/images/:id', async c => {
    const correlationId = c.get('correlationId');
    const id = c.req.param('id');
    if (!uuid.test(id)) return c.json(error('NOT_FOUND', 'Foto tidak ditemukan', correlationId), 404);
    const store = storeFor(c.env);
    try {
      const image = await store.getImage(id);
      if (!image) return c.json(error('NOT_FOUND', 'Foto tidak ditemukan', correlationId), 404);
      return new Response(new Uint8Array(image.data), {
        status: 200,
        headers: {
          'Content-Type': image.contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
  });
  app.post('/internal/reservations', async c => {
    const correlationId = c.get('correlationId');
    const authorization = await authorizeService(c.req.raw, c.env, 'reserve:stock');
    if (authorization) return c.json(error(authorization, authorization === 'UNAUTHENTICATED' ? 'Token layanan diperlukan' : 'Scope tidak diizinkan', correlationId), authorization === 'UNAUTHENTICATED' ? 401 : 403);
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) return c.json(error('BAD_REQUEST', 'Gunakan application/json', correlationId), 400);
    const text = await readBody(c.req.raw);
    if (text === null) return c.json(error('BODY_TOO_LARGE', 'Body maksimal 64 KiB', correlationId), 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { return c.json(error('BAD_REQUEST', 'Body JSON tidak valid', correlationId), 400); }
    const input = parseReserveRequest(body);
    if (!input) return c.json(error('BAD_REQUEST', 'orderId dan items tidak valid', correlationId), 400);
    const store = storeFor(c.env);
    try {
      const result = await store.reserve(input.orderId, crypto.randomUUID(), input.items, new Date());
      if (result.kind === 'created') return c.json(result.reservation, 201);
      if (result.kind === 'replay') return c.json(result.reservation, 200);
      const errors = {
        'stock-conflict': ['STOCK_CONFLICT', 'Stok tidak mencukupi', 409],
        'reservation-conflict': ['RESERVATION_CONFLICT', 'orderId sudah digunakan untuk item berbeda', 409],
        'product-not-found': ['PRODUCT_NOT_FOUND', 'Produk tidak ditemukan', 400],
        'multiple-shops': ['MULTIPLE_SHOPS', 'Semua item harus berasal dari satu toko', 400],
      } as const;
      const [code, message, status] = errors[result.kind];
      return c.json(error(code, message, correlationId), status);
    } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
  });
  for (const action of ['commit', 'release'] as const) {
    app.post(`/internal/reservations/:reservationId/${action}`, async c => {
      const correlationId = c.get('correlationId');
      const scope = action === 'commit' ? 'commit:stock' : 'release:stock';
      const authorization = await authorizeService(c.req.raw, c.env, scope);
      if (authorization) return c.json(error(authorization, authorization === 'UNAUTHENTICATED' ? 'Token layanan diperlukan' : 'Scope tidak diizinkan', correlationId), authorization === 'UNAUTHENTICATED' ? 401 : 403);
      if (!uuid.test(c.req.param('reservationId'))) return c.json(error('BAD_REQUEST', 'reservationId harus UUID', correlationId), 400);
      if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) return c.json(error('BAD_REQUEST', 'Gunakan application/json', correlationId), 400);
      const text = await readBody(c.req.raw);
      if (text === null) return c.json(error('BODY_TOO_LARGE', 'Body maksimal 64 KiB', correlationId), 413);
      let body: unknown;
      try { body = JSON.parse(text); } catch { return c.json(error('BAD_REQUEST', 'Body JSON tidak valid', correlationId), 400); }
      const input = parseReservationAction(body);
      if (!input) return c.json(error('BAD_REQUEST', 'orderId tidak valid', correlationId), 400);
      const store = storeFor(c.env);
      try {
        const result = await store.actOnReservation(c.req.param('reservationId'), input.orderId, action, new Date());
        if (result.kind === 'success') return c.json(result.reservation, 200);
        const errors = {
          'not-found': ['NOT_FOUND', 'Reservasi tidak ditemukan', 404],
          'order-mismatch': ['NOT_FOUND', 'Reservasi tidak ditemukan', 404],
          released: ['RESERVATION_RELEASED', 'Reservasi sudah dilepas', 409],
          expired: ['RESERVATION_EXPIRED', 'Reservasi sudah kedaluwarsa', 409],
          committed: ['RESERVATION_COMMITTED', 'Reservasi sudah di-commit', 409],
        } as const;
        const [code, message, status] = errors[result.kind];
        return c.json(error(code, message, correlationId), status);
      } finally { if (!options.store && c.env.CATALOG_STORAGE === 'postgres') await store.close(); }
    });
  }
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
    const store = storeFor(c.env);
    try {
      const suppliedKey = c.req.header('X-API-Key') || '';
      const stored = suppliedKey ? await store.findPartnerKeyByHash(await hashSecret(suppliedKey)) : null;
      let selected: { shopId: string; scope: string; expiresAt: string; revoked?: boolean } | undefined =
        stored ? { shopId: stored.shopId, scope: stored.scope, expiresAt: stored.expiresAt, revoked: stored.revokedAt !== null } : undefined;
      if (!selected) {
        for (const key of keys) if (await matchesSecret(suppliedKey, key.hash)) { selected = key; break; }
      }
      if (!selected || selected.revoked || selected.scope !== 'write:stock' || !selected.shopId ||
        !Number.isFinite(Date.parse(selected.expiresAt)) || Date.now() >= Date.parse(selected.expiresAt)) {
        return c.json(error('UNAUTHENTICATED', 'API key tidak valid atau kedaluwarsa', correlationId), 401);
      }
      const text = await readBody(c.req.raw);
      if (text === null) return c.json(error('BODY_TOO_LARGE', 'Body maksimal 64 KiB', correlationId), 413);
      let body: { onHand: number };
      try { body = JSON.parse(text); if (!body || Object.keys(body).length !== 1 || !integer(body.onHand)) throw new Error(); }
      catch { return c.json(error('BAD_REQUEST', 'Body hanya boleh berisi onHand integer nonnegatif', correlationId), 400); }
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

const catalogApp = createCatalogApp();
export default {
  fetch: catalogApp.fetch.bind(catalogApp),
  async scheduled(_controller: ScheduledController, env: CatalogEnv) {
    const store = createStore(env);
    try { await store.expireReservations(new Date()); }
    finally { await store.close(); }
  },
};
