export interface CreateSnapParams {
  orderId: string;
  amount: number;
  expiresAt: Date;
  buyerId: string;
}

export interface MockMidtransCall {
  orderId: string;
  amount: number;
  expiresAt: Date;
}

export type CreateSnapResult =
  | { ok: true; token: string; redirectUrl: string; providerRef: string }
  | { ok: false; permanent: boolean; error: string; statusCode?: number };

export interface MidtransClient {
  createSnapTransaction(params: CreateSnapParams): Promise<CreateSnapResult>;
}

export class RealMidtransClient implements MidtransClient {
  constructor(private serverKey: string, private isProduction: boolean = false) {}

  async createSnapTransaction(params: CreateSnapParams): Promise<CreateSnapResult> {
    const endpoint = this.isProduction
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions';

    const now = Date.now();
    const expiryTimestamp = params.expiresAt.getTime();
    const durationMinutes = Math.max(1, Math.ceil((expiryTimestamp - now) / 60000));

    const payload = {
      transaction_details: {
        order_id: params.orderId,
        gross_amount: params.amount,
      },
      expiry: {
        start_time: new Date(now).toISOString(),
        unit: 'minutes',
        duration: durationMinutes,
      },
      customer_details: {
        user_id: params.buyerId,
      },
    };

    const authHeader = `Basic ${btoa(this.serverKey + ':')}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(endpoint, {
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
      try {
        if (response.ok) {
          const responseData: unknown = JSON.parse(responseText);
          if (
            typeof responseData !== 'object' ||
            responseData === null ||
            !('token' in responseData) ||
            typeof responseData.token !== 'string' ||
            !('redirect_url' in responseData) ||
            typeof responseData.redirect_url !== 'string'
          ) {
            return {
              ok: false,
              permanent: false,
              error: 'Invalid Midtrans Snap response',
              statusCode: response.status,
            };
          }

          return {
            ok: true,
            token: responseData.token,
            redirectUrl: responseData.redirect_url,
            providerRef: responseData.token,
          };
        }
      } catch {
        if (response.ok) {
          return {
            ok: false,
            permanent: false,
            error: 'Invalid JSON from Midtrans Snap',
            statusCode: response.status,
          };
        }
      }

      if (response.status >= 400 && response.status < 500) {
        return {
          ok: false,
          permanent: true,
          error: responseText || `Midtrans client error (${response.status})`,
          statusCode: response.status,
        };
      }

      return {
        ok: false,
        permanent: false,
        error: responseText || `Midtrans upstream error (${response.status})`,
        statusCode: response.status,
      };
    } catch (err) {
      return {
        ok: false,
        permanent: false,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'MIDTRANS_TIMEOUT'
            : `MIDTRANS_NETWORK_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class MockMidtransClient implements MidtransClient {
  public calls: Array<MockMidtransCall> = [];

  constructor(
    public behavior: 'success' | 'transient-error' | 'permanent-error' = 'success',
    calls?: Array<MockMidtransCall>
  ) {
    if (calls) {
      this.calls = calls;
    }
  }

  async createSnapTransaction(params: CreateSnapParams): Promise<CreateSnapResult> {
    this.calls.push({
      orderId: params.orderId,
      amount: params.amount,
      expiresAt: params.expiresAt,
    });

    if (this.behavior === 'transient-error') {
      return {
        ok: false,
        permanent: false,
        error: 'SIMULATED_TIMEOUT',
      };
    }

    if (this.behavior === 'permanent-error') {
      return {
        ok: false,
        permanent: true,
        error: 'SIMULATED_INVALID_REQUEST',
        statusCode: 400,
      };
    }

    return {
      ok: true,
      token: `mock-token-${params.orderId}`,
      redirectUrl: `https://mock.midtrans/redirect/${params.orderId}`,
      providerRef: `mock-token-${params.orderId}`,
    };
  }
}

export function createMidtransClient(env: {
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
  APP_ENV?: string;
}): MidtransClient {
  if (!env.MIDTRANS_SERVER_KEY || env.APP_ENV === 'test') {
    return new MockMidtransClient();
  }
  return new RealMidtransClient(
    env.MIDTRANS_SERVER_KEY,
    env.MIDTRANS_IS_PRODUCTION === 'true'
  );
}
