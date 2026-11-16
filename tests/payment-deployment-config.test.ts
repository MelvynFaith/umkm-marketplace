import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PaymentDeploymentError,
  preparePaymentSecrets,
} from '../scripts/payment-deployment-config.js';

test('Payment deployment prep requires Xendit secrets without requiring a Midtrans key', () => {
  const previous = { PAYMENT_DATABASE_URL: 'postgresql://runtime@db.example.test/payment' };
  const source = {
    XENDIT_SECRET_KEY: 'xnd_development_fixture',
    XENDIT_CALLBACK_TOKEN: 'callback-token-fixture-123',
  };
  const prepared = preparePaymentSecrets(previous, source);
  assert.equal(prepared.XENDIT_SECRET_KEY, source.XENDIT_SECRET_KEY);
  assert.equal(prepared.XENDIT_CALLBACK_TOKEN, source.XENDIT_CALLBACK_TOKEN);
  assert.equal(prepared.PAYMENT_DATABASE_URL, previous.PAYMENT_DATABASE_URL);
  assert.deepEqual(previous, { PAYMENT_DATABASE_URL: 'postgresql://runtime@db.example.test/payment' });
});

test('Payment deployment prep rejects missing or placeholder Xendit secrets', () => {
  const source = {
    XENDIT_SECRET_KEY: 'xnd_development_fixture',
    XENDIT_CALLBACK_TOKEN: 'callback-token-fixture-123',
  };
  assert.throws(
    () => preparePaymentSecrets({}, { ...source, XENDIT_SECRET_KEY: undefined }),
    error => error instanceof PaymentDeploymentError && error.message === 'XENDIT_SECRET_KEY_REQUIRED'
  );
  assert.throws(
    () => preparePaymentSecrets({}, { ...source, XENDIT_CALLBACK_TOKEN: 'REPLACE_ME' }),
    error => error instanceof PaymentDeploymentError && error.message === 'XENDIT_CALLBACK_TOKEN_REQUIRED'
  );
});
