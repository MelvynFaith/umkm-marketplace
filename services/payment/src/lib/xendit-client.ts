export interface CreateInvoiceParams {
  orderId: string;
  amount: number;
  expiresAt: Date;
  buyerId: string;
}

export type CreateInvoiceResult =
  | { ok: true; invoiceId: string; invoiceUrl: string; providerRef: string }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export interface InvoiceStatusSnapshot {
  id: string;
  externalId: string;
  status: 'PENDING' | 'PAID' | 'SETTLED' | 'EXPIRED' | string;
  amount: number;
}

export type GetInvoiceStatusResult =
  | { ok: true; status: string; externalId: string; snapshot: InvoiceStatusSnapshot }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export type ExpireInvoiceResult =
  | { ok: true }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export interface XenditClient {
  createInvoice(params: CreateInvoiceParams): Promise<CreateInvoiceResult>;
  getInvoiceStatus(invoiceId: string): Promise<GetInvoiceStatusResult>;
  expireInvoice(invoiceId: string): Promise<ExpireInvoiceResult>;
}

export interface RealXenditClientOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

function constantTimeEquals(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let mismatch = a.length === b.length ? 0 : 1;

  for (let i = 0; i < length; i += 1) {
    const aCode = i < a.length ? a.charCodeAt(i) : 0;
    const bCode = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= aCode ^ bCode;
  }

  return mismatch === 0;
}

export function verifyCallbackToken(
  headerToken: string | undefined,
  expectedToken: string | undefined
): boolean {
  if (
    typeof headerToken !== 'string' ||
    typeof expectedToken !== 'string' ||
    headerToken.length === 0 ||
    expectedToken.length === 0
  ) {
    return false;
  }
  return constantTimeEquals(headerToken, expectedToken);
}

export class RealXenditClient implements XenditClient {
  private secretKey: string;
  private fetchImpl: typeof fetch;
  private baseUrl: string;
  private timeoutMs: number;

  constructor(secretKey: string, options: RealXenditClientOptions = {}) {
    this.secretKey = secretKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = options.baseUrl ?? 'https://api.xendit.co';
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  async createInvoice(params: CreateInvoiceParams): Promise<CreateInvoiceResult> {
    const endpoint = `${this.baseUrl}/v2/invoices`;
    const now = Date.now();
    const expiryTimestamp = params.expiresAt.getTime();
    const invoiceDurationSeconds = Math.floor((expiryTimestamp - now) / 1000);
    if (invoiceDurationSeconds < 1) {
      return { ok: false, permanent: true, error: 'INVOICE_ALREADY_EXPIRED' };
    }

    const payload = {
      external_id: params.orderId,
      amount: params.amount,
      invoice_duration: invoiceDurationSeconds,
      customer: {
        id: params.buyerId,
      },
    };

    const authHeader = `Basic ${btoa(this.secretKey + ':')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authHeader,
          'User-Agent': 'Cloudflare-Worker',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const responseText = await response.text();
      if (response.ok) {
        try {
          const data = JSON.parse(responseText) as Record<string, unknown>;
          if (
            typeof data.id === 'string' &&
            typeof data.invoice_url === 'string'
          ) {
            return {
              ok: true,
              invoiceId: data.id,
              invoiceUrl: data.invoice_url,
              providerRef: data.id,
            };
          }
          return {
            ok: false,
            permanent: false,
            error: 'INVALID_XENDIT_INVOICE_RESPONSE',
            statusCode: response.status,
          };
        } catch {
          return {
            ok: false,
            permanent: false,
            error: 'INVALID_JSON_FROM_XENDIT',
            statusCode: response.status,
          };
        }
      }

      const permanent = response.status >= 400 && response.status < 500;
      return {
        ok: false,
        permanent,
        error: responseText || `XENDIT_HTTP_${response.status}`,
        statusCode: response.status,
      };
    } catch (err) {
      console.error('[Xendit Client] Fetch failed:', err);
      return {
        ok: false,
        permanent: false,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'XENDIT_TIMEOUT'
            : `XENDIT_NETWORK_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async getInvoiceStatus(invoiceId: string): Promise<GetInvoiceStatusResult> {
    const endpoint = `${this.baseUrl}/v2/invoices/${encodeURIComponent(invoiceId)}`;
    const authHeader = `Basic ${btoa(this.secretKey + ':')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: authHeader,
        },
        signal: controller.signal,
      });

      const responseText = await response.text();
      if (response.ok) {
        try {
          const data = JSON.parse(responseText) as Record<string, unknown>;
          if (
            typeof data.id === 'string' &&
            typeof data.external_id === 'string' &&
            typeof data.status === 'string' &&
            typeof data.amount === 'number' &&
            Number.isFinite(data.amount)
          ) {
            return {
              ok: true,
              status: data.status,
              externalId: data.external_id,
              snapshot: {
                id: data.id,
                externalId: data.external_id,
                status: data.status,
                amount: data.amount,
              },
            };
          }
          return {
            ok: false,
            permanent: false,
            error: 'INVALID_XENDIT_STATUS_RESPONSE',
            statusCode: response.status,
          };
        } catch {
          return {
            ok: false,
            permanent: false,
            error: 'INVALID_JSON_FROM_XENDIT',
            statusCode: response.status,
          };
        }
      }

      const permanent = response.status >= 400 && response.status < 500;
      return {
        ok: false,
        permanent,
        error: responseText || `XENDIT_HTTP_${response.status}`,
        statusCode: response.status,
      };
    } catch (err) {
      console.error('[Xendit Client] Fetch failed:', err);
      return {
        ok: false,
        permanent: false,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'XENDIT_TIMEOUT'
            : `XENDIT_NETWORK_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async expireInvoice(invoiceId: string): Promise<ExpireInvoiceResult> {
    const endpoint = `${this.baseUrl}/v2/invoices/${encodeURIComponent(invoiceId)}/expire!`;
    const authHeader = `Basic ${btoa(this.secretKey + ':')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: authHeader,
        },
        signal: controller.signal,
      });

      if (response.ok) return { ok: true };
      const responseText = await response.text();
      return {
        ok: false,
        permanent: response.status >= 400 && response.status < 500,
        error: responseText || `XENDIT_HTTP_${response.status}`,
        statusCode: response.status,
      };
    } catch (err) {
      console.error('[Xendit Client] Fetch failed:', err);
      return {
        ok: false,
        permanent: false,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'XENDIT_TIMEOUT'
            : `XENDIT_NETWORK_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class MockXenditClient implements XenditClient {
  public calls: Array<CreateInvoiceParams> = [];
  public statusCalls: Array<string> = [];
  public expireCalls: Array<string> = [];

  constructor(
    public behavior: 'success' | 'transient-error' | 'permanent-error' = 'success',
    public mockedStatus: string = 'PAID'
  ) {}

  async createInvoice(params: CreateInvoiceParams): Promise<CreateInvoiceResult> {
    this.calls.push(params);

    if (this.behavior === 'transient-error') {
      return { ok: false, permanent: false, error: 'SIMULATED_XENDIT_TIMEOUT' };
    }
    if (this.behavior === 'permanent-error') {
      return {
        ok: false,
        permanent: true,
        error: 'SIMULATED_XENDIT_INVALID_REQUEST',
        statusCode: 400,
      };
    }

    const invoiceId = `mock-inv-${params.orderId}`;
    return {
      ok: true,
      invoiceId,
      invoiceUrl: `https://mock.xendit.co/v2/inv/${invoiceId}`,
      providerRef: invoiceId,
    };
  }

  async getInvoiceStatus(invoiceId: string): Promise<GetInvoiceStatusResult> {
    this.statusCalls.push(invoiceId);

    if (this.behavior === 'transient-error') {
      return { ok: false, permanent: false, error: 'SIMULATED_XENDIT_TIMEOUT' };
    }
    if (this.behavior === 'permanent-error') {
      return {
        ok: false,
        permanent: true,
        error: 'SIMULATED_XENDIT_NOT_FOUND',
        statusCode: 404,
      };
    }

    return {
      ok: true,
      status: this.mockedStatus,
      externalId: 'mock-order-id',
      snapshot: {
        id: invoiceId,
        externalId: 'mock-order-id',
        status: this.mockedStatus,
        amount: 25000,
      },
    };
  }

  async expireInvoice(invoiceId: string): Promise<ExpireInvoiceResult> {
    this.expireCalls.push(invoiceId);
    if (this.behavior === 'transient-error') {
      return { ok: false, permanent: false, error: 'SIMULATED_XENDIT_TIMEOUT' };
    }
    if (this.behavior === 'permanent-error') {
      return {
        ok: false,
        permanent: true,
        error: 'SIMULATED_XENDIT_EXPIRE_REJECTED',
        statusCode: 400,
      };
    }
    return { ok: true };
  }
}

export function createXenditClient(env: {
  XENDIT_SECRET_KEY?: string;
  APP_ENV?: string;
}): XenditClient {
  if (env.APP_ENV === 'test') return new MockXenditClient();
  if (!env.XENDIT_SECRET_KEY) throw new Error('XENDIT_SECRET_KEY_REQUIRED');
  return new RealXenditClient(env.XENDIT_SECRET_KEY);
}
