import { importJWK, SignJWT, jwtVerify, type JWK } from 'jose';

export type Role = 'buyer' | 'seller' | 'admin' | 'service';
export interface Identity { sub: string; role: Role; scope: string }
export interface SecurityEnv {
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  JWT_PUBLIC_JWK: string;
}
const roles: Role[] = ['buyer', 'seller', 'admin', 'service'];
const encoder = new TextEncoder();

function publicKey(env: SecurityEnv): JWK {
  const key = JSON.parse(env.JWT_PUBLIC_JWK) as JWK;
  if (key.kty !== 'RSA' || !key.n || !key.e) throw new Error('Public RSA JWK diperlukan');
  return { kty: 'RSA', n: key.n, e: key.e, kid: key.kid || 'umkm-session8', alg: 'RS256', use: 'sig' };
}

export function publicJwks(env: SecurityEnv): { keys: JWK[] } {
  return { keys: [publicKey(env)] };
}

function assertIdentity(value: unknown): asserts value is Identity {
  if (!value || typeof value !== 'object') throw new Error('Identitas tidak valid');
  const identity = value as Identity;
  if (typeof identity.sub !== 'string' || !identity.sub || identity.sub.length > 200 ||
    !roles.includes(identity.role) || typeof identity.scope !== 'string' || identity.scope.length > 1000 ||
    !/^[a-z0-9:._ -]*$/i.test(identity.scope)) throw new Error('Klaim identitas tidak valid');
}

export async function issueToken(
  identity: Identity,
  env: SecurityEnv & { JWT_PRIVATE_JWK: string },
  options: { audience?: string; expiresIn?: string } = {},
): Promise<string> {
  assertIdentity(identity);
  const jwk = JSON.parse(env.JWT_PRIVATE_JWK) as JWK;
  const published = publicKey(env);
  if (jwk.kty !== 'RSA' || !jwk.d || jwk.n !== published.n || jwk.e !== published.e) throw new Error('Pasangan RSA JWK tidak cocok');
  const key = await importJWK(jwk, 'RS256');
  return new SignJWT({ role: identity.role, scope: identity.scope })
    .setProtectedHeader({ alg: 'RS256', kid: published.kid, typ: 'JWT' })
    .setSubject(identity.sub).setIssuer(env.JWT_ISSUER).setAudience(options.audience || env.JWT_AUDIENCE)
    .setIssuedAt().setExpirationTime(options.expiresIn || '15m').sign(key);
}

export async function verifyToken(token: string, env: SecurityEnv): Promise<Identity> {
  const key = await importJWK(publicKey(env), 'RS256');
  const { payload, protectedHeader } = await jwtVerify(token, key, {
    issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, algorithms: ['RS256'],
    requiredClaims: ['sub', 'role', 'scope', 'iat', 'exp'], maxTokenAge: '15m',
  });
  if (protectedHeader.typ !== 'JWT' || typeof payload.exp !== 'number' || typeof payload.iat !== 'number' ||
    payload.exp - payload.iat > 900 || payload.exp <= payload.iat) throw new Error('Masa berlaku token tidak valid');
  const identity = { sub: payload.sub, role: payload.role, scope: payload.scope };
  assertIdentity(identity);
  return identity;
}

export function hasScope(identity: Identity | undefined, scope: string): boolean {
  return !!identity && identity.scope.split(' ').includes(scope);
}

export async function hashSecret(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function matchesSecret(value: string, hash: string): Promise<boolean> {
  if (typeof value !== 'string' || !value || !/^[a-f0-9]{64}$/i.test(hash || '')) return false;
  const actual = await hashSecret(value);
  const expected = hash.toLowerCase();
  let difference = 0;
  // Both digests have a fixed length; do not short-circuit on a matching prefix.
  for (let index = 0; index < 64; index++) difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}
