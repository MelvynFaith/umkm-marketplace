import { CatalogUnavailable, type Catalog, type Reservation } from '../../services/order/src/catalog.js';

// Follows services/catalog/internal-openapi.yaml: reserve is keyed by orderId, prices come from Catalog,
// and only one of commit and release can leave ACTIVE.
export function fakeCatalog(stock: Record<string, number> = { 'p-1': 3, 'p-2': 10, 'p-9': 5 }) {
  const products: Record<string, { shopId: string; owner: string; name: string; price: number }> = {
    'p-1': { shopId: 'shop-d', owner: 'demo:seller-d', name: 'Kopi UMKM', price: 35000 },
    'p-2': { shopId: 'shop-d', owner: 'demo:seller-d', name: 'Teh Melati', price: 10000 },
    'p-9': { shopId: 'shop-e', owner: 'demo:seller-e', name: 'Kaos Batik', price: 90000 },
  };
  const reservations = new Map<string, Reservation>();
  const calls = { reserve: [] as string[], commit: [] as string[], release: [] as string[] };
  const state = { down: false, timeoutAfterReserve: false, gate: undefined as Promise<void> | undefined };
  const find = (reservationId: string) => [...reservations.values()].find(row => row.reservationId === reservationId);
  const catalog: Catalog = {
    async reserve(orderId, items) {
      calls.reserve.push(orderId);
      await state.gate;
      if (state.down) throw new CatalogUnavailable();
      const existing = reservations.get(orderId);
      if (existing) return { ok: true, reservation: existing };
      if (items.some(item => !products[item.productId])) return { ok: false, status: 400, code: 'PRODUCT_NOT_FOUND' };
      if (new Set(items.map(item => products[item.productId].shopId)).size > 1) return { ok: false, status: 400, code: 'MULTIPLE_SHOPS' };
      if (items.some(item => stock[item.productId] < item.quantity)) return { ok: false, status: 409, code: 'STOCK_CONFLICT' };
      for (const item of items) stock[item.productId] -= item.quantity;
      const createdAt = new Date();
      const product = products[items[0].productId];
      const lines = [...items].sort((a, b) => a.productId < b.productId ? -1 : 1).map(({ productId, quantity }) => ({
        productId, name: products[productId].name, unitPrice: products[productId].price, quantity, subtotal: products[productId].price * quantity,
      }));
      const reservation: Reservation = {
        reservationId: crypto.randomUUID(), orderId, shopId: product.shopId, shopOwnerId: product.owner, status: 'ACTIVE', items: lines,
        totalAmount: lines.reduce((sum, line) => sum + line.subtotal, 0), currency: 'IDR', createdAt: createdAt.toISOString(),
        expiresAt: new Date(createdAt.getTime() + 15 * 60000).toISOString(), commitDeadline: new Date(createdAt.getTime() + 25 * 60000).toISOString(),
      };
      reservations.set(orderId, reservation);
      if (state.timeoutAfterReserve) { state.timeoutAfterReserve = false; throw new CatalogUnavailable(); }
      return { ok: true, reservation };
    },
    async commit(reservationId) {
      calls.commit.push(reservationId);
      if (state.down) throw new CatalogUnavailable();
      const reservation = find(reservationId);
      if (!reservation) return { ok: false, code: 'NOT_FOUND' };
      if (reservation.status === 'RELEASED' || reservation.status === 'EXPIRED') return { ok: false, code: `RESERVATION_${reservation.status}` };
      reservation.status = 'COMMITTED';
      return { ok: true, status: 'COMMITTED' };
    },
    async release(reservationId) {
      calls.release.push(reservationId);
      if (state.down) throw new CatalogUnavailable();
      const reservation = find(reservationId);
      if (!reservation) return { ok: false, code: 'NOT_FOUND' };
      if (reservation.status === 'COMMITTED') return { ok: false, code: 'RESERVATION_COMMITTED' };
      if (reservation.status === 'ACTIVE') {
        for (const item of reservation.items) stock[item.productId] += item.quantity;
        reservation.status = 'RELEASED';
      }
      return { ok: true, status: reservation.status };
    },
  };
  return { catalog, calls, state, stock, reservations };
}
