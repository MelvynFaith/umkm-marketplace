import { useState, type FormEvent } from "react";
import { graphql } from "./api";

interface PartnerKeyCredential {
  id: string;
  key: string;
  shopId: string;
  scope: string;
  expiresAt: string;
}

function defaultExpiry() {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function expiryAsUtc(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Masa berlaku key tidak valid.");
  return date.toISOString();
}

export function PartnerKeyManagement({ token }: { token: string }) {
  const [shopId, setShopId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [credential, setCredential] = useState<PartnerKeyCredential | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setCredential(null);
    setError("");
    setNotice("");
    try {
      const data = await graphql<{ issuePartnerKey: PartnerKeyCredential }>(
        `mutation IssuePartnerKey($input: IssuePartnerKeyInput!) {
          issuePartnerKey(input: $input) { id key shopId scope expiresAt }
        }`,
        { input: { shopId: shopId.trim(), scope: "write:stock", expiresAt: expiryAsUtc(expiresAt) } },
        token,
      );
      setKeyId(data.issuePartnerKey.id);
      setCredential(data.issuePartnerKey);
      setNotice("API key diterbitkan. Key mentah ditampilkan hanya sampai ditutup.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "API key belum dapat diterbitkan.");
    } finally {
      setBusy(false);
    }
  }

  async function rotate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !keyId.trim()) return;
    setBusy(true);
    setCredential(null);
    setError("");
    setNotice("");
    try {
      const data = await graphql<{ rotatePartnerKey: PartnerKeyCredential }>(
        `mutation RotatePartnerKey($id: ID!, $expiresAt: String!) {
          rotatePartnerKey(id: $id, expiresAt: $expiresAt) { id key shopId scope expiresAt }
        }`,
        { id: keyId.trim(), expiresAt: expiryAsUtc(expiresAt) },
        token,
      );
      setKeyId(data.rotatePartnerKey.id);
      setCredential(data.rotatePartnerKey);
      setNotice("API key dirotasi. Key lama sudah tidak berlaku.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "API key belum dapat dirotasi.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (busy || !keyId.trim()) return;
    setBusy(true);
    setCredential(null);
    setError("");
    setNotice("");
    try {
      await graphql<{ revokePartnerKey: boolean }>(
        "mutation RevokePartnerKey($id: ID!) { revokePartnerKey(id: $id) }",
        { id: keyId.trim() },
        token,
      );
      setKeyId("");
      setNotice("API key berhasil dicabut.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "API key belum dapat dicabut.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="partner-key-admin onboarding-status" aria-labelledby="partner-key-title" aria-busy={busy}>
      <h2 id="partner-key-title">API key partner</h2>
      <p>Key terikat ke satu toko dan hanya memiliki scope <code>write:stock</code>. Catalog menyimpan hash, bukan key mentah.</p>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <form onSubmit={issue}>
        <h3>Terbitkan key</h3>
        <label>
          ID toko
          <input value={shopId} onChange={(event) => setShopId(event.target.value)} maxLength={200} required disabled={busy} />
        </label>
        <label>
          Berlaku sampai
          <input
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
            required
            disabled={busy}
          />
        </label>
        <button className="button" disabled={busy || !shopId.trim()}>
          {busy ? "Memproses…" : "Terbitkan API key"}
        </button>
      </form>
      <form className="partner-key-controls" onSubmit={rotate}>
        <h3>Rotasi atau cabut key</h3>
        <label>
          ID API key
          <input value={keyId} onChange={(event) => setKeyId(event.target.value)} maxLength={200} required disabled={busy} />
        </label>
        <p className="suspend-id-hint">ID key diisi otomatis setelah penerbitan atau rotasi. Simpan ID secara terpisah agar dapat dikelola kembali setelah sesi browser berakhir.</p>
        <button className="button outline" disabled={busy || !keyId.trim()}>
          {busy ? "Memproses…" : "Rotasi API key"}
        </button>
        <button className="button outline" type="button" onClick={() => void revoke()} disabled={busy || !keyId.trim()}>
          Cabut API key
        </button>
      </form>
      {credential && (
        <div className="partner-key-one-time" role="status" aria-live="polite">
          <h3>Salin key sekarang</h3>
          <p>Key ini tidak dapat dilihat lagi setelah panel ditutup dan tidak disimpan di localStorage atau sessionStorage.</p>
          <dl>
            <div><dt>ID</dt><dd>{credential.id}</dd></div>
            <div><dt>Toko</dt><dd>{credential.shopId}</dd></div>
            <div><dt>Scope</dt><dd>{credential.scope}</dd></div>
            <div><dt>Berlaku sampai</dt><dd>{credential.expiresAt}</dd></div>
          </dl>
          <label>
            Key mentah (tampil sekali)
            <textarea readOnly value={credential.key} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <button className="button outline" type="button" onClick={() => { setCredential(null); setNotice("Key mentah telah disembunyikan dari halaman."); }}>
            Saya sudah menyimpan key
          </button>
        </div>
      )}
    </section>
  );
}
