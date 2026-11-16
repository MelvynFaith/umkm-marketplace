import http from 'k6/http';
import { check } from 'k6';

const base = (__ENV.BASE_URL || '').replace(/\/+$/, '');
const token = __ENV.CLINIC_ACCESS_TOKEN;
if (__ENV.ALLOW_STAGING_LOAD !== 'yes' ||
    !/^(?:https:\/\/[^\s/?#@]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)$/.test(base) ||
    !token || /\s/.test(token)) {
  throw new Error('Isi BASE_URL, CLINIC_ACCESS_TOKEN, dan ALLOW_STAGING_LOAD=yes untuk staging yang disetujui.');
}

export const options = {
  scenarios: {
    baseline: { executor: 'constant-arrival-rate', rate: 2, timeUnit: '1s', duration: '30s', preAllocatedVUs: 3, maxVUs: 8, gracefulStop: '5s' },
    steady: { executor: 'constant-arrival-rate', rate: 5, timeUnit: '1s', startTime: '35s', duration: '60s', preAllocatedVUs: 5, maxVUs: 12, gracefulStop: '5s' },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    dropped_iterations: ['count==0'],
  },
  discardResponseBodies: true,
};

export default function () {
  const res = http.get(base + '/api/doctors', {
    headers: { Authorization: 'Bearer ' + token },
    redirects: 0,
    timeout: '5s',
    tags: { name: 'GET /api/doctors' },
  });
  check(res, {
    'daftar dokter HTTP 200': r => r.status === 200,
    'respons JSON': r => (r.headers['Content-Type'] || '').includes('application/json'),
  });
}
