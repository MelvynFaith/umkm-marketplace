// Temporary operator-controlled, read-only probe. Never creates or changes invoices.
export async function probeInvoiceRecovery(secretKey: string, orderId: string, fetchImpl: typeof fetch = fetch) {
  const started = Date.now();
  try {
    const response = await fetchImpl('https://api.xendit.co/v2/invoices?external_id=' + encodeURIComponent(orderId), {
      headers: { Authorization: 'Basic ' + btoa(secretKey + ':'), Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const data: unknown = await response.json().catch(() => null);
    const code = data && typeof data === 'object' && 'error_code' in data ? String(data.error_code) : '';
    return { httpStatus: response.status, durationMs: Date.now() - started,
      invoiceCount: Array.isArray(data) ? data.length : undefined,
      responseKind: Array.isArray(data) ? 'array' : data ? 'object' : 'non-json',
      providerCode: /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : undefined };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return { durationMs: Date.now() - started,
      code: ['AbortError', 'TimeoutError'].includes(name) ? 'XENDIT_PROBE_TIMEOUT' : 'XENDIT_PROBE_NETWORK_ERROR' };
  }
}
