export class PaymentDeploymentError extends Error {}
const need: (condition: unknown, code: string) => asserts condition = (condition, code) => {
  if (!condition) throw new PaymentDeploymentError(code);
};

interface State { accountId?: string; issuer?: string; gatewayUrl?: string }
export interface PaymentSecrets { JWT_PUBLIC_JWK: string; PAYMENT_DATABASE_URL: string; MIDTRANS_SERVER_KEY: string }

export function paymentWorkerConfig(template: any, state: State, main: string) {
  need(state.accountId && state.issuer && state.gatewayUrl, 'GATEWAY_PRODUCTION_STATE_REQUIRED');
  need(template?.name === 'umkm-payment' && template.vars?.APP_ENV === 'production', 'PAYMENT_TEMPLATE_INVALID');
  need(template.queues?.producers?.some((q: any) => q.binding === 'PAYMENT_QUEUE' && q.queue === 'payment-events') &&
    template.queues?.consumers?.some((q: any) => q.queue === 'order-events'), 'PAYMENT_QUEUE_BINDINGS_REQUIRED');
  return { ...template, main, account_id: state.accountId, workers_dev: false, preview_urls: false,
    vars: { ...template.vars, JWT_ISSUER: state.issuer, MIDTRANS_IS_PRODUCTION: 'false' } };
}

function databaseKey(value: string | undefined) {
  try {
    const url = new URL(value || '');
    return `${url.hostname.replace('-pooler.', '.')}/${decodeURIComponent(url.pathname.slice(1))}`;
  } catch { return undefined; }
}

export function paymentSecrets(source: Record<string, string | undefined>, auth: Record<string, string | undefined>, otherDatabaseUrls: Array<string | undefined>): PaymentSecrets {
  need(source.MIDTRANS_IS_PRODUCTION === 'false', 'MIDTRANS_SANDBOX_REQUIRED');
  const key = source.MIDTRANS_SERVER_KEY;
  need(key && /^SB-Mid-server-\S+$/.test(key) && !/replace|dummy|placeholder|example|key_sandbox_asli/i.test(key), 'MIDTRANS_SANDBOX_KEY_REQUIRED');
  let url: URL;
  try { url = new URL(source.PAYMENT_DATABASE_URL || ''); } catch { throw new PaymentDeploymentError('PAYMENT_RUNTIME_URL_INVALID'); }
  need(['postgres:', 'postgresql:'].includes(url.protocol) && url.username && url.password && url.hostname.includes('-pooler.') &&
    url.searchParams.get('sslmode') === 'verify-full' && source.PAYMENT_DATABASE_NAME &&
    decodeURIComponent(url.pathname.slice(1)) === source.PAYMENT_DATABASE_NAME, 'PAYMENT_RUNTIME_TARGET_OR_TLS_INVALID');
  need(!otherDatabaseUrls.some(other => other && databaseKey(other) === databaseKey(url.href)), 'PAYMENT_DATABASE_SHARED_WITH_OTHER_SERVICE');
  let publicKey;
  try { publicKey = JSON.parse(auth.JWT_PUBLIC_JWK || ''); } catch { throw new PaymentDeploymentError('AUTH_PUBLIC_KEY_REQUIRED'); }
  need(publicKey?.kty === 'RSA' && publicKey.n && publicKey.e && !publicKey.d, 'AUTH_PUBLIC_KEY_REQUIRED');
  return { JWT_PUBLIC_JWK: auth.JWT_PUBLIC_JWK!, PAYMENT_DATABASE_URL: url.href, MIDTRANS_SERVER_KEY: key };
}
