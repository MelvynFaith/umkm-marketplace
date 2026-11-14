import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RealXenditClient,
  MockXenditClient,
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
