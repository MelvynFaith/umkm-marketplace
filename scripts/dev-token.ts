import { readFile } from 'node:fs/promises';
import { issueToken, type Identity } from '../packages/security/src/index.js';

const local = JSON.parse(await readFile('.local/development.json', 'utf8'));
if (local.environment !== 'development' || (process.env.NODE_ENV && process.env.NODE_ENV !== 'development')) {
  throw new Error('CLI token hanya untuk development lokal');
}
const profiles: Record<string, Identity> = {
  seller: { sub: 'demo:seller-d', role: 'seller', scope: 'read:catalog write:catalog' },
  buyer: { sub: 'demo:buyer', role: 'buyer', scope: 'read:catalog' },
  other: { sub: 'demo:seller-other', role: 'seller', scope: 'read:catalog write:catalog' },
  admin: { sub: 'demo:admin', role: 'admin', scope: 'read:catalog' },
};
const name = process.argv[2] || 'seller';
if (!Object.hasOwn(profiles, name)) throw new Error('Profil token: seller, buyer, other, admin');
console.log(await issueToken(profiles[name], {
  JWT_ISSUER: 'http://127.0.0.1:3001', JWT_AUDIENCE: 'umkm-api',
  JWT_PUBLIC_JWK: JSON.stringify(local.publicJwk), JWT_PRIVATE_JWK: JSON.stringify(local.privateJwk),
}));
