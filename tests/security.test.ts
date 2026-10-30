import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT, importJWK } from 'jose';
import { hashSecret, matchesSecret, issueToken, verifyToken, publicJwks, hasScope, type SecurityEnv } from '../packages/security/src/index.js';

let env: SecurityEnv & { JWT_PRIVATE_JWK: string };
before(async () => {
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = {
    JWT_ISSUER: 'https://auth.example.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'test-key' }),
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'test-key' }),
  };
});
const seller = { sub: 'seller-1', role: 'seller' as const, scope: 'read:catalog write:catalog' };

test('JWT issuer signs RS256 identity with 15-minute expiry and no private key in JWKS', async () => {
  const token = await issueToken(seller, env);
  assert.deepEqual(await verifyToken(token, env), seller);
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  assert.equal(claims.exp - claims.iat, 900);
  // Even accidentally supplying a private JWK as a public JWK must never publish private members.
  const jwks = publicJwks({ ...env, JWT_PUBLIC_JWK: env.JWT_PRIVATE_JWK });
  assert.equal(jwks.keys[0].d, undefined);
  assert.equal(jwks.keys[0].p, undefined);
  assert.equal(jwks.keys[0].alg, 'RS256');
  assert.equal(hasScope(seller, 'write:catalog'), true);
  assert.equal(hasScope(undefined, 'read:catalog'), false);
});

test('tampered, expired, wrong issuer/audience and overlong lifetime tokens are rejected', async () => {
  const good = await issueToken(seller, env);
  const pieces = good.split('.');
  pieces[1] = Buffer.from(JSON.stringify({ ...seller, role: 'admin' })).toString('base64url');
  await assert.rejects(() => verifyToken(pieces.join('.'), env));
  for (const signed of [
    await issueToken(seller, env, { expiresIn: '-1s' }),
    await issueToken(seller, env, { audience: 'another-api' }),
    await issueToken(seller, { ...env, JWT_ISSUER: 'https://wrong.example.test' }),
    await issueToken(seller, env, { expiresIn: '30m' }),
  ]) await assert.rejects(() => verifyToken(signed, env));
});

test('valid signature cannot substitute malformed identity claims', async () => {
  const privateKey = await importJWK(JSON.parse(env.JWT_PRIVATE_JWK), 'RS256');
  for (const body of [{ role: 'root', scope: 'read:catalog' }, { role: 'seller', scope: ['write:catalog'] }]) {
    const token = await new SignJWT(body).setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject('someone').setIssuer(env.JWT_ISSUER).setAudience(env.JWT_AUDIENCE)
      .setIssuedAt().setExpirationTime('15m').sign(privateKey);
    await assert.rejects(() => verifyToken(token, env));
  }
});

test('secret digest matches exact high-entropy secret and rejects empty or invalid hash', async () => {
  const hash = await hashSecret('independent-test-secret-123');
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(await matchesSecret('independent-test-secret-123', hash), true);
  assert.equal(await matchesSecret('another-secret', hash), false);
  assert.equal(await matchesSecret('', hash), false);
  assert.equal(await matchesSecret('independent-test-secret-123', ''), false);
});
