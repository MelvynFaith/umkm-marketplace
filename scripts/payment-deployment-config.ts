export class PaymentDeploymentError extends Error {}
const need: (condition: unknown, code: string) => asserts condition = (condition, code) => {
  if (!condition) throw new PaymentDeploymentError(code);
};

interface State { accountId?: string; issuer?: string; gatewayUrl?: string }
export interface PaymentSecrets { JWT_PUBLIC_JWK: string; PAYMENT_DATABASE_URL: string; XENDIT_SECRET_KEY: string; XENDIT_CALLBACK_TOKEN: string }

export function paymentWorkerConfig(template: any, state: State, main: string) {
  need(state.accountId && state.issuer && state.gatewayUrl, 'GATEWAY_PRODUCTION_STATE_REQUIRED');
  need(template?.name === 'umkm-payment' && template.vars?.APP_ENV === 'production', 'PAYMENT_TEMPLATE_INVALID');
  need(template.queues?.producers?.some((q: any) => q.binding === 'PAYMENT_QUEUE' && q.queue === 'payment-events') &&
    template.queues?.producers?.some((q: any) => q.binding === 'PAYMENT_EXPIRY_QUEUE' && q.queue === 'order-events') &&
    template.queues?.consumers?.some((q: any) => q.queue === 'order-events'), 'PAYMENT_QUEUE_BINDINGS_REQUIRED');
  need(!Object.keys(template.vars ?? {}).some(name => /SECRET|TOKEN|KEY/.test(name)), 'PAYMENT_SECRET_IN_VARS');
  return { ...template, main, account_id: state.accountId, workers_dev: false, preview_urls: false,
    vars: { ...template.vars, JWT_ISSUER: state.issuer, PAYMENT_PROVIDER: 'xendit', XENDIT_TEST_MODE: 'true' } };
}

function databaseKey(value: string | undefined) {
  try {
    const url = new URL(value || '');
    return `${url.hostname.replace('-pooler.', '.')}/${decodeURIComponent(url.pathname.slice(1))}`;
  } catch { return undefined; }
}

export function paymentSecrets(source: Record<string, string | undefined>, auth: Record<string, string | undefined>, otherDatabaseUrls: Array<string | undefined>): PaymentSecrets {
  need(source.XENDIT_TEST_MODE === 'true', 'XENDIT_TEST_MODE_REQUIRED');
  const key = source.XENDIT_SECRET_KEY;
  need(key && /^xnd_development_\S+$/.test(key) && !/replace|dummy|placeholder|example/i.test(key), 'XENDIT_TEST_KEY_REQUIRED');
  const callback = source.XENDIT_CALLBACK_TOKEN;
  need(callback && callback.length >= 16 && !/\s|replace|dummy|placeholder|example/i.test(callback), 'XENDIT_CALLBACK_TOKEN_REQUIRED');
  let url: URL;
  try { url = new URL(source.PAYMENT_DATABASE_URL || ''); } catch { throw new PaymentDeploymentError('PAYMENT_RUNTIME_URL_INVALID'); }
  need(['postgres:', 'postgresql:'].includes(url.protocol) && url.username && url.password && url.hostname.includes('-pooler.') &&
    url.searchParams.get('sslmode') === 'verify-full' && source.PAYMENT_DATABASE_NAME &&
    decodeURIComponent(url.pathname.slice(1)) === source.PAYMENT_DATABASE_NAME, 'PAYMENT_RUNTIME_TARGET_OR_TLS_INVALID');
  need(!otherDatabaseUrls.some(other => other && databaseKey(other) === databaseKey(url.href)), 'PAYMENT_DATABASE_SHARED_WITH_OTHER_SERVICE');
  let publicKey;
  try { publicKey = JSON.parse(auth.JWT_PUBLIC_JWK || ''); } catch { throw new PaymentDeploymentError('AUTH_PUBLIC_KEY_REQUIRED'); }
  need(publicKey?.kty === 'RSA' && publicKey.n && publicKey.e && !publicKey.d, 'AUTH_PUBLIC_KEY_REQUIRED');
  return { JWT_PUBLIC_JWK: auth.JWT_PUBLIC_JWK!, PAYMENT_DATABASE_URL: url.href, XENDIT_SECRET_KEY: key, XENDIT_CALLBACK_TOKEN: callback };
}
