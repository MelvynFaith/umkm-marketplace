import { orderClientScopes } from '../services/auth/src/service-scopes.js';

export class AuthDeploymentError extends Error {}
const requireValue: (value: unknown, code: string) => asserts value = (value, code) => {
  if (!value) throw new AuthDeploymentError(code);
};

// Pure preparation: preserve every existing credential and only change Auth
// storage settings and the existing Order client's scope grants.
export function prepareAuthSecrets(previous: Record<string, string>, source: Record<string, string | undefined>) {
  requireValue(source.AUTH_STORAGE === 'postgres', 'LOCAL_AUTH_POSTGRES_REQUIRED');
  requireValue(source.AUTH_DATABASE_URL && source.AUTH_DATABASE_NAME, 'AUTH_RUNTIME_DATABASE_REQUIRED');
  let connection: URL;
  try { connection = new URL(source.AUTH_DATABASE_URL); } catch { throw new AuthDeploymentError('AUTH_RUNTIME_URL_INVALID'); }
  requireValue(['postgres:', 'postgresql:'].includes(connection.protocol) && connection.username && connection.password &&
    decodeURIComponent(connection.pathname.slice(1)) === source.AUTH_DATABASE_NAME &&
    connection.searchParams.get('sslmode') === 'verify-full', 'AUTH_RUNTIME_TARGET_OR_TLS_INVALID');
  requireValue(!Object.hasOwn(previous, 'AUTH_DIRECT_DATABASE_URL'), 'MIGRATION_CREDENTIAL_IN_RUNTIME_CONFIG');
  for (const name of ['JWT_PRIVATE_JWK', 'JWT_PUBLIC_JWK', 'SESSION_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'])
    requireValue(typeof previous[name] === 'string' && previous[name], 'EXISTING_AUTH_CREDENTIALS_REQUIRED');
  let clients: Array<{ clientId: string; secretHash: string; scopes: string[] }>;
  let admins: unknown;
  try { clients = JSON.parse(previous.SERVICE_CLIENTS_JSON); admins = JSON.parse(source.ADMIN_GOOGLE_SUBJECTS ?? previous.ADMIN_GOOGLE_SUBJECTS ?? '[]'); }
  catch { throw new AuthDeploymentError('AUTH_REGISTRY_INVALID'); }
  requireValue(Array.isArray(admins) && admins.length <= 100 && admins.every(s => typeof s === 'string' && s.length > 0 && s.length <= 255), 'ADMIN_SUBJECTS_INVALID');
  requireValue(Array.isArray(clients) && clients.every(c => c && typeof c.clientId === 'string' && c.clientId &&
    /^[a-f0-9]{64}$/i.test(c.secretHash) && Array.isArray(c.scopes) && c.scopes.every(s => typeof s === 'string')) &&
    new Set(clients.map(c => c.clientId)).size === clients.length, 'SERVICE_CLIENT_REGISTRY_INVALID');
  const order = clients.find(c => c.clientId === 'order-service');
  requireValue(order, 'EXISTING_ORDER_CLIENT_REQUIRED');
  order.scopes = [...new Set([...order.scopes, ...orderClientScopes])];
  return { ...previous, AUTH_STORAGE: 'postgres', AUTH_DATABASE_URL: source.AUTH_DATABASE_URL,
    ADMIN_GOOGLE_SUBJECTS: JSON.stringify(admins), SERVICE_CLIENTS_JSON: JSON.stringify(clients) };
}
