import {test} from 'node:test';
import assert from 'node:assert/strict';
import {probeInvoiceRecovery} from '../services/payment/src/lib/xendit-diagnostics.js';
test('Xendit diagnostic performs only a read and emits metadata without secrets or invoice contents', async () => {
  let calls = 0;
  const result = await probeInvoiceRecovery('private-unit-key', 'order-id', (async (url, init) => {
    calls++; assert.match(String(url), /external_id=order-id/); assert.equal(init?.method, undefined);
    return Response.json([{id:'private-invoice',invoice_url:'private-checkout'}]);
  }) as typeof fetch);
  assert.equal(calls,1); assert.equal(result.httpStatus,200); assert.equal(result.invoiceCount,1);
  assert.doesNotMatch(JSON.stringify(result), /private-/);
});
test('Xendit diagnostic preserves safe rejection codes and excludes arbitrary provider strings', async () => {
  const result = await probeInvoiceRecovery('private-key','order',(async () => Response.json({error_code:'API_KEY_FORBIDDEN',message:'private-details'},{status:403})) as typeof fetch);
  assert.equal(result.httpStatus,403);assert.equal(result.providerCode,'API_KEY_FORBIDDEN');
  assert.doesNotMatch(JSON.stringify(result),/private-/);
});
test('Xendit diagnostic classifies timeout without logging exception details', async () => {
  const result = await probeInvoiceRecovery('private-key','order',(async () => {const error=new Error('private-details');error.name='TimeoutError';throw error;}) as typeof fetch);
  assert.equal(result.code,'XENDIT_PROBE_TIMEOUT');assert.doesNotMatch(JSON.stringify(result),/private-/);
});
