import { EncryptJWT, jwtDecrypt } from 'jose';
import type { AuthEnv } from './types.js';

async function key(env: AuthEnv) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET_REQUIRED');
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.SESSION_SECRET)));
}
// This capability can only submit an appeal. It is never an application access token.
export async function reactivationTicket(userId: string, env: AuthEnv) {
  return new EncryptJWT({ purpose: 'reactivation' }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setSubject(userId).setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime('10m')
    .setIssuer(env.JWT_ISSUER).setAudience('zenta-reactivation').encrypt(await key(env));
}
export async function readReactivationTicket(token: string, env: AuthEnv) {
  const { payload } = await jwtDecrypt(token, await key(env), {
    issuer: env.JWT_ISSUER, audience: 'zenta-reactivation', maxTokenAge: '10m',
    keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
    requiredClaims: ['sub', 'jti', 'iat', 'exp'],
  });
  if (payload.purpose !== 'reactivation' || typeof payload.sub !== 'string' ||
    !payload.sub || payload.sub.length > 200 || typeof payload.jti !== 'string' ||
    !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(payload.jti)) throw new Error('INVALID_TICKET');
  return { userId: payload.sub, ticketId: payload.jti };
}
