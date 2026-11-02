import { Pool } from '@neondatabase/serverless';
import type { CatalogEnv, CatalogStore, Product, ProductChanges, ProductFilter, Shop } from './types.js';

export function createMemoryStore(): CatalogStore {
  const shops = new Map<string, Shop>([
    ['shop-d', { id: 'shop-d', name: 'Kedai Rumpun', ownerUserId: 'demo:seller-d' }],
    ['shop-other', { id: 'shop-other', name: 'Rumah Laras', ownerUserId: 'demo:seller-other' }],
  ]);
  const products = new Map<string, Product>([
    ['p-1', { id: 'p-1', shopId: 'shop-d', category: 'FOOD', name: 'Kopi Rumpun Arabika 200 g', price: 35000, onHand: 10, reserved: 0, expiryDate: '2027-12-31', size: null }],
    ['p-2', { id: 'p-2', shopId: 'shop-other', category: 'CLOTHING', name: 'Kaos Laras Katun', price: 75000, onHand: 5, reserved: 0, expiryDate: null, size: 'M' }],
  ]);
  return {
    async createShop(id, name, ownerUserId) {
      if ([...shops.values()].some(shop => shop.ownerUserId === ownerUserId)) return null;
      const shop = { id, name, ownerUserId };
      shops.set(id, shop);
      return { ...shop };
    },
    async list(filter, limit, after, ownerUserId) {
      return [...products.values()].filter(p => p.id > after &&
        (ownerUserId === undefined || shops.get(p.shopId)?.ownerUserId === ownerUserId) &&
        (!filter.category || p.category === filter.category) && (!filter.shopId || p.shopId === filter.shopId) &&
        (filter.minPrice === undefined || p.price >= filter.minPrice) && (filter.maxPrice === undefined || p.price <= filter.maxPrice))
        .sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit).map(p => ({ ...p }));
    },
    get: async id => products.has(id) ? { ...products.get(id)! } : null,
    shops: async ids => ids.flatMap(id => shops.has(id) ? [{ ...shops.get(id)! }] : []),
    async update(id, ownerUserId, changes) {
      const product = products.get(id);
      if (!product || shops.get(product.shopId)?.ownerUserId !== ownerUserId ||
        (changes.onHand !== undefined && changes.onHand < product.reserved)) return null;
      const updated = { ...product, ...changes };
      products.set(id, updated);
      return { ...updated };
    },
    async updateStock(id, shopId, onHand) {
      const product = products.get(id);
      if (!product || product.shopId !== shopId || onHand < product.reserved) return null;
      product.onHand = onHand;
      return { ...product };
    },
    close: async () => {},
  };
}

const columns = `p.id, p.shop_id AS "shopId", p.category, p.name, p.price, p.on_hand AS "onHand", p.reserved,
  to_char(p.expiry_date, 'YYYY-MM-DD') AS "expiryDate", p.size`;

// Construct and close this pool within one Worker invocation, not at module scope.
export function createPostgresStore(connectionString: string): CatalogStore {
  const url = new URL(connectionString);
  if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error('CATALOG_DATABASE_URL wajib sslmode=verify-full');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  return {
    async createShop(id: string, name: string, ownerUserId: string) {
      return (await pool.query<Shop>(`INSERT INTO catalog_shops(id, name, owner_user_id)
        VALUES ($1, $2, $3) ON CONFLICT (owner_user_id) DO NOTHING
        RETURNING id, name, owner_user_id AS "ownerUserId"`, [id, name, ownerUserId])).rows[0] || null;
    },
    async list(filter: ProductFilter, limit: number, after: string, ownerUserId?: string) {
      const values: unknown[] = [after];
      const where = ['p.id > $1'];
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
      return (await pool.query<Product>(`SELECT ${columns} FROM catalog_products p WHERE ${where.join(' AND ')} ORDER BY p.id LIMIT $${values.length}`, values)).rows;
    },
    get: async id => (await pool.query<Product>(`SELECT ${columns} FROM catalog_products p WHERE p.id=$1`, [id])).rows[0] || null,
    shops: async ids => (await pool.query<Shop>('SELECT id, name, owner_user_id AS "ownerUserId" FROM catalog_shops WHERE id=ANY($1::text[])', [ids])).rows,
    async update(id: string, ownerUserId: string, changes: ProductChanges) {
      const values: unknown[] = [id, ownerUserId];
      const assignments: string[] = [];
      const fields = { name: 'name', price: 'price', onHand: 'on_hand', expiryDate: 'expiry_date', size: 'size' } as const;
      for (const key of Object.keys(fields) as (keyof ProductChanges)[]) if (changes[key] !== undefined) {
        values.push(changes[key]); assignments.push(`${fields[key]}=$${values.length}`);
      }
      if (!assignments.length) throw new Error('Tidak ada perubahan');
      // Ownership and stock invariant are checked in the UPDATE itself, not only in the resolver.
      // Use an explicit stock parameter to avoid relying on value equality with another changed field.
      values.push(changes.onHand ?? null);
      const stockParam = `$${values.length}`;
      return (await pool.query<Product>(`UPDATE catalog_products p SET ${assignments.join(', ')}
        FROM catalog_shops s WHERE p.id=$1 AND p.shop_id=s.id AND s.owner_user_id=$2
        AND (${stockParam}::integer IS NULL OR ${stockParam}::integer >= p.reserved) RETURNING ${columns}`, values)).rows[0] || null;
    },
    updateStock: async (id, shopId, onHand) => (await pool.query<Product>(`UPDATE catalog_products p SET on_hand=$3
      WHERE p.id=$1 AND p.shop_id=$2 AND $3>=p.reserved RETURNING ${columns}`, [id, shopId, onHand])).rows[0] || null,
    close: () => pool.end(),
  };
}

export function createStore(env: CatalogEnv): CatalogStore {
  if (env.CATALOG_STORAGE === 'postgres' && env.CATALOG_DATABASE_URL) return createPostgresStore(env.CATALOG_DATABASE_URL);
  if (env.CATALOG_STORAGE === 'memory' && (env.APP_ENV === 'development' || env.APP_ENV === 'test')) return createMemoryStore();
  throw new Error('Pilih penyimpanan Catalog yang valid; memory hanya untuk development/test');
}
