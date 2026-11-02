import { useEffect, useRef, useState } from "react";
import { allProducts, ApiError, authOrigin } from "./api";
import type { Session } from "./auth";

interface Profile { id: string; displayName: string; email: string; role: string; status: string }
export const roleLabel = (role: string) => role === "admin" ? "Admin" : role === "seller" ? "Seller" : "Pembeli";
export function useAccountProfile(session: Session | null) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setProfile(null); setError("");
    if (!session) { setLoading(false); return; }
    const controller = new AbortController(); setLoading(true);
    fetch(authOrigin + "/auth/me", { headers: { Authorization: `Bearer ${session.token}` }, cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new ApiError(data?.error?.message || "Profil belum dapat dimuat.", data?.error?.code);
        if (typeof data?.displayName !== "string" || typeof data.email !== "string" || data.id !== session.sub || !["buyer", "seller", "admin"].includes(data.role)) throw new Error();
        return data as Profile;
      }).then(data => { if (!controller.signal.aborted) setProfile(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof ApiError ? e.message : "Profil belum dapat dimuat. Periksa koneksi lalu coba lagi."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session, revision]);
  return { profile, loading, error, reload: () => setRevision(v => v + 1) };
}
export function AccountMenu({ session, account, logout }: { session: Session; account: ReturnType<typeof useAccountProfile>; logout: () => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) ref.current?.removeAttribute("open"); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && ref.current?.open) { ref.current.open = false; ref.current.querySelector("summary")?.focus(); } };
    document.addEventListener("pointerdown", closeOutside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("keydown", escape); };
  }, []);
  const name = account.profile?.displayName || "Akun Saya";
  return <details className="account-menu" ref={ref}>
    <summary aria-label="Menu akun"><span className="account-avatar" aria-hidden="true">{name.slice(0, 1).toLocaleUpperCase("id")}</span><span className="account-menu-name">{name}<small>{session.role === "seller" ? "Akun seller" : roleLabel(session.role)}</small></span><span aria-hidden="true">⌄</span></summary>
    <nav className="account-dropdown" aria-label="Menu akun pengguna" onClick={event => { if ((event.target as HTMLElement).closest("a, button")) ref.current?.removeAttribute("open"); }}>
      <a href="#/profil">Profil Saya</a>
      {session.role === "admin" ? <a href="#/admin">Administrasi</a> : session.role === "seller" ? <a href="#/seller">Toko Saya</a> : <a href="#/pengajuan-seller">Pengajuan Seller</a>}
      <button onClick={logout}>Keluar</button>
    </nav>
  </details>;
}
function SellerStores({ token }: { token: string }) {
  const [shops, setShops] = useState<{ id: string; name: string }[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(""); setShops([]);
    allProducts(token, controller.signal).then(products => { if (!controller.signal.aborted) setShops([...new Map(products.map(p => [p.shop.id, p.shop])).values()]); })
      .catch(() => { if (!controller.signal.aborted) setError("Informasi toko belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, revision]);
  return <section className="profile-store"><h2>Toko Saya</h2>
    {loading ? <p role="status">Memuat informasi toko…</p> : error ? <div role="alert"><p>{error}</p><button className="button outline" onClick={() => setRevision(v => v + 1)}>Muat ulang toko</button></div> : <>
      {shops.length ? <><p>Toko dengan produk yang terhubung ke akunmu.</p><ul>{shops.map(shop => <li key={shop.id}>{shop.name}</li>)}</ul></> : <p>Belum ada produk toko yang terhubung ke akun ini.</p>}
      <a className="button outline" href="#/seller">Buka Toko Saya</a>
    </>}
  </section>;
}
export function AccountProfile({ session, account }: { session: Session; account: ReturnType<typeof useAccountProfile> }) {
  return <section className="profile-page" aria-labelledby="profile-title">
    <header><span className="eyebrow">AKUN SAYA</span><h1 id="profile-title">Profil Saya</h1><p>Informasi akun yang kamu gunakan di Pasar UMKM.</p></header>
    {account.loading ? <p role="status">Memuat profil…</p> : account.error ? <div role="alert"><p>{account.error}</p><button className="button outline" onClick={account.reload}>Muat ulang profil</button></div> : account.profile && <>
      <div className="profile-identity"><span className="profile-avatar" aria-hidden="true">{account.profile.displayName.slice(0, 1).toLocaleUpperCase("id")}</span><div><h2>{account.profile.displayName}</h2><span className="profile-role">{roleLabel(account.profile.role)}</span></div></div>
      <dl className="profile-fields"><div><dt>Nama</dt><dd>{account.profile.displayName}</dd></div><div><dt>Email Google</dt><dd>{account.profile.email}</dd></div><div><dt>Peran akun</dt><dd>{roleLabel(account.profile.role)}</dd></div><div><dt>ID pengguna</dt><dd>{account.profile.id}</dd></div></dl>
      <div className="profile-security"><h2>Login dan keamanan</h2><p>Nama dan email mengikuti akun Google saat kamu masuk. Pengelolaan kata sandi dilakukan melalui akun Google.</p><a className="text-link" href="https://myaccount.google.com/" target="_blank" rel="noopener noreferrer">Kelola akun Google ↗</a></div>
      {account.profile.role === "seller" && <SellerStores token={session.token} />}
      {account.profile.role === "buyer" && <a className="button outline" href="#/pengajuan-seller">Ajukan akses seller</a>}
      {account.profile.role === "admin" && <a className="button outline" href="#/admin">Buka Administrasi</a>}
    </>}
  </section>;
}
