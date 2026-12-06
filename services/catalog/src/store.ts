import { Pool } from '@neondatabase/serverless';
import type {
  CatalogEnv, CatalogStore, DeleteProductResult, Product, ProductChanges, ProductFilter, ProductImageContentType, ProductInput, RequestedReservationItem,
  PartnerKeyMetadata, ReservationActionResult, ReservationItem, ReserveResult, Shop, StockReservation, StoredPartnerKey, StoredProductImage,
} from './types.js';

type Row = Record<string, unknown>;
export interface CatalogQuerySession {
  query<Result extends object = Row>(sql: string, values?: unknown[]): Promise<(Result & Row)[]>;
}
export interface CatalogDatabase extends CatalogQuerySession {
  transaction<Result>(run: (session: CatalogQuerySession) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

type ReserveFailure = Extract<ReserveResult, { kind: 'stock-conflict' | 'reservation-conflict' | 'product-not-found' | 'multiple-shops' }>['kind'];
class ReservationFailure extends Error {
  constructor(readonly kind: ReserveFailure) { super(kind); }
}

const iso = (date: Date) => date.toISOString();
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (typeof value === 'string' && value.startsWith('\\x')) {
    const hex = value.slice(2);
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return bytes;
  }
  throw new Error('Format binary gambar tidak dikenali');
}
const reservationItemKey = (items: RequestedReservationItem[]) => JSON.stringify(
  [...items].sort((a, b) => a.productId.localeCompare(b.productId)).map(({ productId, quantity }) => [productId, quantity]),
);

function snapshot(
  reservation: Omit<StockReservation, 'items' | 'currency'>,
  items: ReservationItem[],
): StockReservation {
  return { ...reservation, items, currency: 'IDR' };
}

async function loadReservation(session: CatalogQuerySession, row: Row): Promise<StockReservation> {
  const items = await session.query<ReservationItem>(`SELECT product_id AS "productId", name,
    unit_price AS "unitPrice", quantity, subtotal FROM catalog_reservation_items
    WHERE reservation_id=$1 ORDER BY product_id`, [row.id as string]);
  return snapshot({
    reservationId: row.id as string,
    orderId: row.order_id as string,
    shopId: row.shop_id as string,
    shopOwnerId: row.shop_owner_id as string,
    status: row.status as StockReservation['status'],
    totalAmount: Number(row.total_amount),
    createdAt: row.created_at as string,
    expiresAt: row.expires_at as string,
    commitDeadline: row.commit_deadline as string,
  }, items);
}

async function loadById(session: CatalogQuerySession, id: string, lock = false): Promise<StockReservation | null> {
  const rows = await session.query(`SELECT id, order_id, shop_id, shop_owner_id, status, total_amount,
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
    to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expires_at,
    to_char(commit_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS commit_deadline
    FROM catalog_reservations WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id]);
  return rows[0] ? loadReservation(session, rows[0]) : null;
}

async function releaseReservationStock(session: CatalogQuerySession, reservation: StockReservation, commit: boolean): Promise<void> {
  for (const item of reservation.items) {
    const updated = await session.query(`UPDATE catalog_products SET
      reserved=reserved-$2${commit ? ', on_hand=on_hand-$2' : ''}
      WHERE id=$1 AND reserved >= $2${commit ? ' AND on_hand >= $2' : ''}
      RETURNING id`, [item.productId, item.quantity]);
    if (!updated.length) throw new Error('Reservation stock invariant violated');
  }
}

export function createPostgresStoreWithDatabase(database: CatalogDatabase): CatalogStore {
  return {
    async createShop(id, name, ownerUserId) {
      return (await database.query<Shop>(`INSERT INTO catalog_shops(id, name, owner_user_id)
        VALUES ($1, $2, $3) ON CONFLICT (owner_user_id) DO NOTHING
        RETURNING id, name, owner_user_id AS "ownerUserId"`, [id, name, ownerUserId]))[0] || null;
    },
    async shopByOwner(ownerUserId) {
      return (await database.query<Shop>(`SELECT id, name, owner_user_id AS "ownerUserId"
        FROM catalog_shops WHERE owner_user_id=$1`, [ownerUserId]))[0] || null;
    },
    async updateShopByOwner(ownerUserId, name) {
      return (await database.query<Shop>(`UPDATE catalog_shops SET name=$2
        WHERE owner_user_id=$1
        RETURNING id, name, owner_user_id AS "ownerUserId"`, [ownerUserId, name]))[0] || null;
    },
    async createProduct(id: string, ownerUserId: string, input: ProductInput) {
      return (await database.query<Product>(`INSERT INTO catalog_products
        (id, shop_id, category, name, price, on_hand, expiry_date, size, image_url)
        SELECT $1, s.id, $4, $5, $6, $7, $8, $9, $10 FROM catalog_shops s
        WHERE s.id=$2 AND s.owner_user_id=$3
        RETURNING id, shop_id AS "shopId", category, name, price, on_hand AS "onHand", reserved,
          to_char(expiry_date, 'YYYY-MM-DD') AS "expiryDate", size, image_url AS "imageUrl"`,
      [id, input.shopId, ownerUserId, input.category, input.name, input.price, input.onHand, input.expiryDate ?? null, input.size ?? null, input.imageUrl ?? null]))[0] || null;
    },
    async deleteProduct(id, ownerUserId): Promise<DeleteProductResult> {
      return database.transaction(async session => {
        const owned = await session.query<{ id: string }>(`SELECT p.id FROM catalog_products p
          JOIN catalog_shops s ON s.id=p.shop_id
          WHERE p.id=$1 AND s.owner_user_id=$2 AND p.deleted_at IS NULL
          FOR UPDATE OF p`, [id, ownerUserId]);
        if (!owned.length) return 'forbidden';
        const active = await session.query<{ has_active_reservation: boolean }>(`SELECT EXISTS (
          SELECT 1 FROM catalog_reservation_items i
          JOIN catalog_reservations r ON r.id=i.reservation_id
          WHERE i.product_id=$1 AND r.status='ACTIVE'
        ) AS has_active_reservation`, [id]);
        if (active[0]?.has_active_reservation) return 'active-reservation';
        const deleted = await session.query<{ id: string }>(`UPDATE catalog_products SET deleted_at=now()
          WHERE id=$1 AND deleted_at IS NULL RETURNING id`, [id]);
        return deleted.length ? 'deleted' : 'forbidden';
      });
    },
    async findPartnerKeyByHash(hash) {
      return (await database.query<StoredPartnerKey>(`SELECT id, key_hash AS hash, shop_id AS "shopId", scope,
        to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt",
        CASE WHEN revoked_at IS NULL THEN NULL ELSE to_char(revoked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS "revokedAt"
        FROM catalog_partner_keys WHERE key_hash=$1`, [hash]))[0] || null;
    },
    async issuePartnerKey(key) {
      return (await database.query<PartnerKeyMetadata>(`INSERT INTO catalog_partner_keys
        (id, key_hash, shop_id, scope, expires_at)
        SELECT $1,$2,s.id,$4,$5 FROM catalog_shops s WHERE s.id=$3
        RETURNING id, shop_id AS "shopId", scope,
          to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt"`,
      [key.id, key.hash, key.shopId, key.scope, key.expiresAt]))[0] || null;
    },
    async rotatePartnerKey(id, keyId, hash, expiresAt) {
      return database.transaction(async session => {
        const revoked = await session.query<{ shopId: string; scope: string }>(`UPDATE catalog_partner_keys
          SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL
          RETURNING shop_id AS "shopId", scope`, [id]);
        const previous = revoked[0];
        if (!previous) return null;
        const issued = await session.query<PartnerKeyMetadata>(`INSERT INTO catalog_partner_keys
          (id, key_hash, shop_id, scope, expires_at) VALUES ($1,$2,$3,$4,$5)
          RETURNING id, shop_id AS "shopId", scope,
            to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt"`,
        [keyId, hash, previous.shopId, previous.scope, expiresAt]);
        if (!issued[0]) throw new Error('Partner key rotation did not create a key');
        return issued[0];
      });
    },
    async revokePartnerKey(id) {
      return (await database.query<{ id: string }>(`UPDATE catalog_partner_keys
        SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 RETURNING id`, [id])).length > 0;
    },
    async list(filter, limit, after, ownerUserId) {
      const values: unknown[] = [after];
      const where = ['p.id > $1', 'p.deleted_at IS NULL'];
      if (ownerUserId !== undefined) {
        values.push(ownerUserId);
        where.push(`EXISTS (SELECT 1 FROM catalog_shops s WHERE s.id=p.shop_id AND s.owner_user_id=$${values.length})`);
      }
      for (const [name, column, operator] of [
        ['category', 'p.category', '='], ['shopId', 'p.shop_id', '='], ['minPrice', 'p.price', '>='], ['maxPrice', 'p.price', '<='],
      ] as const) if (filter[name] !== undefined) {
        values.push(filter[name]); where.push(`${column} ${operator} $${values.length}`);
      }
      values.push(limit);
      return database.query<Product>(`SELECT ${columns} FROM catalog_products p WHERE ${where.join(' AND ')} ORDER BY p.id LIMIT $${values.length}`, values);
    },
    async get(id) {
      return (await database.query<Product>(`SELECT ${columns} FROM catalog_products p WHERE p.id=$1 AND p.deleted_at IS NULL`, [id]))[0] || null;
    },
    async shops(ids) {
      return database.query<Shop>('SELECT id, name, owner_user_id AS "ownerUserId" FROM catalog_shops WHERE id=ANY($1::text[])', [[...ids]]);
    },
    async update(id, ownerUserId, changes) {
      const values: unknown[] = [id, ownerUserId];
      const assignments: string[] = [];
      const fields = { name: 'name', price: 'price', onHand: 'on_hand', expiryDate: 'expiry_date', size: 'size', imageUrl: 'image_url' } as const;
      for (const key of Object.keys(fields) as (keyof ProductChanges)[]) if (changes[key] !== undefined) {
        values.push(changes[key]); assignments.push(`${fields[key]}=$${values.length}`);
      }
      if (!assignments.length) throw new Error('Tidak ada perubahan');
      values.push(changes.onHand ?? null);
      const stockParam = `$${values.length}`;
      return (await database.query<Product>(`UPDATE catalog_products p SET ${assignments.join(', ')}
        FROM catalog_shops s WHERE p.id=$1 AND p.shop_id=s.id AND s.owner_user_id=$2 AND p.deleted_at IS NULL
        AND (${stockParam}::integer IS NULL OR ${stockParam}::integer >= p.reserved) RETURNING ${columns}`, values))[0] || null;
    },
    async updateStock(id, shopId, onHand) {
      return (await database.query<Product>(`UPDATE catalog_products p SET on_hand=$3
        WHERE p.id=$1 AND p.shop_id=$2 AND p.deleted_at IS NULL AND $3>=p.reserved RETURNING ${columns}`, [id, shopId, onHand]))[0] || null;
    },
    async reserve(orderId, reservationId, requestedItems, now) {
      try {
        return await database.transaction(async session => {
          await session.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [orderId]);
          const existingRows = await session.query(`SELECT id FROM catalog_reservations WHERE order_id=$1 FOR UPDATE`, [orderId]);
          if (existingRows[0]) {
            const existing = await loadById(session, existingRows[0].id as string);
            if (!existing) throw new Error('Reservation disappeared while locked');
            const previous = existing.items.map(({ productId, quantity }) => ({ productId, quantity }));
            if (reservationItemKey(previous) !== reservationItemKey(requestedItems)) throw new ReservationFailure('reservation-conflict');
            return { kind: 'replay', reservation: existing };
          }

          const ids = requestedItems.map(item => item.productId);
          const products = await session.query<Product & { shopOwnerId: string }>(`SELECT ${columns},
            s.owner_user_id AS "shopOwnerId" FROM catalog_products p
            JOIN catalog_shops s ON s.id=p.shop_id WHERE p.id=ANY($1::text[]) AND p.deleted_at IS NULL`, [ids]);
          if (products.length !== requestedItems.length) throw new ReservationFailure('product-not-found');
          if (new Set(products.map(product => product.shopId)).size !== 1) throw new ReservationFailure('multiple-shops');
          const byId = new Map(products.map(product => [product.id, product]));
          const items: ReservationItem[] = requestedItems.map(item => {
            const product = byId.get(item.productId);
            if (!product) throw new ReservationFailure('product-not-found');
            return {
              productId: product.id, name: product.name, unitPrice: product.price,
              quantity: item.quantity, subtotal: product.price * item.quantity,
            };
          });
          const totalAmount = items.reduce((total, item) => total + item.subtotal, 0);
          const createdAt = iso(now);
          const expiresAt = iso(new Date(now.getTime() + 15 * 60 * 1000));
          const commitDeadline = iso(new Date(now.getTime() + 25 * 60 * 1000));
          const shop = products[0];
          for (const item of items) {
            const updated = await session.query(`UPDATE catalog_products SET reserved=reserved+$2
              WHERE id=$1 AND deleted_at IS NULL AND on_hand-reserved >= $2 RETURNING id`, [item.productId, item.quantity]);
            if (!updated.length) throw new ReservationFailure('stock-conflict');
          }
          await session.query(`INSERT INTO catalog_reservations
            (id, order_id, shop_id, shop_owner_id, status, total_amount, created_at, expires_at, commit_deadline)
            VALUES ($1,$2,$3,$4,'ACTIVE',$5,$6,$7,$8)`,
          [reservationId, orderId, shop.shopId, shop.shopOwnerId, totalAmount, createdAt, expiresAt, commitDeadline]);
          for (const item of items) {
            await session.query(`INSERT INTO catalog_reservation_items
              (reservation_id, product_id, name, unit_price, quantity, subtotal) VALUES ($1,$2,$3,$4,$5,$6)`,
            [reservationId, item.productId, item.name, item.unitPrice, item.quantity, item.subtotal]);
          }
          return {
            kind: 'created',
            reservation: snapshot({
              reservationId, orderId, shopId: shop.shopId, shopOwnerId: shop.shopOwnerId,
              status: 'ACTIVE', totalAmount, createdAt, expiresAt, commitDeadline,
            }, items),
          };
        });
      } catch (error) {
        if (error instanceof ReservationFailure) return { kind: error.kind };
        throw error;
      }
    },
    async actOnReservation(reservationId, orderId, action, now): Promise<ReservationActionResult> {
      return database.transaction(async session => {
        const reservation = await loadById(session, reservationId, true);
        if (!reservation) return { kind: 'not-found' };
        if (reservation.orderId !== orderId) return { kind: 'order-mismatch' };
        if (action === 'commit') {
          if (reservation.status === 'COMMITTED') return { kind: 'success', reservation };
          if (reservation.status === 'RELEASED') return { kind: 'released' };
          if (reservation.status === 'EXPIRED') return { kind: 'expired' };
          if (now.getTime() > Date.parse(reservation.commitDeadline)) {
            await releaseReservationStock(session, reservation, false);
            const expired = await session.query(`UPDATE catalog_reservations SET status='EXPIRED'
              WHERE id=$1 AND status='ACTIVE' RETURNING id`, [reservationId]);
            if (!expired.length) throw new Error('Reservation state changed while locked');
            return { kind: 'expired' };
          }
          await releaseReservationStock(session, reservation, true);
          const updated = await session.query(`UPDATE catalog_reservations SET status='COMMITTED'
            WHERE id=$1 AND status='ACTIVE' RETURNING id`, [reservationId]);
          if (!updated.length) throw new Error('Reservation state changed while locked');
          return { kind: 'success', reservation: { ...reservation, status: 'COMMITTED' } };
        }
        if (reservation.status === 'COMMITTED') return { kind: 'committed' };
        if (reservation.status === 'RELEASED' || reservation.status === 'EXPIRED') return { kind: 'success', reservation };
        await releaseReservationStock(session, reservation, false);
        const updated = await session.query(`UPDATE catalog_reservations SET status='RELEASED'
          WHERE id=$1 AND status='ACTIVE' RETURNING id`, [reservationId]);
        if (!updated.length) throw new Error('Reservation state changed while locked');
        return { kind: 'success', reservation: { ...reservation, status: 'RELEASED' } };
      });
    },
    async expireReservations(now) {
      return database.transaction(async session => {
        const due = await session.query(`SELECT id FROM catalog_reservations
          WHERE status='ACTIVE' AND commit_deadline < $1
          ORDER BY commit_deadline LIMIT 100 FOR UPDATE SKIP LOCKED`, [iso(now)]);
        for (const row of due) {
          const reservation = await loadById(session, row.id as string);
          if (!reservation) throw new Error('Reservation disappeared while locked');
          await releaseReservationStock(session, reservation, false);
          const updated = await session.query(`UPDATE catalog_reservations SET status='EXPIRED'
            WHERE id=$1 AND status='ACTIVE' RETURNING id`, [reservation.reservationId]);
          if (!updated.length) throw new Error('Reservation state changed while locked');
        }
        return due.length;
      });
    },
    async saveImage(id, ownerUserId, contentType, data) {
      await database.query(`INSERT INTO catalog_product_images (id, owner_user_id, content_type, data)
        VALUES ($1, $2, $3, $4)`, [id, ownerUserId, contentType, data]);
    },
    async getImage(id) {
      const row = (await database.query<{ id: string; contentType: ProductImageContentType; data: unknown }>(
        `SELECT id, content_type AS "contentType", data FROM catalog_product_images WHERE id=$1`, [id],
      ))[0];
      return row ? { id: row.id, contentType: row.contentType, data: toBytes(row.data) } : null;
    },
    close: () => database.close(),
  };
}

export function createMemoryStore(options: { extraProducts?: Product[] } = {}): CatalogStore {
  const shops = new Map<string, Shop>([
    ['shop-d', { id: 'shop-d', name: 'Kedai Rumpun', ownerUserId: 'demo:seller-d' }],
    ['shop-other', { id: 'shop-other', name: 'Rumah Laras', ownerUserId: 'demo:seller-other' }],
  ]);
  const products = new Map<string, Product>([
    ['p-1', { id: 'p-1', shopId: 'shop-d', category: 'FOOD', name: 'Kopi Rumpun Arabika 200 g', price: 35000, onHand: 10, reserved: 0, expiryDate: '2027-12-31', size: null }],
    ['p-2', { id: 'p-2', shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos Laras Katun', price: 75000, onHand: 5, reserved: 0, expiryDate: null, size: 'M' }],
  ]);
  for (const product of options.extraProducts || []) products.set(product.id, { ...product });
  const deletedProducts = new Set<string>();
  const reservationsById = new Map<string, StockReservation>();
  const reservationsByOrder = new Map<string, StockReservation>();
  const partnerKeys = new Map<string, StoredPartnerKey>();
  const images = new Map<string, StoredProductImage>();
  function applyReservationStock(reservation: StockReservation, commit: boolean) {
    for (const item of reservation.items) {
      const product = products.get(item.productId);
      if (!product || product.reserved < item.quantity || (commit && product.onHand < item.quantity)) {
        throw new Error('Reservation stock invariant violated');
      }
      product.reserved -= item.quantity;
      if (commit) product.onHand -= item.quantity;
    }
  }
  return {
    async createShop(id, name, ownerUserId) {
      if ([...shops.values()].some(shop => shop.ownerUserId === ownerUserId)) return null;
      const shop = { id, name, ownerUserId };
      shops.set(id, shop);
      return { ...shop };
    },
    async shopByOwner(ownerUserId) {
      const shop = [...shops.values()].find(record => record.ownerUserId === ownerUserId);
      return shop ? { ...shop } : null;
    },
    async updateShopByOwner(ownerUserId, name) {
      const shop = [...shops.values()].find(record => record.ownerUserId === ownerUserId);
      if (!shop) return null;
      shop.name = name;
      return { ...shop };
    },
    async createProduct(id: string, ownerUserId: string, input: ProductInput) {
      if (shops.get(input.shopId)?.ownerUserId !== ownerUserId) return null;
      const product: Product = {
        id, shopId: input.shopId, category: input.category, name: input.name, price: input.price,
        onHand: input.onHand, reserved: 0, expiryDate: input.expiryDate || null, size: input.size || null,
        imageUrl: input.imageUrl || null,
      };
      products.set(id, product);
      return { ...product };
    },
    async deleteProduct(id, ownerUserId): Promise<DeleteProductResult> {
      const product = products.get(id);
      if (!product || deletedProducts.has(id) || shops.get(product.shopId)?.ownerUserId !== ownerUserId) return 'forbidden';
      if ([...reservationsById.values()].some(reservation =>
        reservation.status === 'ACTIVE' && reservation.items.some(item => item.productId === id))) return 'active-reservation';
      deletedProducts.add(id);
      return 'deleted';
    },
    async findPartnerKeyByHash(hash) {
      const key = [...partnerKeys.values()].find(record => record.hash === hash);
      return key ? { ...key } : null;
    },
    async issuePartnerKey(key) {
      if (!shops.has(key.shopId) || [...partnerKeys.values()].some(record => record.hash === key.hash)) return null;
      partnerKeys.set(key.id, { ...key });
      return { id: key.id, shopId: key.shopId, scope: key.scope, expiresAt: key.expiresAt };
    },
    async rotatePartnerKey(id, keyId, hash, expiresAt) {
      const previous = partnerKeys.get(id);
      if (!previous || previous.revokedAt || [...partnerKeys.values()].some(record => record.hash === hash)) return null;
      previous.revokedAt = iso(new Date());
      const next = { id: keyId, hash, shopId: previous.shopId, scope: previous.scope, expiresAt, revokedAt: null };
      partnerKeys.set(keyId, next);
      return { id: next.id, shopId: next.shopId, scope: next.scope, expiresAt: next.expiresAt };
    },
    async revokePartnerKey(id) {
      const key = partnerKeys.get(id);
      if (!key) return false;
      key.revokedAt ??= iso(new Date());
      return true;
    },
    async list(filter, limit, after, ownerUserId) {
      return [...products.values()].filter(p => !deletedProducts.has(p.id) && p.id > after &&
        (ownerUserId === undefined || shops.get(p.shopId)?.ownerUserId === ownerUserId) &&
        (!filter.category || p.category === filter.category) && (!filter.shopId || p.shopId === filter.shopId) &&
        (filter.minPrice === undefined || p.price >= filter.minPrice) && (filter.maxPrice === undefined || p.price <= filter.maxPrice))
        .sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit).map(p => ({ ...p }));
    },
    get: async id => products.has(id) && !deletedProducts.has(id) ? { ...products.get(id)! } : null,
    shops: async ids => ids.flatMap(id => shops.has(id) ? [{ ...shops.get(id)! }] : []),
    async update(id, ownerUserId, changes) {
      const product = products.get(id);
      if (!product || deletedProducts.has(id) || shops.get(product.shopId)?.ownerUserId !== ownerUserId ||
        (changes.onHand !== undefined && changes.onHand < product.reserved)) return null;
      const updated = { ...product, ...changes };
      products.set(id, updated);
      return { ...updated };
    },
    async updateStock(id, shopId, onHand) {
      const product = products.get(id);
      if (!product || deletedProducts.has(id) || product.shopId !== shopId || onHand < product.reserved) return null;
      product.onHand = onHand;
      return { ...product };
    },
    async reserve(orderId, reservationId, requestedItems, now) {
      const existing = reservationsByOrder.get(orderId);
      if (existing) {
        const previous = existing.items.map(({ productId, quantity }) => ({ productId, quantity }));
        return reservationItemKey(previous) === reservationItemKey(requestedItems)
          ? { kind: 'replay', reservation: { ...existing, items: existing.items.map(item => ({ ...item })) } }
          : { kind: 'reservation-conflict' };
      }
      const selected = requestedItems.map(item => ({ request: item, product: deletedProducts.has(item.productId) ? undefined : products.get(item.productId) }));
      if (selected.some(item => !item.product)) return { kind: 'product-not-found' };
      const shopIds = new Set(selected.map(item => item.product!.shopId));
      if (shopIds.size !== 1) return { kind: 'multiple-shops' };
      if (selected.some(({ request, product }) => product!.onHand - product!.reserved < request.quantity)) return { kind: 'stock-conflict' };
      const items = selected.map(({ request, product }) => ({
        productId: product!.id, name: product!.name, unitPrice: product!.price,
        quantity: request.quantity, subtotal: product!.price * request.quantity,
      }));
      const createdAt = iso(now);
      const expiresAt = iso(new Date(now.getTime() + 15 * 60 * 1000));
      const commitDeadline = iso(new Date(now.getTime() + 25 * 60 * 1000));
      const shop = shops.get([...shopIds][0]!);
      if (!shop) return { kind: 'product-not-found' };
      const reservation = snapshot({
        reservationId, orderId, shopId: shop.id, shopOwnerId: shop.ownerUserId, status: 'ACTIVE',
        totalAmount: items.reduce((total, item) => total + item.subtotal, 0), createdAt, expiresAt, commitDeadline,
      }, items);
      for (const item of items) products.get(item.productId)!.reserved += item.quantity;
      reservationsById.set(reservationId, reservation);
      reservationsByOrder.set(orderId, reservation);
      return { kind: 'created', reservation: { ...reservation, items: reservation.items.map(item => ({ ...item })) } };
    },
    async actOnReservation(reservationId, orderId, action, now): Promise<ReservationActionResult> {
      const reservation = reservationsById.get(reservationId);
      if (!reservation) return { kind: 'not-found' };
      if (reservation.orderId !== orderId) return { kind: 'order-mismatch' };
      if (action === 'commit') {
        if (reservation.status === 'COMMITTED') return { kind: 'success', reservation: { ...reservation } };
        if (reservation.status === 'RELEASED') return { kind: 'released' };
        if (reservation.status === 'EXPIRED') return { kind: 'expired' };
        if (now.getTime() > Date.parse(reservation.commitDeadline)) {
          applyReservationStock(reservation, false);
          reservation.status = 'EXPIRED';
          return { kind: 'expired' };
        }
        applyReservationStock(reservation, true);
        reservation.status = 'COMMITTED';
        return { kind: 'success', reservation: { ...reservation } };
      }
      if (reservation.status === 'COMMITTED') return { kind: 'committed' };
      if (reservation.status === 'RELEASED' || reservation.status === 'EXPIRED') {
        return { kind: 'success', reservation: { ...reservation } };
      }
      applyReservationStock(reservation, false);
      reservation.status = 'RELEASED';
      return { kind: 'success', reservation: { ...reservation } };
    },
    async expireReservations(now) {
      let expired = 0;
      for (const reservation of reservationsById.values()) {
        if (reservation.status !== 'ACTIVE' || now.getTime() <= Date.parse(reservation.commitDeadline)) continue;
        applyReservationStock(reservation, false);
        reservation.status = 'EXPIRED';
        expired++;
        if (expired === 100) break;
      }
      return expired;
    },
    async saveImage(id, ownerUserId, contentType, data) {
      images.set(id, { id, ownerUserId, contentType, data: new Uint8Array(data) });
    },
    async getImage(id) {
      const image = images.get(id);
      return image ? { id: image.id, contentType: image.contentType, data: new Uint8Array(image.data) } : null;
    },
    close: async () => {},
  };
}

const columns = `p.id, p.shop_id AS "shopId", p.category, p.name, p.price, p.on_hand AS "onHand", p.reserved,
  to_char(p.expiry_date, 'YYYY-MM-DD') AS "expiryDate", p.size, p.image_url AS "imageUrl"`;

// Construct and close this pool within one Worker invocation, not at module scope.
export function createPostgresStore(connectionString: string): CatalogStore {
  const url = new URL(connectionString);
  if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error('CATALOG_DATABASE_URL wajib sslmode=verify-full');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  const query = async <Result extends object = Row>(sql: string, values: unknown[] = []) => (await pool.query<Result & Row>(sql, values)).rows;
  const database: CatalogDatabase = {
    query,
    async transaction(run) {
      const client = await pool.connect();
      const session: CatalogQuerySession = {
        query: async <Result extends object = Row>(sql: string, values: unknown[] = []) => (await client.query<Result & Row>(sql, values)).rows,
      };
      try {
        await client.query('BEGIN');
        const result = await run(session);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  return createPostgresStoreWithDatabase(database);
}

export function createStore(env: CatalogEnv): CatalogStore {
  if (env.CATALOG_STORAGE === 'postgres' && env.CATALOG_DATABASE_URL) return createPostgresStore(env.CATALOG_DATABASE_URL);
  if (env.CATALOG_STORAGE === 'memory' && (env.APP_ENV === 'development' || env.APP_ENV === 'test')) return createMemoryStore();
  throw new Error('Pilih penyimpanan Catalog yang valid; memory hanya untuk development/test');
}
