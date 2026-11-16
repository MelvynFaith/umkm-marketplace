export interface CreateInvoiceParams {
  orderId: string;
  amount: number;
  expiresAt: Date;
  buyerId: string;
  retry?: boolean;
}

export type CreateInvoiceResult =
  | { ok: true; invoiceId: string; invoiceUrl: string; providerRef: string }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export interface InvoiceStatusSnapshot {
  id: string;
  externalId: string;
  status: 'PENDING' | 'PAID' | 'SETTLED' | 'EXPIRED' | string;
  amount: number;
  currency: string;
  paidAmount?: number;
  paidAt?: string;
}

export type GetInvoiceStatusResult =
  | { ok: true; status: string; externalId: string; snapshot: InvoiceStatusSnapshot }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export type ExpireInvoiceResult = { ok: true } | { ok: false; permanent: boolean; error: string; statusCode?: number };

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
    // Workers global fetch requires its global receiver when stored on a client.
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.baseUrl = options.baseUrl ?? 'https://api.xendit.co';
    this.timeoutMs = options.timeoutMs ?? 3000;
  }

  async createInvoice(params: CreateInvoiceParams): Promise<CreateInvoiceResult> {
    const endpoint = `${this.baseUrl}/v2/invoices`;
    const now = Date.now();
    const expiryTimestamp = params.expiresAt.getTime();
    const invoiceDurationSeconds = Math.floor((expiryTimestamp - now - this.timeoutMs) / 1000);
    if (!Number.isFinite(invoiceDurationSeconds) || invoiceDurationSeconds < 1)
      return { ok: false, permanent: true, error: "ORDER_EXPIRED" };

    // Recover an invoice after a lost POST response before attempting creation again.
    if (params.retry) {
      try {
        const response = await this.fetchImpl(this.baseUrl + '/v2/invoices?external_id=' + encodeURIComponent(params.orderId), {
          headers: { Authorization: 'Basic ' + btoa(this.secretKey + ':'), Accept: 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!response.ok) return { ok: false, permanent: false, error: `INVOICE_RECOVERY_HTTP_${response.status}`, statusCode: response.status };
        const invoices: unknown = await response.json();
        if (!Array.isArray(invoices)) return { ok: false, permanent: false, error: 'INVALID_INVOICE_RECOVERY' };
        if (invoices.length) {
          const invoice = invoices[0];
          if (invoices.length !== 1 || invoice.external_id !== params.orderId || invoice.amount !== params.amount || invoice.currency !== 'IDR' ||
              typeof invoice.id !== 'string' || typeof invoice.invoice_url !== 'string')
            return { ok: false, permanent: true, error: 'INVOICE_RECOVERY_MISMATCH' };
          if (invoice.status === 'EXPIRED') return { ok: false, permanent: true, error: 'ORDER_EXPIRED' };
          return { ok: true, invoiceId: invoice.id, providerRef: invoice.id, invoiceUrl: invoice.invoice_url };
        }
       } catch (error) {
        const name = error instanceof Error ? error.name : '';
        return { ok: false, permanent: false, error:
          ['AbortError', 'TimeoutError'].includes(name) ? 'INVOICE_RECOVERY_TIMEOUT' :
          name === 'SyntaxError' ? 'INVOICE_RECOVERY_INVALID_JSON' : 'INVOICE_RECOVERY_NETWORK_ERROR' };
      }
    }

    const payload = {
      external_id: params.orderId,
      amount: params.amount,
      currency: 'IDR',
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

      const permanent = response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status);
      return {
        ok: false,
        permanent,
        error: `XENDIT_HTTP_${response.status}`,
        statusCode: response.status,
      };
    } catch (err) {
      return {
        ok: false,
        permanent: false,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'XENDIT_TIMEOUT'
            : 'XENDIT_NETWORK_ERROR',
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
            data.id === invoiceId &&
            Number.isSafeInteger(data.amount) && Number(data.amount) >= 0 &&
            data.currency === 'IDR'
          ) {
            return {
              ok: true,
              status: data.status,
              externalId: data.external_id,
              snapshot: {
                id: data.id,
                externalId: data.external_id,
                status: data.status,
                amount: Number(data.amount),
                currency: String(data.currency),
                paidAmount: typeof data.paid_amount === "number" ? data.paid_amount : undefined,
                paidAt: typeof data.paid_at === "string" ? data.paid_at : undefined,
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
    try {
      const response = await this.fetchImpl(this.baseUrl + '/invoices/' + encodeURIComponent(invoiceId) + '/expire!', {
        method: 'POST', headers: { Authorization: 'Basic ' + btoa(this.secretKey + ':'), Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return response.ok ? { ok: true } : { ok: false, permanent: response.status >= 400 && response.status < 500 && ![408,409,429].includes(response.status), error: 'XENDIT_HTTP_' + response.status, statusCode: response.status };
    } catch { return { ok: false, permanent: false, error: 'XENDIT_NETWORK_ERROR' }; }
  }
}

export class MockXenditClient implements XenditClient {
  public calls: Array<CreateInvoiceParams> = [];
  public statusCalls: Array<string> = [];
  public expiredInvoices: string[] = [];
  public expireCalls = this.expiredInvoices;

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
        currency: 'IDR',
        paidAmount: 25000,
      },
    };
  }
  async expireInvoice(invoiceId: string): Promise<ExpireInvoiceResult> {
    this.expiredInvoices.push(invoiceId); return this.behavior === 'success' ? { ok: true } : { ok: false, permanent: this.behavior === 'permanent-error', error: 'SIMULATED_EXPIRE_ERROR' };
  }
}

export function createXenditClient(env: {
  XENDIT_SECRET_KEY?: string;
  APP_ENV?: string;
}): XenditClient {
  if (env.APP_ENV === 'test') {
    return new MockXenditClient();
  }
  if (!env.XENDIT_SECRET_KEY) throw new Error('XENDIT_NOT_CONFIGURED');
  return new RealXenditClient(env.XENDIT_SECRET_KEY);
}
