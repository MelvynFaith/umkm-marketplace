import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePaymentSecrets, PaymentDeploymentError } from '../scripts/payment-deployment-config.js';

test('preparePaymentSecrets validates Xendit secret key and callback token', () => {
  assert.throws(() => preparePaymentSecrets({}, {}), PaymentDeploymentError);
  assert.throws(() => preparePaymentSecrets({}, { XENDIT_SECRET_KEY: 'invalid', XENDIT_CALLBACK_TOKEN: '1234567890123456' }), PaymentDeploymentError);
  assert.throws(() => preparePaymentSecrets({}, { XENDIT_SECRET_KEY: 'xnd_valid_key', XENDIT_CALLBACK_TOKEN: 'short' }), PaymentDeploymentError);

  const prepared = preparePaymentSecrets({}, {
    XENDIT_SECRET_KEY: 'xnd_development_dummykey123',
    XENDIT_CALLBACK_TOKEN: 'abcdef0123456789',
  });
  assert.equal(prepared.XENDIT_SECRET_KEY, 'xnd_development_dummykey123');
  assert.equal(prepared.XENDIT_CALLBACK_TOKEN, 'abcdef0123456789');
});
