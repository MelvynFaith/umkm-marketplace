import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RealXenditClient,
  MockXenditClient,
  verifyCallbackToken, createXenditClient,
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
        amount: 50000, currency: 'IDR', paid_amount: 50000,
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
  const payload = JSON.parse(String(calls[0].init.body));
  assert.equal(payload.external_id, 'order-123');
  assert.equal(payload.amount, 50000);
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
        amount: 50000, currency: 'IDR', paid_amount: 50000,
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


test('Xendit rejects expired invoices and never extends a near deadline to 60 seconds', async () => {
  let calls = 0; let duration = 0;
  const client = new RealXenditClient('unit-key', { fetchImpl: (async (_url, init) => {
    calls++; duration = JSON.parse(String(init?.body)).invoice_duration;
    return new Response(JSON.stringify({ id: 'invoice', invoice_url: 'https://checkout-staging.xendit.co/web/invoice' }));
  }) as typeof fetch });
  const params = { orderId: 'order', buyerId: 'buyer', amount: 10000, expiresAt: new Date(Date.now() - 1000) };
  assert.equal((await client.createInvoice(params)).ok, false); assert.equal(calls, 0);
  assert.equal((await client.createInvoice({ ...params, expiresAt: new Date(Date.now() + 20000) })).ok, true);
  assert.ok(duration > 0 && duration < 20); assert.equal(calls, 1);
});

test('Xendit expiration uses provider endpoint and production never silently selects mocks', async () => {
  let url = '';
  const client = new RealXenditClient('unit-key', { fetchImpl: (async input => { url = String(input); return new Response('{}'); }) as typeof fetch });
  assert.equal((await client.expireInvoice('invoice/id')).ok, true);
  assert.equal(url, 'https://api.xendit.co/invoices/invoice%2Fid/expire!');
  assert.throws(() => createXenditClient({ APP_ENV: 'production' }), /XENDIT_NOT_CONFIGURED/);
});


test('Xendit retry recovers existing invoice after a lost create response without another POST', async () => {
  const requests: string[] = [];
  const client = new RealXenditClient('unit-key', { fetchImpl: (async (input, init) => {
    requests.push((init?.method ?? 'GET') + ' ' + input);
    return Response.json([{ id: 'existing', external_id: 'order-retry', amount: 10000, currency: 'IDR', status: 'PENDING', invoice_url: 'https://checkout-staging.xendit.co/web/existing' }]);
  }) as typeof fetch });
  const result = await client.createInvoice({ orderId: 'order-retry', buyerId: 'buyer', amount: 10000, expiresAt: new Date(Date.now() + 60000), retry: true });
  assert.equal(result.ok, true); assert.equal(requests.length, 1);
  assert.ok(requests[0].includes('/v2/invoices?external_id=order-retry'));
});

test('Xendit rate limits are retriable and do not expose provider response bodies', async () => {
  const client = new RealXenditClient('unit-key', { fetchImpl: (async () => new Response('sensitive provider details', { status: 429 })) as typeof fetch });
  const result = await client.createInvoice({ orderId: 'order', buyerId: 'buyer', amount: 10000, expiresAt: new Date(Date.now() + 60000) });
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.permanent, false); assert.equal(result.error, 'XENDIT_HTTP_429'); }
});


test('Xendit recovery keeps safe HTTP failure status and never creates an invoice after failed lookup', async () => {
  const methods: string[] = [];
  const client = new RealXenditClient('unit-key', { fetchImpl: (async (_input, init) => {
    methods.push(init?.method ?? 'GET');
    return new Response('private-provider-body', { status: 403 });
  }) as typeof fetch });
  const result = await client.createInvoice({ orderId: 'order-retry', buyerId: 'buyer', amount: 10000,
    expiresAt: new Date(Date.now() + 60000), retry: true });
  assert.deepEqual(result, { ok: false, permanent: false, error: 'INVOICE_RECOVERY_HTTP_403', statusCode: 403 });
  assert.deepEqual(methods, ['GET']);
});

for (const [name, expected] of [['TimeoutError', 'INVOICE_RECOVERY_TIMEOUT'], ['AbortError', 'INVOICE_RECOVERY_TIMEOUT'],
  ['TypeError', 'INVOICE_RECOVERY_NETWORK_ERROR'], ['SyntaxError', 'INVOICE_RECOVERY_INVALID_JSON']]) {
  test('Xendit recovery distinguishes ' + name + ' without exposing exception details', async () => {
    const client = new RealXenditClient('unit-key', { fetchImpl: (async () => {
      const error = new Error('private-connection-details'); error.name = name; throw error;
    }) as typeof fetch });
    const result = await client.createInvoice({ orderId: 'order-retry', buyerId: 'buyer', amount: 10000,
      expiresAt: new Date(Date.now() + 60000), retry: true });
    assert.deepEqual(result, { ok: false, permanent: false, error: expected });
  });
}

test('Xendit recovery creates only after an authoritative empty lookup', async () => {
  const methods: string[] = [];
  const client = new RealXenditClient('unit-key', { fetchImpl: (async (_input, init) => {
    methods.push(init?.method ?? 'GET');
    return methods.length === 1 ? Response.json([]) : Response.json({ id: 'new-invoice', invoice_url: 'https://checkout-staging.xendit.co/web/new-invoice' });
  }) as typeof fetch });
  const result = await client.createInvoice({ orderId: 'order-retry', buyerId: 'buyer', amount: 10000,
    expiresAt: new Date(Date.now() + 60000), retry: true });
  assert.equal(result.ok, true); assert.deepEqual(methods, ['GET', 'POST']);
});


test('default Xendit fetch keeps the global receiver required by Workers across all provider operations', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async function(this: unknown, input, init) {
    assert.equal(this, globalThis, 'Workers global fetch rejects a client instance as its receiver');
    calls++;
    const url = String(input);
    if (url.includes('?external_id=')) return Response.json([]);
    if (url.endsWith('/expire!')) return Response.json({});
    return Response.json({ id: 'invoice', external_id: 'order', amount: 10000, currency: 'IDR', status: 'PENDING', invoice_url: 'https://checkout-staging.xendit.co/web/invoice' });
  }) as typeof fetch;
  try {
    const client = new RealXenditClient('unit-key');
    assert.equal((await client.createInvoice({ orderId: 'order', buyerId: 'buyer', amount: 10000,
      expiresAt: new Date(Date.now() + 60000), retry: true })).ok, true);
    assert.equal((await client.getInvoiceStatus('invoice')).ok, true);
    assert.equal((await client.expireInvoice('invoice')).ok, true);
    assert.equal(calls, 4);
  } finally { globalThis.fetch = original; }
});
