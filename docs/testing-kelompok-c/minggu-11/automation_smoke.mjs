import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, test } from 'node:test';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--staging')) {
  throw new Error('Gunakan node automation_smoke.mjs atau node automation_smoke.mjs --staging.');
}
const staging = args[0] === '--staging';
const token = staging ? process.env.CLINIC_ACCESS_TOKEN : 'token-fixture-lokal';
let base;
if (staging) {
  const target = process.env.BASE_URL || '';
  const allowedUrl = /^(?:https:\/\/[^\s/?#@]+|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)\/?$/;
  if (process.env.ALLOW_STAGING_SMOKE !== 'yes' || !allowedUrl.test(target) || !token || /\s/.test(token)) {
    throw new Error('Mode staging memerlukan BASE_URL yang disetujui, CLINIC_ACCESS_TOKEN, dan ALLOW_STAGING_SMOKE=yes.');
  }
  base = new URL(target).origin;
} else {
  const doctors = [{ id: 'dr-sari', name: 'Dokter Uji' }];
  const server = createServer(async (req, res) => {
    function reply(code, body) {
      res.writeHead(code, { 'content-type': 'application/json', 'x-request-id': randomUUID() });
      res.end(JSON.stringify(body));
    }
    if (req.method === 'GET' && req.url === '/health') {
      return reply(200, { service: 'gateway', status: 'ok' });
    }
    if (req.headers.authorization !== 'Bearer ' + token) {
      return reply(401, { error: 'unauthorized' });
    }
    if (req.method === 'GET' && req.url === '/auth/oauth/userinfo') {
      return reply(200, { id: 'pasien-fixture', role: 'patient' });
    }
    if (req.method === 'GET' && req.url === '/api/doctors') return reply(200, doctors);
    if (req.method === 'POST' && req.url === '/graphql') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      try {
        const { query } = JSON.parse(raw);
        if (query === 'query SmokeDoctors { doctors { id name } }') return reply(200, { data: { doctors } });
      } catch {
        return reply(400, { error: 'bad_request' });
      }
    }
    return reply(404, { error: 'not_found' });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  after(() => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
}
console.log(staging ? 'Mode staging Reservasi Klinik' : 'Mode MOCK HTTP lokal. Tidak menguji sistem Reservasi Klinik.');

async function request(path, { bearer, query } = {}) {
  const res = await fetch(base + path, {
    method: query ? 'POST' : 'GET',
    headers: {
      ...(bearer && { authorization: 'Bearer ' + bearer }),
      ...(query && { 'content-type': 'application/json' }),
    },
    body: query ? JSON.stringify({ query }) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  assert.match(res.headers.get('content-type') || '', /application\/json/i);
  return { status: res.status, headers: res.headers, data: await res.json() };
}

test('GW-01 health dan request ID', async () => {
  const result = await request('/health');
  assert.equal(result.status, 200);
  assert.equal(result.data.service, 'gateway');
  assert.equal(result.data.status, 'ok');
  assert.ok(result.headers.get('x-request-id'));
});

test('AU-03 tanpa token ditolak', async () => {
  const result = await request('/api/doctors');
  assert.equal(result.status, 401);
  assert.equal(result.data.error, 'unauthorized');
});

test('AU-03 token rusak ditolak', async () => {
  const result = await request('/api/doctors', { bearer: 'invalid-smoke-token' });
  assert.equal(result.status, 401);
  assert.equal(result.data.error, 'unauthorized');
});

test('AU-01 bagian userinfo mengembalikan role patient', async () => {
  const result = await request('/auth/oauth/userinfo', { bearer: token });
  assert.equal(result.status, 200);
  assert.equal(result.data.role, 'patient');
  assert.ok(typeof result.data.id === 'string' && result.data.id.length > 0);
});

async function listDoctors() {
  const result = await request('/api/doctors', { bearer: token });
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.data) && result.data.length > 0);
  assert.ok(result.data.every(d => typeof d.id === 'string' && d.id && typeof d.name === 'string' && d.name));
  return result.data;
}

test('CL-01 bagian REST mengembalikan daftar dokter', async () => {
  await listDoctors();
});

test('GQ-01 daftar dokter GraphQL konsisten dengan REST', async () => {
  const rest = await listDoctors();
  const result = await request('/graphql', {
    bearer: token,
    query: 'query SmokeDoctors { doctors { id name } }',
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.errors, undefined);
  assert.ok(Array.isArray(result.data.data?.doctors));
  assert.deepEqual(result.data.data.doctors.map(d => d.id).sort(), rest.map(d => d.id).sort());
});
