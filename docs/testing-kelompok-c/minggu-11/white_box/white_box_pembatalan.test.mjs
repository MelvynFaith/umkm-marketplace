import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nilaiPembatalan } from './model_pembatalan.mjs';

const valid = { canSee: true, role: 'patient', status: 'BOOKED', remainingMs: 3_600_000 };
const cases = [
  ['WB-01 Akses reservasi ditolak', { canSee: false }, { http: 404, code: 'appointment_not_found' }],
  ['WB-02 Dokter tidak boleh membatalkan', { role: 'doctor' }, { http: 403, code: 'forbidden' }],
  ['WB-03 Reservasi sudah batal', { status: 'CANCELLED' }, { http: 422, code: 'invalid_state' }],
  ['WB-04 Admin boleh membatalkan', { role: 'admin', remainingMs: 0 }, { http: 200, status: 'CANCELLED' }],
  ['WB-05 Pasien pada 59 menit 59 detik', { remainingMs: 3_599_000 }, { http: 422, code: 'too_late' }],
  ['WB-06 Pasien tepat 60 menit', {}, { http: 200, status: 'CANCELLED' }],
  ['WB-07 Pasien lebih dari 60 menit', { remainingMs: 3_660_000 }, { http: 200, status: 'CANCELLED' }],
];

for (const [name, changes, expected] of cases) {
  test(name, () => {
    const input = { ...valid, ...changes };
    const actual = nilaiPembatalan(input);
    assert.deepEqual(actual, expected);
  });
}
