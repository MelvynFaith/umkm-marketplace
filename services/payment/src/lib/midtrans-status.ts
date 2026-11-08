const SANDBOX_BASE_URL = 'https://api.sandbox.midtrans.com';
const PRODUCTION_BASE_URL = 'https://api.midtrans.com';
const DEFAULT_TIMEOUT_MS = 5000;

export interface MidtransStatusSnapshot {
  orderId: string | null;
  transactionId: string | null;
  transactionStatus: string;
  statusCode: string | null;
  grossAmount: string | null;
  fraudStatus: string | null;
}

export type ConfirmStatusResult =
  | { ok: true; snapshot: MidtransStatusSnapshot }
  | { ok: false; transient: boolean; error: string; statusCode?: number };

export interface ConfirmStatusOptions {
  isProduction?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * Re-checks the authoritative transaction status through the Midtrans Status API.
 * The notification body alone is not trustworthy; its status is only a hint.
 */
export async function confirmStatus(
  orderId: string,
  serverKey: string,
  options: ConfirmStatusOptions = {}
): Promise<ConfirmStatusResult> {
  const baseUrl = options.isProduction ? PRODUCTION_BASE_URL : SANDBOX_BASE_URL;
  const endpoint = `${baseUrl}/v2/${encodeURIComponent(orderId)}/status`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const authHeader = `Basic ${btoa(`${serverKey}:`)}`;

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );

  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader,
      },
      signal: controller.signal,
    });

    const responseText = await response.text();

    if (!response.ok) {
      return {
        ok: false,
        transient: response.status >= 500,
        error: `MIDTRANS_STATUS_${response.status}`,
        statusCode: response.status,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      return {
        ok: false,
        transient: false,
        error: 'MIDTRANS_STATUS_INVALID_JSON',
        statusCode: response.status,
      };
    }

    if (typeof parsed !== 'object' || parsed === null) {
      return {
        ok: false,
        transient: false,
        error: 'MIDTRANS_STATUS_INVALID_RESPONSE',
        statusCode: response.status,
      };
    }

    const body = parsed as Record<string, unknown>;
    const transactionStatus = asString(body.transaction_status);

    if (!transactionStatus) {
      return {
        ok: false,
        transient: false,
        error: 'MIDTRANS_STATUS_MISSING_TRANSACTION_STATUS',
        statusCode: response.status,
      };
    }

    return {
      ok: true,
      snapshot: {
        orderId: asString(body.order_id),
        transactionId: asString(body.transaction_id),
        transactionStatus,
        statusCode: asString(body.status_code),
        grossAmount: asString(body.gross_amount),
        fraudStatus: asString(body.fraud_status),
      },
    };
  } catch (err) {
    return {
      ok: false,
      transient: true,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'MIDTRANS_STATUS_TIMEOUT'
          : `MIDTRANS_STATUS_NETWORK_ERROR: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
