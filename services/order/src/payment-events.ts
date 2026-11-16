export interface PaymentEventBase {
  eventId: string;
  version: number;
  occurredAt: string;
  correlationId: string;
  producer: 'payment-service';
  aggregateId: string;
  aggregateVersion: number;
}

interface PaymentData {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: 'IDR';
}

export type PaymentEvent =
  | (PaymentEventBase & { type: 'payment.succeeded'; data: PaymentData & { paidAt: string } })
  | (PaymentEventBase & { type: 'payment.failed'; data: PaymentData & { reason: 'DENIED' | 'CANCELLED' | 'FAILED' } })
  | (PaymentEventBase & { type: 'payment.expired'; data: PaymentData });

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDateTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

export function parsePaymentEvent(input: unknown): PaymentEvent | null {
  if (!isRecord(input) || !isRecord(input.data)) return null;
  const data = input.data;
  const type = input.type;
  if (type !== 'payment.succeeded' && type !== 'payment.failed' && type !== 'payment.expired') {
    return null;
  }
  if (
    typeof input.eventId !== 'string' ||
    !uuid.test(input.eventId) ||
    typeof input.correlationId !== 'string' ||
    !uuid.test(input.correlationId) ||
    typeof input.aggregateId !== 'string' ||
    !uuid.test(input.aggregateId) ||
    typeof input.version !== 'number' ||
    !Number.isInteger(input.version) ||
    input.version < 1 ||
    typeof input.aggregateVersion !== 'number' ||
    !Number.isInteger(input.aggregateVersion) ||
    input.aggregateVersion < 1 ||
    !isDateTime(input.occurredAt) ||
    input.producer !== 'payment-service' ||
    typeof data.orderId !== 'string' ||
    !uuid.test(data.orderId) ||
    typeof data.paymentId !== 'string' ||
    !uuid.test(data.paymentId) ||
    input.aggregateId !== data.paymentId ||
    typeof data.amount !== 'number' ||
    !Number.isSafeInteger(data.amount) ||
    data.amount < 0 ||
    data.currency !== 'IDR'
  ) {
    return null;
  }

  const base: PaymentEventBase = {
    eventId: input.eventId,
    version: input.version,
    occurredAt: input.occurredAt,
    correlationId: input.correlationId,
    producer: 'payment-service',
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
  };
  const paymentData: PaymentData = {
    orderId: data.orderId,
    paymentId: data.paymentId,
    amount: data.amount,
    currency: 'IDR',
  };

  if (type === 'payment.succeeded') {
    if (!isDateTime(data.paidAt)) return null;
    return { ...base, type, data: { ...paymentData, paidAt: data.paidAt } };
  }
  if (type === 'payment.failed') {
    const reason = data.reason;
    if (reason !== 'DENIED' && reason !== 'CANCELLED' && reason !== 'FAILED') return null;
    return {
      ...base,
      type,
      data: { ...paymentData, reason },
    };
  }
  return { ...base, type, data: paymentData };
}
