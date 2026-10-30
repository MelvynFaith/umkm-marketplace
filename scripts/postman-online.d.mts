import type { JSONWebKeySet, JWTPayload } from 'jose';

export function validateLoginToken(
  token: string,
  keys: JSONWebKeySet,
  issuer: string,
  audience: string,
  role: 'buyer' | 'seller',
): Promise<JWTPayload>;
