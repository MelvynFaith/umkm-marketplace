export interface EventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  type: string;
  version: number;
  occurredAt: string;
  correlationId: string;
  producer: string;
  aggregateId: string;
  aggregateVersion: number;
  data: T;
}

export interface OrderItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface OrderCreatedData {
  orderId: string;
  buyerId: string;
  shopId: string;
  reservationId: string;
  items: OrderItem[];
  totalAmount: number;
  currency: 'IDR';
  expiresAt: string;
}

export interface OrderCancelledData {
  orderId: string;
  reservationId: string;
  reason: 'BUYER_CANCELLED' | 'EXPIRED' | 'PAYMENT_FAILED';
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE_REGEX = /^[a-z]+\.[a-z]+$/;

export function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val);
}

export function validateEnvelope(
  event: unknown
): { ok: true; value: EventEnvelope } | { ok: false; error: string } {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return { ok: false, error: 'Event must be a non-null object' };
  }

  const e = event as Record<string, unknown>;

  if (!isValidUuid(e.eventId)) {
    return { ok: false, error: 'Invalid or missing eventId (must be a valid UUID)' };
  }

  if (typeof e.type !== 'string' || !TYPE_REGEX.test(e.type)) {
    return { ok: false, error: 'Invalid or missing type (must match domain.action pattern)' };
  }

  if (typeof e.version !== 'number' || !Number.isInteger(e.version) || e.version < 1) {
    return { ok: false, error: 'Invalid or missing version (must be an integer >= 1)' };
  }

  if (typeof e.occurredAt !== 'string' || isNaN(Date.parse(e.occurredAt))) {
    return { ok: false, error: 'Invalid or missing occurredAt (must be valid ISO date-time)' };
  }

  if (!isValidUuid(e.correlationId)) {
    return { ok: false, error: 'Invalid or missing correlationId (must be a valid UUID)' };
  }

  if (e.producer !== 'order-service' && e.producer !== 'payment-service') {
    return { ok: false, error: 'Invalid or missing producer (must be order-service or payment-service)' };
  }

  if (!isValidUuid(e.aggregateId)) {
    return { ok: false, error: 'Invalid or missing aggregateId (must be a valid UUID)' };
  }

  if (typeof e.aggregateVersion !== 'number' || !Number.isInteger(e.aggregateVersion) || e.aggregateVersion < 1) {
    return { ok: false, error: 'Invalid or missing aggregateVersion (must be an integer >= 1)' };
  }

  if (!e.data || typeof e.data !== 'object' || Array.isArray(e.data)) {
    return { ok: false, error: 'Invalid or missing data (must be a non-null object)' };
  }

  return { ok: true, value: e as unknown as EventEnvelope };
}

export function validateOrderCreated(data: unknown): asserts data is OrderCreatedData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('OrderCreated data must be a non-null object');
  }
  const d = data as Record<string, unknown>;

  if (!isValidUuid(d.orderId)) {
    throw new Error('orderId must be a valid UUID');
  }
  if (typeof d.buyerId !== 'string' || !d.buyerId || d.buyerId.length > 200) {
    throw new Error('buyerId must be a non-empty string <= 200 chars');
  }
  if (typeof d.shopId !== 'string' || !d.shopId || d.shopId.length > 100) {
    throw new Error('shopId must be a non-empty string <= 100 chars');
  }
  if (!isValidUuid(d.reservationId)) {
    throw new Error('reservationId must be a valid UUID');
  }
  if (!Array.isArray(d.items) || d.items.length < 1 || d.items.length > 20) {
    throw new Error('items must be an array of 1 to 20 items');
  }

  let calculatedTotal = 0;
  for (const item of d.items) {
    if (!item || typeof item !== 'object') {
      throw new Error('Each item must be an object');
    }
    const it = item as Record<string, unknown>;
    if (typeof it.productId !== 'string' || !it.productId || it.productId.length > 100) {
      throw new Error('item.productId must be a non-empty string <= 100 chars');
    }
    if (typeof it.name !== 'string' || !it.name || it.name.length > 120) {
      throw new Error('item.name must be a non-empty string <= 120 chars');
    }
    if (typeof it.quantity !== 'number' || !Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 100) {
      throw new Error('item.quantity must be an integer between 1 and 100');
    }
    if (typeof it.unitPrice !== 'number' || !Number.isInteger(it.unitPrice) || it.unitPrice < 0) {
      throw new Error('item.unitPrice must be an integer >= 0');
    }
    if (typeof it.subtotal !== 'number' || it.subtotal !== it.unitPrice * it.quantity) {
      throw new Error('item.subtotal must equal unitPrice * quantity');
    }
    calculatedTotal += it.subtotal;
  }

  if (typeof d.totalAmount !== 'number' || !Number.isInteger(d.totalAmount) || d.totalAmount !== calculatedTotal) {
    throw new Error('totalAmount must be an integer matching the sum of items subtotals');
  }
  if (d.currency !== 'IDR') {
    throw new Error('currency must be "IDR"');
  }
  if (typeof d.expiresAt !== 'string' || isNaN(Date.parse(d.expiresAt))) {
    throw new Error('expiresAt must be a valid ISO date-time');
  }
}

export function validateOrderCancelled(data: unknown): asserts data is OrderCancelledData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('OrderCancelled data must be a non-null object');
  }
  const d = data as Record<string, unknown>;

  if (!isValidUuid(d.orderId)) {
    throw new Error('orderId must be a valid UUID');
  }
  if (!isValidUuid(d.reservationId)) {
    throw new Error('reservationId must be a valid UUID');
  }
  if (d.reason !== 'BUYER_CANCELLED' && d.reason !== 'EXPIRED' && d.reason !== 'PAYMENT_FAILED') {
    throw new Error('reason must be one of BUYER_CANCELLED, EXPIRED, PAYMENT_FAILED');
  }
}
