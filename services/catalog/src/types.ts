import type { SecurityEnv } from '../../../packages/security/src/index.js';

export interface CatalogEnv extends SecurityEnv {
  APP_ENV: 'development' | 'test' | 'production';
  CATALOG_STORAGE: 'memory' | 'postgres';
  CATALOG_DATABASE_URL?: string;
  PARTNER_KEYS_JSON?: string;
  ALLOWED_ORIGINS?: string;
}
export type Category = 'FOOD' | 'CLOTHING';
export interface Shop { id: string; name: string; ownerUserId: string }
export interface Product {
  id: string; shopId: string; category: Category; name: string; price: number;
  onHand: number; reserved: number; expiryDate: string | null; size: string | null;
}
export interface ProductFilter { category?: Category; shopId?: string; minPrice?: number; maxPrice?: number }
export interface ProductChanges { name?: string; price?: number; onHand?: number; expiryDate?: string; size?: string }
export interface CatalogStore {
  createShop(id: string, name: string, ownerUserId: string): Promise<Shop | null>;
  list(filter: ProductFilter, limit: number, after: string, ownerUserId?: string): Promise<Product[]>;
  get(id: string): Promise<Product | null>;
  shops(ids: readonly string[]): Promise<Shop[]>;
  update(id: string, ownerUserId: string, changes: ProductChanges): Promise<Product | null>;
  updateStock(id: string, shopId: string, onHand: number): Promise<Product | null>;
  close(): Promise<void>;
}
