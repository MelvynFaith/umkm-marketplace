import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { authOrigin, ApiError } from './api';
import { PartnerKeyManagement } from './PartnerKeyManagement';

interface Application { id: string; userId: string; shopName: string; shopDescription: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reason: string | null }
interface Session { token: string; role: string; sub: string }
interface Confirmation { path: string; body: object; title: string; description: string; subject: string; label: string; reason?: string }
function AdminConfirmation({ action, cancel, confirm }: { action: Confirmation; cancel: () => void; confirm: () => void }) {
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
async function request<T>(path: string, token: string, body?: object, signal?: AbortSignal): Promise<T> {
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
const message = (error: unknown) => error instanceof ApiError ? ({
  SERVICE_UNAVAILABLE: 'Layanan pengajuan belum tersedia. Silakan coba lagi nanti.',
  UNAUTHENTICATED: 'Sesi tidak valid. Silakan masuk kembali.',
  FORBIDDEN: 'Akun ini tidak memiliki izin atau sedang dinonaktifkan.',
  CONFLICT: 'Data sudah berubah. Muat ulang sebelum mencoba lagi.',
} as Record<string, string>)[error.code] || error.message : 'Koneksi terputus. Coba lagi.';

export function SellerApplication({ session, login }: { session: Session; login: () => void }) {
  const [application, setApplication] = useState<Application | null>(null);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [name, setName] = useState(''), [description, setDescription] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    request<Application>('/seller-applications/me', session.token, undefined, controller.signal)
      .then(setApplication).catch(e => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.code === 'NOT_FOUND') setApplication(null); else setError(message(e));
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session.token, reload]);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { setApplication(await request<Application>('/seller-applications', session.token, { shopName: name.trim(), shopDescription: description.trim() })); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <section className="onboarding-panel" aria-busy={loading || busy}>
    <h1>Pengajuan seller</h1><p>Ajukan usahamu untuk membuka toko di ZENTA.</p>
    {loading ? <p role="status">Memuat pengajuan…</p> : <>
      {error && <div role="alert"><p>{error}</p><button className="button outline" onClick={() => setReload(v => v + 1)}>Muat ulang pengajuan</button></div>}
      {application && <div className="onboarding-status">
        <h2>{application.status === 'PENDING' ? 'Menunggu persetujuan admin' : application.status === 'APPROVED' ? 'Pengajuan disetujui' : 'Pengajuan ditolak'}</h2>
        <p><strong>{application.shopName}</strong></p><p>{application.shopDescription}</p>
        {application.reason && <p>Alasan: {application.reason}</p>}
        {application.status === 'APPROVED' && (session.role !== 'seller'
          ? <><p>Masuk kembali agar akses seller yang baru berlaku.</p><button className="button" onClick={login}>Masuk ulang dengan Google</button></>
          : <><p>Nama dan deskripsi calon toko sudah tersimpan. Pembukaan toko baru belum tersedia.</p><a className="button outline" href="#/seller">Buka Toko Saya</a></>)}
      </div>}
      {!error && session.role === 'buyer' && (!application || application.status === 'REJECTED') && <form onSubmit={submit}>
        <h2>{application ? 'Ajukan kembali' : 'Data calon toko'}</h2>
        <label>Nama toko<input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Deskripsi toko<textarea required maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <button className="button" disabled={busy || !name.trim() || !description.trim()}>{busy ? 'Mengirim…' : 'Kirim pengajuan'}</button>
      </form>}
      {!error && !application && session.role === 'seller' && <p>Akun seller lama ini belum memiliki riwayat pengajuan. Toko yang sudah terhubung tetap dapat dikelola melalui Toko Saya.</p>}
    </>}
  </section>;
}

export function AdminApplications({ session }: { session: Session }) {
  const [items, setItems] = useState<Application[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [reload, setReload] = useState(0);
  const [reasons, setReasons] = useState<Record<string, string>>({}), [target, setTarget] = useState(''), [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [suspendFeedback, setSuspendFeedback] = useState<{ success: boolean; text: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    request<{ items: Application[]; nextCursor: string | null }>('/admin/seller-applications?status=PENDING&limit=20', session.token, undefined, controller.signal)
      .then(data => { setItems(data.items); setCursor(data.nextCursor); }).catch(e => { if (!controller.signal.aborted) setError(message(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session.token, reload]);
  async function act(action: Confirmation) {
    if (loading) return;
    const suspending = action.path.startsWith('/admin/users/');
    setConfirmation(null);
    setLoading(true); setError(''); setNotice('');
    if (suspending) setSuspendFeedback(null);
    try {
      await request(action.path, session.token, action.body);
      if (suspending) { setSuspendFeedback({ success: true, text: action.path.endsWith('/reactivate') ? 'Pengguna berhasil diaktifkan kembali. Silakan masuk ulang dengan Google. Role dan toko sebelumnya tetap dipertahankan.' : 'Pengguna berhasil ditangguhkan. Login baru untuk akun ini akan ditolak.' }); setTarget(''); }
      else setNotice(action.path.endsWith('/approve') ? 'Pengajuan seller berhasil disetujui.' : 'Pengajuan seller berhasil ditolak.');
      setReload(v => v + 1);
    }
    catch (e) {
      if (suspending) setSuspendFeedback({ success: false, text: e instanceof ApiError && e.code === 'NOT_FOUND'
        ? 'Pengguna tidak ditemukan. Pastikan ID lengkap, termasuk awalan seperti user:, ikut disalin.' : message(e) });
      else setError(message(e));
    }
    finally { setLoading(false); }
  }
  async function more() {
    if (!cursor || loading) return;
    setLoading(true); setError('');
    try {
      const data = await request<{ items: Application[]; nextCursor: string | null }>(`/admin/seller-applications?status=PENDING&limit=20&cursor=${encodeURIComponent(cursor)}`, session.token);
      setItems(previous => [...previous, ...data.items.filter(item => !previous.some(old => old.id === item.id))]); setCursor(data.nextCursor);
    } catch (e) { setError(message(e)); }
    finally { setLoading(false); }
  }
  return <section className="onboarding-panel" aria-busy={loading}>
    <h1>Administrasi seller</h1><p>Tinjau pengajuan sebelum pengguna memperoleh akses seller.</p>
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    <button className="button outline" disabled={loading} onClick={() => setReload(v => v + 1)}>Muat ulang daftar</button>
    {loading && <p role="status">Memproses…</p>}
    {!loading && !error && !items.length && <p>Tidak ada pengajuan menunggu.</p>}
    {items.map(item => <article className="onboarding-status" key={item.id}>
      <h2>{item.shopName}</h2><p>{item.shopDescription}</p><p>ID pengguna: {item.userId}</p>
      <button className="button" disabled={loading} onClick={() => setConfirmation({ path: `/admin/seller-applications/${item.id}/approve`, body: {}, title: 'Setujui pengajuan seller?', subject: item.shopName, description: 'Pemohon akan mendapat akses seller setelah masuk ulang dengan Google.', label: 'Ya, setujui' })}>Setujui</button>
      <label>Alasan penolakan untuk {item.shopName}<textarea maxLength={500} value={reasons[item.id] || ''} onChange={e => setReasons(r => ({ ...r, [item.id]: e.target.value }))} /></label>
      <button className="button outline" disabled={loading || !reasons[item.id]?.trim()} onClick={() => setConfirmation({ path: `/admin/seller-applications/${item.id}/reject`, body: { reason: reasons[item.id].trim() }, title: 'Tolak pengajuan seller?', subject: item.shopName, description: 'Alasan ini akan ditampilkan kepada pemohon. Pemohon dapat memperbaiki data dan mengajukan kembali.', reason: reasons[item.id].trim(), label: 'Ya, tolak pengajuan' })}>Tolak pengajuan</button>
    </article>)}
    {cursor && <button className="button outline" onClick={more} disabled={loading}>Pengajuan berikutnya</button>}
    <AdminUsers session={session} revision={reload} />
    <PartnerKeyManagement token={session.token} />
    <details className="admin-manual-user"><summary>Kelola melalui ID pengguna</summary>
    <form className="onboarding-status" onSubmit={e => { e.preventDefault(); if (!loading && target.trim()) setConfirmation({ path: `/admin/users/${encodeURIComponent(target.trim())}/suspend`, body: {}, title: 'Tangguhkan pengguna?', subject: target.trim(), description: 'Pengguna tidak akan dapat masuk kembali. Sesi yang sudah aktif masih dapat berlaku hingga 15 menit.', label: 'Ya, tangguhkan' }); }}>
      <h2>Kelola status pengguna</h2>
      <p>Tangguhkan akun atau aktifkan kembali akun yang sebelumnya ditangguhkan.</p>
      {suspendFeedback && <div className={`suspend-feedback ${suspendFeedback.success ? 'success' : 'failure'}`} role={suspendFeedback.success ? 'status' : 'alert'}>{suspendFeedback.text}</div>}
      <label>ID pengguna<input required maxLength={200} value={target} aria-describedby="suspend-id-hint" onChange={e => { setTarget(e.target.value); setSuspendFeedback(null); }} /></label>
      <p id="suspend-id-hint" className="suspend-id-hint">Salin ID pengguna lengkap. Jika ID diawali <code>user:</code>, sertakan awalan tersebut.</p>
      <p>Saat ditangguhkan, pengguna tidak dapat masuk kembali. Sesi lama dapat berlaku hingga 15 menit. Setelah diaktifkan kembali, pengguna perlu masuk ulang dengan Google.</p>
      <button className="button outline" disabled={loading || !target.trim()}>Tangguhkan pengguna</button>
      <button type="button" className="button" disabled={loading || !target.trim()} onClick={() => setConfirmation({ path: `/admin/users/${encodeURIComponent(target.trim())}/reactivate`, body: {}, title: 'Aktifkan kembali pengguna?', subject: target.trim(), description: 'Akun yang ditangguhkan akan dapat masuk kembali dengan Google. Role dan toko sebelumnya tetap dipertahankan.', label: 'Ya, aktifkan kembali' })}>Aktifkan kembali</button>
    </form></details>
    {confirmation && <AdminConfirmation action={confirmation} cancel={() => setConfirmation(null)} confirm={() => void act(confirmation)} />}
  </section>;
}

interface AdminUser { id: string; displayName: string; email: string; role: 'buyer' | 'seller' | 'admin'; status: 'ACTIVE' | 'SUSPENDED' }
const userRoleLabels = { buyer: 'Pembeli', seller: 'Seller', admin: 'Admin' };
const userMessage = (error: unknown) => error instanceof ApiError && error.code === 'SERVICE_UNAVAILABLE'
  ? 'Daftar pengguna belum dapat dimuat. Silakan coba lagi.' : message(error);
function AdminUsers({ session, revision }: { session: Session; revision: number }) {
  const [search, setSearch] = useState('');
  const [role, setRole] = useState(''), [status, setStatus] = useState('');
  const [filters, setFilters] = useState({ q: '', role: '', status: '' });
  const [cursor, setCursor] = useState<string | null>(null), [previous, setPrevious] = useState<(string | null)[]>([]);
  const [page, setPage] = useState<{ items: AdminUser[]; nextCursor: string | null }>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [reload, setReload] = useState(0);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  useEffect(() => { setCursor(null); setPrevious([]); }, [revision]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setPage({ items: [], nextCursor: null });
    const query = new URLSearchParams({ ...filters, limit: '20', ...(cursor ? { cursor } : {}) });
    request<{ items: AdminUser[]; nextCursor: string | null }>(`/admin/users?${query}`, session.token, undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setPage(data); })
      .catch(e => { if (!controller.signal.aborted) setError(userMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session.token, filters, cursor, reload, revision]);
  const busy = loading || saving;
  function applyFilters(event: FormEvent) {
    event.preventDefault(); setCursor(null); setPrevious([]); setNotice('');
    setFilters({ q: search.trim(), role, status });
  }
  function confirmUser(user: AdminUser) {
    const suspend = user.status === 'ACTIVE';
    setConfirmation({ path: `/admin/users/${encodeURIComponent(user.id)}/${suspend ? 'suspend' : 'reactivate'}`, body: {},
      title: suspend ? 'Tangguhkan pengguna?' : 'Aktifkan kembali pengguna?', subject: `${user.displayName} (${user.email})`,
      description: suspend ? 'Login baru untuk akun ini akan ditolak. Sesi yang sudah aktif masih dapat berlaku hingga 15 menit.'
        : 'Akun dapat masuk kembali dengan Google. Role dan toko sebelumnya tetap dipertahankan.',
      label: suspend ? 'Ya, tangguhkan' : 'Ya, aktifkan kembali' });
  }
  async function act() {
    if (!confirmation || saving) return;
    const action = confirmation;
    setConfirmation(null); setSaving(true); setNotice(''); setError('');
    try {
      await request(action.path, session.token, {});
      setNotice(action.path.endsWith('/suspend') ? 'Pengguna berhasil ditangguhkan.' : 'Pengguna berhasil diaktifkan kembali.');
      setCursor(null); setPrevious([]); setReload(value => value + 1);
    } catch (e) { setError(userMessage(e)); }
    finally { setSaving(false); }
  }
  return <section className="onboarding-status admin-users" aria-labelledby="admin-users-title" aria-busy={busy}>
    <h2 id="admin-users-title">Daftar pengguna</h2>
    <p>Cari akun dan kelola status pengguna.</p>
    <form className="admin-user-filters" onSubmit={applyFilters}>
      <label>Cari nama atau email<input type="search" maxLength={120} value={search} onChange={e => setSearch(e.target.value)} disabled={saving} /></label>
      <label>Peran pengguna<select value={role} onChange={e => setRole(e.target.value)} disabled={saving}>
        <option value="">Semua peran</option><option value="buyer">Pembeli</option><option value="seller">Seller</option><option value="admin">Admin</option>
      </select></label>
      <label>Status pengguna<select value={status} onChange={e => setStatus(e.target.value)} disabled={saving}>
        <option value="">Semua status</option><option value="ACTIVE">Aktif</option><option value="SUSPENDED">Ditangguhkan</option>
      </select></label>
      <button className="button" disabled={saving}>Terapkan pencarian</button>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    <button className="button outline" disabled={busy} onClick={() => setReload(value => value + 1)}>Muat ulang pengguna</button>
    {loading ? <p role="status">Memuat pengguna…</p> : !error && !page.items.length ? <p>Tidak ada pengguna sesuai pencarian.</p> : null}
    {!loading && <div className="admin-user-list">{page.items.map(user => <article key={user.id} className="admin-user-card" aria-label={`Pengguna ${user.displayName}`}>
      <div><h3>{user.displayName}</h3><p>{user.email}</p><p className="subtle-text">ID: {user.id}</p>
        <p>{userRoleLabels[user.role]} · {user.status === 'ACTIVE' ? 'Aktif' : 'Ditangguhkan'}{user.id === session.sub ? ' · Akun Anda' : ''}</p></div>
      <button className={`button ${user.status === 'ACTIVE' ? 'outline' : ''}`} disabled={busy || user.id === session.sub}
        onClick={() => confirmUser(user)}>{user.status === 'ACTIVE' ? 'Tangguhkan' : 'Aktifkan'} {user.displayName}</button>
    </article>)}</div>}
    <nav aria-label="Halaman pengguna" className="admin-user-pagination">
      <button className="button outline" disabled={busy || !previous.length} onClick={() => {
        setCursor(previous.at(-1) ?? null); setPrevious(values => values.slice(0, -1));
      }}>Pengguna sebelumnya</button>
      <span>Halaman {previous.length + 1}</span>
      <button className="button outline" disabled={busy || Boolean(error) || !page.nextCursor} onClick={() => {
        setPrevious(values => [...values, cursor]); setCursor(page.nextCursor);
      }}>Pengguna berikutnya</button>
    </nav>
    {confirmation && <AdminConfirmation action={confirmation} cancel={() => setConfirmation(null)} confirm={() => void act()} />}
  </section>;
}
