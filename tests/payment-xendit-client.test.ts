import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RealXenditClient,
  MockXenditClient,
  createXenditClient,
  verifyCallbackToken,
} from '../services/payment/src/lib/xendit-client.js';

test('verifyCallbackToken rejects missing or mismatched token and accepts match', () => {
  const secret = 'valid-callback-token-12345';
  assert.equal(verifyCallbackToken(secret, secret), true);
  assert.equal(verifyCallbackToken('wrong-token', secret), false);
  assert.equal(verifyCallbackToken(undefined, secret), false);
  assert.equal(verifyCallbackToken(secret, undefined), false);
  assert.equal(verifyCallbackToken('', secret), false);
});

test('RealXenditClient.createInvoice sends Basic auth and expected payload', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: any, init: any) => {
    calls.push({ url: String(input), init: init as RequestInit });
    return new Response(
      JSON.stringify({
        id: 'inv_12345',
        external_id: 'order-123',
        invoice_url: 'https://checkout.xendit.co/v2/inv_12345',
        status: 'PENDING',
        amount: 50000,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
  const result = await client.createInvoice({
    orderId: 'order-123',
    amount: 50000,
    expiresAt: new Date(Date.now() + 3600000),
    buyerId: 'buyer-001',
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.invoiceId, 'inv_12345');
    assert.equal(result.invoiceUrl, 'https://checkout.xendit.co/v2/inv_12345');
    assert.equal(result.providerRef, 'inv_12345');
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.xendit.co/v2/invoices');
  assert.equal(calls[0].init.method, 'POST');
  const authHeader = (calls[0].init.headers as Record<string, string>).Authorization;
  assert.equal(authHeader, `Basic ${btoa('xnd_development_dummykey:')}`);
  assert.equal(
    (calls[0].init.headers as Record<string, string>)['User-Agent'],
    'Cloudflare-Worker'
  );
  const payload = JSON.parse(String(calls[0].init.body));
  assert.equal(payload.external_id, 'order-123');
  assert.equal(payload.amount, 50000);
});

test('RealXenditClient logs fetch errors and returns a network error', async () => {
  const loggedErrors: Array<Parameters<typeof console.error>> = [];
  const originalConsoleError = console.error;
  console.error = (...args: Parameters<typeof console.error>) => {
    loggedErrors.push(args);
  };

  try {
    const fetchImpl = (async () => {
      throw new Error('socket reset');
    }) as unknown as typeof fetch;
    const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
    const result = await client.createInvoice({
      orderId: 'order-network-error',
      amount: 50000,
      expiresAt: new Date(Date.now() + 3600000),
      buyerId: 'buyer-001',
    });

    assert.deepEqual(result, {
      ok: false,
      permanent: false,
      error: 'XENDIT_NETWORK_ERROR: socket reset',
    });
    assert.equal(loggedErrors.length, 1);
    assert.equal(loggedErrors[0][0], '[Xendit Client] Fetch failed:');
    assert.equal((loggedErrors[0][1] as Error).message, 'socket reset');
  } finally {
    console.error = originalConsoleError;
  }
});

test('RealXenditClient uses the remaining expiry duration without a 60-second minimum', async () => {
  let payload: Record<string, unknown> | undefined;
  const fetchImpl = (async (_input: any, init: any) => {
    payload = JSON.parse(String(init.body));
    return Response.json({
      id: 'inv-short-lived',
      invoice_url: 'https://checkout.xendit.co/v2/inv_short-lived',
    });
  }) as unknown as typeof fetch;
  const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
  const result = await client.createInvoice({
    orderId: 'order-short-lived',
    amount: 50000,
    expiresAt: new Date(Date.now() + 30000),
    buyerId: 'buyer-001',
  });
  assert.equal(result.ok, true);
  assert.ok(Number(payload?.invoice_duration) >= 1);
  assert.ok(Number(payload?.invoice_duration) < 60);
});

test('RealXenditClient does not create invoices whose expiry has passed', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return Response.json({});
  }) as unknown as typeof fetch;
  const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
  const result = await client.createInvoice({
    orderId: 'expired-order',
    amount: 50000,
    expiresAt: new Date(Date.now() - 1000),
    buyerId: 'buyer-001',
  });
  assert.deepEqual(result, { ok: false, permanent: true, error: 'INVOICE_ALREADY_EXPIRED' });
  assert.equal(calls, 0);
});

test('RealXenditClient expires an invoice through the Xendit invoice endpoint', async () => {
  let request: { url: string; method: string | undefined } | undefined;
  const fetchImpl = (async (input: any, init: any) => {
    request = { url: String(input), method: init.method };
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
  assert.deepEqual(await client.expireInvoice('invoice/123'), { ok: true });
  assert.deepEqual(request, {
    url: 'https://api.xendit.co/v2/invoices/invoice%2F123/expire!',
    method: 'POST',
  });
});

test('RealXenditClient.getInvoiceStatus queries invoice by id', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: any, init: any) => {
    calls.push({ url: String(input), init: init as RequestInit });
    return new Response(
      JSON.stringify({
        id: 'inv_12345',
        external_id: 'order-123',
        status: 'PAID',
        amount: 50000,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const client = new RealXenditClient('xnd_development_dummykey', { fetchImpl });
  const result = await client.getInvoiceStatus('inv_12345');

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.status, 'PAID');
    assert.equal(result.externalId, 'order-123');
  }
  assert.equal(calls[0].url, 'https://api.xendit.co/v2/invoices/inv_12345');
  assert.equal(calls[0].init.method, 'GET');
});

test('MockXenditClient returns simulated success and records calls', async () => {
  const mock = new MockXenditClient('success');
  const result = await mock.createInvoice({
    orderId: 'order-999',
    amount: 75000,
    expiresAt: new Date(),
    buyerId: 'buyer-999',
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.match(result.invoiceId, /^mock-inv-order-999/);
    assert.match(result.invoiceUrl, /^https:\/\/mock\.xendit\.co\/v2\/inv\//);
  }
  assert.equal(mock.calls.length, 1);
});

test('createXenditClient fails closed outside tests when the key is missing', () => {
  assert.throws(() => createXenditClient({ APP_ENV: 'production' }), {
    message: 'XENDIT_SECRET_KEY_REQUIRED',
  });
  assert.ok(createXenditClient({ APP_ENV: 'test' }) instanceof MockXenditClient);
});
