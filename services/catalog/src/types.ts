import type { SecurityEnv } from '../../../packages/security/src/index.js';

export interface CatalogEnv extends SecurityEnv {
  APP_ENV: 'development' | 'test' | 'production';
  CATALOG_STORAGE: 'memory' | 'postgres';
  CATALOG_DATABASE_URL?: string;
  PARTNER_KEYS_JSON?: string;
  ALLOWED_ORIGINS?: string;
}
export type Category = 'FOOD' | 'CLOTHING';
export type ProductImageContentType = 'image/jpeg' | 'image/png' | 'image/webp';
export interface StoredProductImage {
  id: string;
  ownerUserId: string;
  contentType: ProductImageContentType;
  data: Uint8Array;
}
export interface Shop { id: string; name: string; ownerUserId: string }
export interface Product {
  id: string; shopId: string; category: Category; name: string; price: number;
  onHand: number; reserved: number; expiryDate: string | null; size: string | null;
  imageUrl?: string | null;
}
export interface ProductInput {
  shopId: string; category: Category; name: string; price: number; onHand: number;
  expiryDate?: string; size?: string; imageUrl?: string;
}
export type DeleteProductResult = 'deleted' | 'forbidden' | 'active-reservation';
export interface StoredPartnerKey {
  id: string; hash: string; shopId: string; scope: string; expiresAt: string; revokedAt: string | null;
}
export interface PartnerKeyMetadata { id: string; shopId: string; scope: string; expiresAt: string }
export interface ProductFilter { category?: Category; shopId?: string; minPrice?: number; maxPrice?: number }
export interface ProductChanges { name?: string; price?: number; onHand?: number; expiryDate?: string; size?: string; imageUrl?: string | null }
export interface RequestedReservationItem { productId: string; quantity: number }
export interface ReservationItem {
  productId: string; name: string; unitPrice: number; quantity: number; subtotal: number;
}
export type ReservationStatus = 'ACTIVE' | 'COMMITTED' | 'RELEASED' | 'EXPIRED';
export interface StockReservation {
  reservationId: string;
  orderId: string;
  shopId: string;
  shopOwnerId: string;
  status: ReservationStatus;
  items: ReservationItem[];
  totalAmount: number;
  currency: 'IDR';
  createdAt: string;
  expiresAt: string;
  commitDeadline: string;
}
export type ReserveResult =
  | { kind: 'created' | 'replay'; reservation: StockReservation }
  | { kind: 'stock-conflict' | 'reservation-conflict' | 'product-not-found' | 'multiple-shops' };
export type ReservationActionResult =
  | { kind: 'success'; reservation: StockReservation }
  | { kind: 'not-found' | 'order-mismatch' | 'released' | 'expired' | 'committed' };
export interface CatalogStore {
  createShop(id: string, name: string, ownerUserId: string): Promise<Shop | null>;
  shopByOwner(ownerUserId: string): Promise<Shop | null>;
  updateShopByOwner(ownerUserId: string, name: string): Promise<Shop | null>;
  createProduct(id: string, ownerUserId: string, input: ProductInput): Promise<Product | null>;
  deleteProduct(id: string, ownerUserId: string): Promise<DeleteProductResult>;
  findPartnerKeyByHash(hash: string): Promise<StoredPartnerKey | null>;
  issuePartnerKey(key: StoredPartnerKey): Promise<PartnerKeyMetadata | null>;
  rotatePartnerKey(id: string, keyId: string, hash: string, expiresAt: string): Promise<PartnerKeyMetadata | null>;
  revokePartnerKey(id: string): Promise<boolean>;
  list(filter: ProductFilter, limit: number, after: string, ownerUserId?: string): Promise<Product[]>;
  get(id: string): Promise<Product | null>;
  shops(ids: readonly string[]): Promise<Shop[]>;
  update(id: string, ownerUserId: string, changes: ProductChanges): Promise<Product | null>;
  updateStock(id: string, shopId: string, onHand: number): Promise<Product | null>;
  reserve(orderId: string, reservationId: string, items: RequestedReservationItem[], now: Date): Promise<ReserveResult>;
  actOnReservation(reservationId: string, orderId: string, action: 'commit' | 'release', now: Date): Promise<ReservationActionResult>;
  expireReservations(now: Date): Promise<number>;
  saveImage(id: string, ownerUserId: string, contentType: ProductImageContentType, data: Uint8Array): Promise<void>;
  getImage(id: string): Promise<Pick<StoredProductImage, 'id' | 'contentType' | 'data'> | null>;
  close(): Promise<void>;
}
