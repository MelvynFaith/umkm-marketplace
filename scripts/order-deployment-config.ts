import { matchesSecret } from '../packages/security/src/index.js';
import { orderClientScopes } from '../services/auth/src/service-scopes.js';

export class OrderDeploymentError extends Error {}
const need: (condition: unknown, code: string) => asserts condition = (condition, code) => {
  if (!condition) throw new OrderDeploymentError(code);
};

export interface ProductionState { accountId?: string; issuer?: string; gatewayUrl?: string }
export interface OrderSecrets { JWT_PUBLIC_JWK: string; ORDER_DATABASE_URL: string; ORDER_CLIENT_ID: string; ORDER_CLIENT_SECRET: string }

// The production template plus the account and JWT issuer recorded by the gateway deployment.
export function orderWorkerConfig(template: any, state: ProductionState, main: string) {
  need(state.accountId && state.issuer && state.gatewayUrl, 'GATEWAY_PRODUCTION_STATE_REQUIRED');
  need(template?.name === 'umkm-order' && template.vars?.APP_ENV === 'production', 'ORDER_TEMPLATE_INVALID');
  const services: Array<{ binding: string; service: string }> = template.services || [];
  need(services.some(s => s.binding === 'AUTH') && services.some(s => s.binding === 'CATALOG'), 'ORDER_TEMPLATE_BINDINGS_REQUIRED');
  return { ...template, main, account_id: state.accountId, workers_dev: false, preview_urls: false,
    vars: { ...template.vars, JWT_ISSUER: state.issuer } };
}

// Neon serves every database of a branch from one endpoint; the pooled host only adds "-pooler".
function databaseKey(value: string | undefined): string | undefined {
  try {
    const url = new URL(value || '');
    return `${url.hostname.replace('-pooler.', '.')}/${decodeURIComponent(url.pathname.slice(1))}`;
  } catch { return undefined; }
}

// Runtime secrets only. The direct (migration) URL never reaches the Worker, the database must be
// Order's own, and the client secret must match the hash Auth already holds for order-service.
export async function orderSecrets(source: Record<string, string | undefined>, auth: Record<string, string | undefined>,
  clientSecret: string | undefined, otherDatabaseUrls: Array<string | undefined>): Promise<OrderSecrets> {
  let url: URL;
  try { url = new URL(source.ORDER_DATABASE_URL || ''); } catch { throw new OrderDeploymentError('ORDER_RUNTIME_URL_INVALID'); }
  need(['postgres:', 'postgresql:'].includes(url.protocol) && url.username && url.password && url.hostname.includes('-pooler.') &&
    url.searchParams.get('sslmode') === 'verify-full' && source.ORDER_DATABASE_NAME &&
    decodeURIComponent(url.pathname.slice(1)) === source.ORDER_DATABASE_NAME, 'ORDER_RUNTIME_TARGET_OR_TLS_INVALID');
  const own = databaseKey(url.href);
  need(!otherDatabaseUrls.some(other => other && databaseKey(other) === own), 'ORDER_DATABASE_SHARED_WITH_OTHER_SERVICE');
  need(typeof auth.JWT_PUBLIC_JWK === 'string' && auth.JWT_PUBLIC_JWK.includes('"kty"'), 'AUTH_PUBLIC_KEY_REQUIRED');
  let clients: unknown;
  try { clients = JSON.parse(auth.SERVICE_CLIENTS_JSON || ''); } catch { throw new OrderDeploymentError('SERVICE_CLIENT_REGISTRY_INVALID'); }
  const order = Array.isArray(clients) ? clients.find(c => c?.clientId === 'order-service') : undefined;
  need(order && Array.isArray(order.scopes) && orderClientScopes.every(scope => order.scopes.includes(scope)), 'ORDER_CLIENT_SCOPES_REQUIRED');
  need(clientSecret && await matchesSecret(clientSecret, order.secretHash), 'ORDER_CLIENT_SECRET_MISMATCH');
  return { JWT_PUBLIC_JWK: auth.JWT_PUBLIC_JWK, ORDER_DATABASE_URL: source.ORDER_DATABASE_URL!, ORDER_CLIENT_ID: 'order-service', ORDER_CLIENT_SECRET: clientSecret };
}
