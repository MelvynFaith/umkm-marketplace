import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { authOrigin, ApiError } from './api';

export interface Confirmation { path: string; body: object; title: string; description: string; subject: string; label: string; reason?: string }
export function AdminConfirmation({ action, cancel, confirm }: { action: Confirmation; cancel: () => void; confirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    const previousFocus = document.activeElement;
    element.showModal();
    cancelButton.current?.focus();
    return () => { element.close(); if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus(); };
  }, []);
  return createPortal(<dialog ref={dialog} className="edit-dialog admin-confirmation" aria-labelledby="admin-confirm-title" aria-describedby="admin-confirm-description"
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <div className="dialog-header">
      <div><span className="eyebrow">ADMINISTRASI SELLER</span><h2 id="admin-confirm-title">{action.title}</h2></div>
      <button className="confirmation-close" aria-label="Tutup konfirmasi" onClick={cancel}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </div>
    <div className="dialog-body">
      <p className="confirmation-subject">{action.subject}</p>
      <p id="admin-confirm-description">{action.description}</p>
      {action.reason && <div className="confirmation-reason"><strong>Alasan penolakan</strong><p>{action.reason}</p></div>}
    </div>
    <div className="dialog-footer">
      <button ref={cancelButton} className="button outline" onClick={cancel}>Batal</button>
      <button className="button" onClick={confirm}>{action.label}</button>
    </div>
  </dialog>, document.body);
}
export async function request<T>(path: string, token: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(authOrigin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(result?.error?.message || 'Permintaan belum berhasil. Coba lagi.', result?.error?.code || 'SERVER_ERROR', result?.error?.correlationId);
  return result as T;
}
export const message = (error: unknown) => error instanceof ApiError ? ({
  SERVICE_UNAVAILABLE: 'Layanan pengajuan belum tersedia. Silakan coba lagi nanti.',
  UNAUTHENTICATED: 'Sesi tidak valid. Silakan masuk kembali.',
  FORBIDDEN: 'Akun ini tidak memiliki izin atau sedang dinonaktifkan.',
  CONFLICT: 'Data sudah berubah. Muat ulang sebelum mencoba lagi.',
} as Record<string, string>)[error.code] || error.message : 'Koneksi terputus. Coba lagi.';

