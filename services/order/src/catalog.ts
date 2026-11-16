// Client for the Catalog internal reservation API (services/catalog/internal-openapi.yaml).
export interface OrderItemInput { productId: string; quantity: number }
export interface ReservationItem { productId: string; name: string; unitPrice: number; quantity: number; subtotal: number }
export interface Reservation {
  reservationId: string; orderId: string; shopId: string; shopOwnerId: string;
  status: 'ACTIVE' | 'COMMITTED' | 'RELEASED' | 'EXPIRED'; items: ReservationItem[];
  totalAmount: number; currency: 'IDR'; createdAt: string; expiresAt: string; commitDeadline: string;
}
// Rejections Catalog decided on; anything else (network, timeout, 5xx, auth) is CatalogUnavailable.
export type ReserveResult = { ok: true; reservation: Reservation } | { ok: false; status: 400 | 409; code: string };
// commit/release: 200 gives the reservation status; 404 or 409 is Catalog's decision (for example RESERVATION_COMMITTED).
export type ActionResult = { ok: true; status: Reservation['status'] } | { ok: false; code: string };
export interface Catalog {
  reserve(orderId: string, items: OrderItemInput[], correlationId: string): Promise<ReserveResult>;
  commit(reservationId: string, orderId: string, correlationId: string): Promise<ActionResult>;
  release(reservationId: string, orderId: string, correlationId: string): Promise<ActionResult>;
}
export class CatalogUnavailable extends Error {}

interface Fetcher { fetch(request: Request): Promise<Response> }
export interface CatalogBindings {
  AUTH?: Fetcher; CATALOG?: Fetcher; ORDER_CLIENT_ID?: string; ORDER_CLIENT_SECRET?: string;
}
const timeoutMs = 3000;
const scopes = 'reserve:stock commit:stock release:stock';
let cachedToken: { value: string; refreshAt: number } | undefined;

async function call(binding: Fetcher, request: Request): Promise<Response> {
  try { return await binding.fetch(new Request(request, { signal: AbortSignal.timeout(timeoutMs) })); }
  catch { throw new CatalogUnavailable(); }
}
async function serviceToken(env: CatalogBindings): Promise<string> {
  if (cachedToken && cachedToken.refreshAt > Date.now()) return cachedToken.value;
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: env.ORDER_CLIENT_ID!, client_secret: env.ORDER_CLIENT_SECRET!, scope: scopes });
  const response = await call(env.AUTH!, new Request('https://auth.internal/auth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  }));
  if (response.status !== 200) throw new CatalogUnavailable();
  const token = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof token.access_token !== 'string' || typeof token.expires_in !== 'number') throw new CatalogUnavailable();
  // Refresh one minute early so a token never expires between this check and Catalog's.
  cachedToken = { value: token.access_token, refreshAt: Date.now() + (token.expires_in - 60) * 1000 };
  return cachedToken.value;
}
function isReservation(value: any, orderId: string): value is Reservation {
  const text = (field: unknown) => typeof field === 'string' && field.length > 0;
  const amount = (field: unknown) => Number.isInteger(field) && (field as number) >= 0;
  return !!value && value.orderId === orderId && text(value.reservationId) && text(value.shopId) && text(value.shopOwnerId) &&
    ['ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED'].includes(value.status) && value.currency === 'IDR' && amount(value.totalAmount) &&
    !Number.isNaN(Date.parse(value.createdAt)) && !Number.isNaN(Date.parse(value.expiresAt)) && !Number.isNaN(Date.parse(value.commitDeadline)) &&
    Array.isArray(value.items) && value.items.length > 0 && value.items.every((item: any) => text(item?.productId) && text(item.name) &&
      amount(item.unitPrice) && Number.isInteger(item.quantity) && item.quantity > 0 && item.subtotal === item.unitPrice * item.quantity) &&
    value.totalAmount === value.items.reduce((sum: number, item: ReservationItem) => sum + item.subtotal, 0);
}

export function bindingCatalog(env: CatalogBindings): Catalog {
  const configured = () => {
    if (!env.AUTH || !env.CATALOG || !env.ORDER_CLIENT_ID || !env.ORDER_CLIENT_SECRET) throw new CatalogUnavailable();
  };
  async function post(path: string, payload: object, correlationId: string): Promise<Response> {
    configured();
    const response = await call(env.CATALOG!, new Request(`https://catalog.internal${path}`, {
      method: 'POST', body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await serviceToken(env)}`, 'X-Correlation-ID': correlationId },
    }));
    // A rejected token is a configuration fault, not a client error; drop it so the next call fetches a new one.
    if (response.status === 401 || response.status === 403) cachedToken = undefined;
    return response;
  }
  async function errorCode(response: Response): Promise<string | undefined> {
    const body = await response.json().catch(() => undefined) as { error?: { code?: unknown } } | undefined;
    const code = body?.error?.code;
    return typeof code === 'string' && /^[A-Z_]{1,50}$/.test(code) ? code : undefined;
  }
  async function act(action: 'commit' | 'release', reservationId: string, orderId: string, correlationId: string): Promise<ActionResult> {
    const response = await post(`/internal/reservations/${encodeURIComponent(reservationId)}/${action}`, { orderId }, correlationId);
    if (response.status === 200) {
      const reservation = await response.json().catch(() => undefined) as { status?: unknown } | undefined;
      const status = reservation?.status;
      if (status === 'ACTIVE' || status === 'COMMITTED' || status === 'RELEASED' || status === 'EXPIRED') return { ok: true, status };
      throw new CatalogUnavailable();
    }
    if (response.status === 404 || response.status === 409) {
      const code = await errorCode(response);
      if (code) return { ok: false, code };
    }
    throw new CatalogUnavailable();
  }
  return {
    async reserve(orderId, items, correlationId) {
      const response = await post('/internal/reservations', { orderId, items }, correlationId);
      if (response.status === 200 || response.status === 201) {
        const reservation = await response.json().catch(() => undefined);
        if (!isReservation(reservation, orderId)) throw new CatalogUnavailable();
        return { ok: true, reservation };
      }
      if (response.status === 400 || response.status === 409) {
        const code = await errorCode(response);
        if (code) return { ok: false, status: response.status, code };
      }
      throw new CatalogUnavailable();
    },
    commit: (reservationId, orderId, correlationId) => act('commit', reservationId, orderId, correlationId),
    release: (reservationId, orderId, correlationId) => act('release', reservationId, orderId, correlationId),
  };
}
