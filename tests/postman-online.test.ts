import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { validateLoginToken } from '../scripts/postman-online.mjs';

const issuer = 'https://auth.example.test';
const audience = 'umkm-api';
const pair = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(pair.publicKey), kid: 'online-login-test', alg: 'RS256', use: 'sig' };
const keys = { keys: [jwk] };
async function token({ role = 'seller', sub = 'demo:seller-d', scope = 'read:catalog write:catalog', iss = issuer, aud = audience, lifetime = 900 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role, scope }).setProtectedHeader({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' })
    .setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt(now).setExpirationTime(now + lifetime).sign(pair.privateKey);
}

test('online login accepts signed buyer and shop-d seller tokens', async () => {
  assert.equal((await validateLoginToken(await token(), keys, issuer, audience, 'seller')).sub, 'demo:seller-d');
  const buyer = await token({ role: 'buyer', sub: 'google:buyer', scope: 'read:catalog' });
  assert.equal((await validateLoginToken(buyer, keys, issuer, audience, 'buyer')).role, 'buyer');
});

test('online login rejects wrong deployment, audience, role, shop, scope and lifetime', async () => {
  for (const claims of [{ iss: 'http://127.0.0.1:3001' }, { aud: 'other-api' }, { role: 'buyer' }, { sub: 'demo:seller-other' }, { scope: 'read:catalog' }, { lifetime: -1 }, { lifetime: 30 }, { lifetime: 3600 }]) {
    await assert.rejects(validateLoginToken(await token(claims), keys, issuer, audience, 'seller'));
  }
  const other = await generateKeyPair('RS256');
  const wrongKeys = { keys: [{ ...await exportJWK(other.publicKey), kid: jwk.kid, alg: 'RS256', use: 'sig' }] };
  await assert.rejects(validateLoginToken(await token(), wrongKeys, issuer, audience, 'seller'));
});
