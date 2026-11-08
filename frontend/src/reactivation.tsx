import { useEffect, useState, type FormEvent } from 'react';
import { authOrigin } from './api';
import { AdminConfirmation, request, message } from './onboarding-shared';

export function ReactivationForm({ ticket, onClose }: { ticket: string; onClose: () => void }) {
  const [open,setOpen] = useState(false), [busy,setBusy] = useState(false), [sent,setSent] = useState(false);
  const [reason,setReason] = useState(''), [error,setError] = useState('');
  const [reviewed,setReviewed] = useState(false);
  useEffect(() => { setOpen(false); setSent(false); setReason(''); setError(''); setReviewed(false); }, [ticket]);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy || reviewed) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(authOrigin + '/auth/reactivation-requests', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ticket,reason:reason.trim()}),
        cache:'no-store',signal:AbortSignal.timeout(15000),
      });
      const result = await response.json().catch(() => null);
      if (response.status === 409 && result?.error?.code === 'REQUEST_REVIEWED') setReviewed(true);
      if (!response.ok) throw new Error(result?.error?.message || 'Permohonan belum terkirim. Coba lagi.');
      setSent(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Koneksi terputus. Coba lagi.'); }
    finally { setBusy(false); }
  }
  const closeButton = <button type="button" className="login-notification-ok" onClick={onClose} disabled={busy} autoFocus>OK</button>;
  if (sent) return <><p role="status" className="reactivation-result">Permohonan terkirim. Admin akan meninjau akunmu. Coba masuk kembali setelah disetujui.</p>{closeButton}</>;
  return open ? <form className="reactivation-form" onSubmit={submit} aria-busy={busy}>
    <div className="reactivation-fields">
      <label>Alasan permohonan<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy} /></label>
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="login-notification-actions">{closeButton}<button className="button" disabled={busy || reviewed || !reason.trim()}>{busy ? 'Mengirim…' : 'Kirim permohonan'}</button></div>
  </form> : <div className="login-notification-actions">{closeButton}<button type="button" className="button" onClick={()=>setOpen(true)}>Ajukan Aktivasi</button></div>;
}

interface Session { token: string; role: string; sub: string }
interface Reactivation { id: string; userId: string; displayName: string; email: string; reason: string; createdAt: string }
interface Confirmation { path: string; body: object; title: string; description: string; subject: string; label: string; reason?: string }
export function AdminReactivations({ session, revision, changed }: { session: Session; revision: number; changed: () => void }) {
  const [items,setItems] = useState<Reactivation[]>([]), [cursor,setCursor] = useState<string|null>(null);
  const [busy,setBusy] = useState(false),[error,setError] = useState(''),[notice,setNotice] = useState('');
  const [reasons,setReasons] = useState<Record<string,string>>({}),[confirmation,setConfirmation] = useState<Confirmation|null>(null);
  async function load(after?: string, signal?: AbortSignal) {
    setBusy(true); setError('');
    try { const data = await request<{items:Reactivation[];nextCursor:string|null}>('/admin/reactivation-requests'+(after?'?cursor='+encodeURIComponent(after):''),session.token,undefined,signal);
      if (signal?.aborted) return;
      setItems(old=>after ? [...old,...data.items.filter(item=>!old.some(v=>v.id===item.id))] : data.items); setCursor(data.nextCursor);
    } catch(e) { if (!signal?.aborted) setError(message(e)); } finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    setItems([]); setCursor(null); setConfirmation(null);
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [session.token, revision]);
  async function review() {
    if(!confirmation || busy) return;
    const action=confirmation; setConfirmation(null); setBusy(true); setNotice(''); setError('');
    try { await request(action.path,session.token,action.body); setNotice(action.path.endsWith('/approve') ? 'Akun diaktifkan. Pengguna dapat masuk kembali.' : 'Permohonan aktivasi ditolak.'); changed(); }
    catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <section className="onboarding-status" aria-labelledby="reactivation-requests-title" aria-busy={busy}>
    <h2 id="reactivation-requests-title">Permohonan aktivasi akun</h2>
    <p>Permohonan dikirim setelah identitas pengguna diverifikasi Google.</p>
    <button className="button outline" disabled={busy} onClick={()=>void load()}>Muat ulang permohonan</button>
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    {!busy && !error && !items.length && <p>Tidak ada permohonan aktivasi menunggu.</p>}
    {items.map(item=><article className="onboarding-status" key={item.id}>
      <h3>{item.displayName}</h3><p>{item.email}</p><p>{item.reason}</p>
      <p>Diajukan: {new Date(item.createdAt).toLocaleString('id-ID')}</p>
      <button className="button" disabled={busy} onClick={()=>setConfirmation({path:`/admin/reactivation-requests/${item.id}/approve`,body:{},title:'Aktifkan kembali akun?',subject:item.email,description:'Pengguna dapat masuk kembali. Peran dan toko tetap dipertahankan.',label:'Ya, aktifkan'})}>Aktifkan akun {item.displayName}</button>
      <label>Alasan penolakan aktivasi {item.displayName}<textarea maxLength={500} value={reasons[item.id]||''} onChange={e=>setReasons(old=>({...old,[item.id]:e.target.value}))} /></label>
      <button className="button outline" disabled={busy || !reasons[item.id]?.trim()} onClick={()=>setConfirmation({path:`/admin/reactivation-requests/${item.id}/reject`,body:{reason:reasons[item.id].trim()},title:'Tolak permohonan aktivasi?',subject:item.email,description:'Akun tetap ditangguhkan. Pengajuan ulang tersedia setelah 24 jam.',reason:reasons[item.id].trim(),label:'Ya, tolak'})}>Tolak aktivasi {item.displayName}</button>
    </article>)}
    {cursor && <button className="button outline" disabled={busy} onClick={()=>void load(cursor)}>Permohonan berikutnya</button>}
    {confirmation && <AdminConfirmation action={confirmation} cancel={()=>setConfirmation(null)} confirm={()=>void review()} />}
  </section>;
}
