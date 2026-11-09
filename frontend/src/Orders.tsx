import { useEffect, useRef, useState } from "react";
import { ApiError, authOrigin, rupiah } from "./api";
import type { Session } from "./auth";

// Order and Payment are only reachable through the gateway; in gateway mode VITE_AUTH_URL is the gateway too.
const gatewayOrigin = new URL(import.meta.env.VITE_GATEWAY_URL || authOrigin).origin;

type Status = "PENDING_PAYMENT" | "PAID" | "SHIPPED" | "COMPLETED" | "CANCELLED" | "EXPIRED";
interface Link { href: string; method: "GET" | "POST" }
interface Order {
  id: string; status: Status; shopId: string; totalAmount: number; expiresAt: string; createdAt: string;
  items: { productId: string; name: string; unitPrice: number; quantity: number; subtotal: number }[];
  paidAt: string | null; shippedAt: string | null; completedAt: string | null; cancelledAt: string | null;
  cancellationReason: "BUYER_CANCELLED" | "PAYMENT_FAILED" | null; requiresReconciliation: boolean;
  _links: { self: Link; pay?: Link; cancel?: Link; ship?: Link; complete?: Link };
}
const statusLabel: Record<Status, string> = {
  PENDING_PAYMENT: "Menunggu pembayaran", PAID: "Dibayar", SHIPPED: "Dikirim",
  COMPLETED: "Selesai", CANCELLED: "Dibatalkan", EXPIRED: "Kedaluwarsa",
};
const errorMessage: Record<string, string> = {
  STOCK_CONFLICT: "Stok tidak cukup untuk jumlah ini. Kurangi jumlah atau pilih produk lain.",
  CATALOG_UNAVAILABLE: "Layanan stok sedang tidak tersedia. Coba lagi sebentar; pesanan tidak akan tercatat dua kali.",
  REQUEST_IN_PROGRESS: "Pesanan sebelumnya masih diproses. Coba lagi beberapa detik lagi.",
  INVALID_TRANSITION: "Status pesanan sudah berubah. Muat ulang halaman untuk melihat status terbaru.",
  RATE_LIMITED: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.",
};
const dateTime = (value: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

async function request<T>(path: string, session: Session, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(gatewayOrigin + path, {
      ...init, cache: "no-store",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${session.token}`, ...init.headers },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("Koneksi terputus. Periksa koneksi lalu coba lagi.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const code = body?.error?.code || "SERVER_ERROR";
    throw new ApiError(errorMessage[code] || body?.error?.message || "Permintaan belum berhasil. Silakan coba lagi.", code, body?.error?.correlationId);
  }
  return body as T;
}
function Failure({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="order-error" role="alert">
    {error instanceof Error ? error.message : "Terjadi kesalahan."}
    {error instanceof ApiError && error.correlationId && <small> ID bantuan: {error.correlationId}</small>}
  </p>;
}

// FR-UI-04: buy one product. The Idempotency-Key stays the same while a retry is safe, so a double click
// or a retry after a timeout never creates a second order.
export function BuyBox({ productId, available, session }: { productId: string; available: number; session: Session | null }) {
  const [quantity, setQuantity] = useState(1), [pending, setPending] = useState(false), [error, setError] = useState<unknown>(null);
  const key = useRef(crypto.randomUUID());
  if (!session) return (
    <div className="buy-box">
      <a className="button buy-button" href="#/masuk">Masuk untuk membeli</a>
    </div>
  );
  if (session.role !== "buyer" || available < 1) return null;
  const max = Math.min(available, 100);
  async function buy() {
    setPending(true); setError(null);
    try {
      const order = await request<Order>("/orders", session!, {
        method: "POST", body: JSON.stringify({ items: [{ productId, quantity }] }),
        headers: { "Content-Type": "application/json", "Idempotency-Key": key.current },
      });
      key.current = crypto.randomUUID();
      location.hash = `/pesanan/${order.id}`;
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : "";
      if (!["CATALOG_UNAVAILABLE", "REQUEST_IN_PROGRESS", "NETWORK_ERROR", "RATE_LIMITED"].includes(code)) key.current = crypto.randomUUID();
      setError(failure);
    } finally { setPending(false); }
  }
  return <div className="buy-box">
    <label>Jumlah
      <input type="number" min={1} max={max} value={quantity} disabled={pending}
        onChange={event => { setQuantity(Math.max(1, Math.min(max, Math.trunc(Number(event.target.value)) || 1))); key.current = crypto.randomUUID(); }} />
    </label>
    <button className="button buy-button" onClick={buy} disabled={pending}>{pending ? "Memproses..." : "Beli sekarang"}</button>
    <Failure error={error} />
  </div>;
}

export function OrderList({ session }: { session: Session }) {
  const [orders, setOrders] = useState<Order[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState<unknown>(null), [revision, setRevision] = useState(0);
  function load(after: string | null, signal?: AbortSignal) {
    setLoading(true); setError(null);
    return request<{ nodes: Order[]; pageInfo: { nextCursor: string | null } }>(`/orders?limit=20${after ? `&cursor=${encodeURIComponent(after)}` : ""}`, session, {}, signal)
      .then(page => { if (signal?.aborted) return; setOrders(current => after ? [...current, ...page.nodes] : page.nodes); setCursor(page.pageInfo.nextCursor); })
      .catch(failure => { if (!signal?.aborted) setError(failure); })
      .finally(() => { if (!signal?.aborted) setLoading(false); });
  }
  useEffect(() => { const controller = new AbortController(); load(null, controller.signal); return () => controller.abort(); }, [session.token, revision]);
  const seller = session.role === "seller";
  return <section className="orders-page">
    <span className="eyebrow">{seller ? "TOKO SAYA" : "AKUN SAYA"}</span>
    <h1>{seller ? "Pesanan Masuk" : "Pesanan Saya"}</h1>
    {error ? <><Failure error={error} /><button className="button outline" onClick={() => setRevision(value => value + 1)}>Coba lagi</button></> : null}
    {!loading && !error && orders.length === 0 && <p className="subtle-text">{seller ? "Belum ada pesanan untuk tokomu." : "Belum ada pesanan. Pilih produk di katalog untuk mulai berbelanja."}</p>}
    <ul className="order-list">
      {orders.map(order => <li key={order.id}>
        <a className="order-card" href={`#/pesanan/${order.id}`}>
          <span><strong>{order.items.map(item => item.name).join(", ")}</strong><small>{dateTime(order.createdAt)}</small></span>
          <span className={`order-status status-${order.status.toLowerCase()}`}>{statusLabel[order.status]}</span>
          <strong>{rupiah(order.totalAmount)}</strong>
        </a>
      </li>)}
    </ul>
    {loading && <p className="subtle-text" aria-busy="true">Memuat pesanan...</p>}
    {cursor && !loading && <button className="button outline" onClick={() => load(cursor)}>Muat lebih banyak</button>}
  </section>;
}

export function OrderDetail({ id, session }: { id: string; session: Session }) {
  const [order, setOrder] = useState<Order | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(""), [actionError, setActionError] = useState<unknown>(null), [notice, setNotice] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    request<Order>(`/orders/${encodeURIComponent(id)}`, session, {}, controller.signal)
      .then(value => { if (!controller.signal.aborted) setOrder(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, session.token, revision]);
  async function act(action: "cancel" | "ship" | "complete") {
    setBusy(action); setActionError(null); setNotice(""); setConfirmCancel(false);
    try { setOrder(await request<Order>(`/orders/${encodeURIComponent(id)}/${action}`, session, { method: "POST" })); }
    catch (failure) { setActionError(failure); }
    finally { setBusy(""); }
  }
  async function pay() {
    setBusy("pay"); setActionError(null); setNotice("");
    try {
      const payment = await request<{ status: string; paymentUrl?: string }>(`/payments?orderId=${encodeURIComponent(id)}`, session);
      if (payment.paymentUrl) window.open(payment.paymentUrl, "_blank", "noopener");
      else setNotice("Link pembayaran sedang disiapkan. Coba lagi dalam beberapa detik.");
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "NOT_FOUND") setNotice("Link pembayaran sedang disiapkan. Coba lagi dalam beberapa detik.");
      else setActionError(failure);
    } finally { setBusy(""); }
  }
  if (loading) return <p className="subtle-text orders-page" aria-busy="true">Memuat pesanan...</p>;
  if (error || !order) return <section className="orders-page">
    <h1>Pesanan tidak dapat dibuka</h1>
    <Failure error={error || new Error("Pesanan tidak ditemukan.")} />
    <a className="button outline" href="#/pesanan">Kembali ke pesanan</a>
  </section>;
  const links = order._links;
  return <section className="orders-page order-detail">
    <a className="text-link" href="#/pesanan">Kembali ke daftar pesanan</a>
    <h1>Detail Pesanan</h1>
    <p className="order-meta">
      <span className={`order-status status-${order.status.toLowerCase()}`}>{statusLabel[order.status]}</span>
      <span>Dibuat {dateTime(order.createdAt)}</span>
      {order.status === "PENDING_PAYMENT" && <span>Bayar sebelum {dateTime(order.expiresAt)}</span>}
      {order.status === "CANCELLED" && order.cancellationReason === "PAYMENT_FAILED" && <span>Pembayaran gagal</span>}
    </p>
    {order.requiresReconciliation && <p className="order-notice" role="status">Pembayaran untuk pesanan ini sedang diperiksa oleh tim kami.</p>}
    <table className="order-items">
      <thead><tr><th scope="col">Produk</th><th scope="col">Harga</th><th scope="col">Jumlah</th><th scope="col">Subtotal</th></tr></thead>
      <tbody>{order.items.map(item => <tr key={item.productId}><td>{item.name}</td><td>{rupiah(item.unitPrice)}</td><td>{item.quantity}</td><td>{rupiah(item.subtotal)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={3}>Total</th><td>{rupiah(order.totalAmount)}</td></tr></tfoot>
    </table>
    <div className="order-actions">
      {links.pay && <button className="button" onClick={pay} disabled={!!busy}>{busy === "pay" ? "Membuka pembayaran..." : "Bayar sekarang"}</button>}
      {links.ship && <button className="button" onClick={() => act("ship")} disabled={!!busy}>{busy === "ship" ? "Menyimpan..." : "Tandai sudah dikirim"}</button>}
      {links.complete && <button className="button" onClick={() => act("complete")} disabled={!!busy}>{busy === "complete" ? "Menyimpan..." : "Pesanan sudah diterima"}</button>}
      {links.cancel && (confirmCancel
        ? <><button className="button danger" onClick={() => act("cancel")} disabled={!!busy}>{busy === "cancel" ? "Membatalkan..." : "Ya, batalkan pesanan"}</button>
          <button className="button outline" onClick={() => setConfirmCancel(false)} disabled={!!busy}>Tidak jadi</button></>
        : <button className="button outline" onClick={() => setConfirmCancel(true)} disabled={!!busy}>Batalkan pesanan</button>)}
      <button className="button outline" onClick={() => setRevision(value => value + 1)} disabled={!!busy}>Muat ulang status</button>
    </div>
    {notice && <p className="order-notice" role="status">{notice}</p>}
    <Failure error={actionError} />
  </section>;
}
