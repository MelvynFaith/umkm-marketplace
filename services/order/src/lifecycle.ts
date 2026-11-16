import type { Catalog } from './catalog.js';
import type { createOrders, EndReason, InboxEntry, OrderRecord } from './orders.js';

type Orders = ReturnType<typeof createOrders>;
// done: the order ended now. committed: payment already took the stock, so the order must not end.
// changed: another action moved the order first.
export type EndOutcome = 'done' | 'committed' | 'changed';

// ADR-0006: release the stock at Catalog first, then end the order. Catalog decides between a payment
// (commit) and an end (release), so only one of them can win for one reservation.
// Throws CatalogUnavailable when Catalog cannot be reached; the order is then unchanged.
export async function endPending(orders: Orders, catalog: Catalog, order: OrderRecord, reason: EndReason, correlationId: string, inbox?: InboxEntry): Promise<EndOutcome> {
  const released = await catalog.release(order.reservationId, order.id, correlationId);
  if (!released.ok && released.code === 'RESERVATION_COMMITTED') return 'committed';
  // Any other answer means Catalog no longer holds stock for this order: released, expired, or unknown (404).
  return await orders.end(order.id, reason, correlationId, inbox) ? 'done' : 'changed';
}
