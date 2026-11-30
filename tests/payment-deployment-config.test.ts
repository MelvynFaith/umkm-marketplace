import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { paymentSecrets, paymentWorkerConfig } from '../scripts/payment-deployment-config.js';

const template = JSON.parse(await readFile('services/payment/wrangler.production.jsonc', 'utf8'));
const local = JSON.parse(await readFile('services/payment/wrangler.jsonc', 'utf8'));
const source = { PAYMENT_DATABASE_URL: 'postgresql://runtime:fixture@ep-review-pooler.example.invalid/payment?sslmode=verify-full',
  PAYMENT_DATABASE_NAME: 'payment', XENDIT_SECRET_KEY: 'xnd_development_unit-fixture', XENDIT_CALLBACK_TOKEN: 'unit-fixture-callback-token-32-characters', XENDIT_TEST_MODE: 'true' };
const auth = { JWT_PUBLIC_JWK: '{"kty":"RSA","n":"fixture","e":"AQAB"}' };

test('Payment production rejects missing, placeholder and production keys before using the provider', () => {
  for (const key of [undefined, '', 'dummy', 'SB-Mid-server-REPLACE_ME', 'KEY_SANDBOX_ASLI', 'Mid-server-production', 'SB-Mid-server-']) {
    assert.throws(() => paymentSecrets({ ...source, XENDIT_SECRET_KEY: key }, auth, []), /XENDIT_TEST_KEY_REQUIRED/);
  }
  for (const mode of [undefined, 'false', 'TRUE']) assert.throws(() => paymentSecrets({ ...source, XENDIT_TEST_MODE: mode }, auth, []), /XENDIT_TEST_MODE_REQUIRED/);
});

test('Payment runtime uses its own pooled TLS database and public Auth key only', () => {
  const secrets = paymentSecrets({ ...source, PAYMENT_DIRECT_DATABASE_URL: 'migration-only' }, auth, []);
  assert.deepEqual(Object.keys(secrets).sort(), ['JWT_PUBLIC_JWK', 'PAYMENT_DATABASE_URL', 'XENDIT_CALLBACK_TOKEN', 'XENDIT_SECRET_KEY']);
  for (const url of ['', source.PAYMENT_DATABASE_URL.replace('-pooler.', '.'), source.PAYMENT_DATABASE_URL.replace('verify-full', 'require'), source.PAYMENT_DATABASE_URL.replace('/payment?', '/auth?')]) {
    assert.throws(() => paymentSecrets({ ...source, PAYMENT_DATABASE_URL: url }, auth, []), /PAYMENT_RUNTIME_/);
  }
  assert.throws(() => paymentSecrets(source, auth, [source.PAYMENT_DATABASE_URL.replace('-pooler.', '.')]), /SHARED_WITH_OTHER_SERVICE/);
  assert.throws(() => paymentSecrets(source, { JWT_PUBLIC_JWK: '{"kty":"RSA","n":"x","e":"AQAB","d":"private"}' }, []), /AUTH_PUBLIC_KEY_REQUIRED/);
});

test('Payment production keeps the Queue/Cron topology with Sandbox and internal ingress', () => {
  const config = paymentWorkerConfig(template, { accountId: 'account', issuer: 'https://issuer.example', gatewayUrl: 'https://gateway.example' }, '/absolute/payment.ts');
  assert.equal(config.name, 'umkm-payment');
  assert.equal(config.vars.APP_ENV, 'production');
  assert.equal(config.vars.XENDIT_TEST_MODE, 'true');
  assert.equal(config.vars.JWT_ISSUER, 'https://issuer.example');
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.queues, local.queues);
  assert.deepEqual(config.triggers, local.triggers);
  assert.ok(config.queues.producers.some((q: { binding: string; queue: string }) =>
    q.binding === 'PAYMENT_EXPIRY_QUEUE' && q.queue === 'order-events'));
  assert.throws(() => paymentWorkerConfig(template, {}, 'x'), /GATEWAY_PRODUCTION_STATE_REQUIRED/);
  assert.throws(() => paymentWorkerConfig({ ...template, vars: { APP_ENV: 'test' } }, { accountId: 'x', issuer: 'x', gatewayUrl: 'x' }, 'x'), /PAYMENT_TEMPLATE_INVALID/);
  assert.throws(() => paymentWorkerConfig({ ...template, queues: {} }, { accountId: 'x', issuer: 'x', gatewayUrl: 'x' }, 'x'), /PAYMENT_QUEUE_BINDINGS_REQUIRED/);
});


test('Xendit deploy rejects missing callback token and secrets in public Worker vars', () => {
  assert.throws(() => paymentSecrets({ ...source, XENDIT_CALLBACK_TOKEN: '' }, auth, []), /CALLBACK_TOKEN_REQUIRED/);
  assert.throws(() => paymentWorkerConfig({ ...template, vars: { ...template.vars, XENDIT_SECRET_KEY: 'placeholder' } }, { accountId: 'a', issuer: 'i', gatewayUrl: 'g' }, '/main.ts'), /SECRET_IN_VARS/);
});
