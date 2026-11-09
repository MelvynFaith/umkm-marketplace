// Model uji terisolasi untuk rancangan pembatalan. Input canSee mewakili hasil pemeriksaan akses.
export function nilaiPembatalan({ canSee, role, status, remainingMs }) {
  if (!canSee) return { http: 404, code: 'appointment_not_found' };
  if (role === 'doctor') return { http: 403, code: 'forbidden' };
  if (status !== 'BOOKED') return { http: 409, code: 'invalid_state' };

  if (role === 'patient') {
    if (remainingMs < 3_600_000) return { http: 422, code: 'too_late' };
  }

  return { http: 200, status: 'CANCELLED' };
}
