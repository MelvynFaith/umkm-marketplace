import { useEffect, useRef, useState } from "react";
import { ApiError, rupiah } from "./api";
import { requestOrder as request, OrderFailure as Failure, type Order, type Status } from "./order-api";
import { useCart } from "./Cart";
import type { Session } from "./auth";

// Checkout pages the Payment service may return. Xendit Test Mode invoices use checkout-staging, live invoices
// use checkout.
const paymentHosts = ["checkout-staging.xendit.co", "checkout.xendit.co"];
// The payment link is prepared by Payment within seconds of checkout. The page asks for it a few times, with
// growing gaps, and then leaves the "Bayar sekarang" button as the manual fallback. Seven requests in about
// 41 seconds per order view keep the load on Payment and its database small.
const paymentPollDelays = [2000, 3000, 5000, 5000, 8000, 8000, 10000];
function checkoutHref(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && paymentHosts.includes(url.hostname) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
const paymentUnavailableCodes = ["SERVICE_NOT_CONFIGURED", "PAYMENT_NOT_CONFIGURED", "XENDIT_NOT_CONFIGURED", "UPSTREAM_UNAVAILABLE"];

const statusLabel: Record<Status, string> = {
  PENDING_PAYMENT: "Menunggu pembayaran", PAID: "Dibayar", SHIPPED: "Dikirim",
  COMPLETED: "Selesai", CANCELLED: "Dibatalkan", EXPIRED: "Kedaluwarsa",
};
const dateTime = (value: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

// FR-UI-04: buy one product. The Idempotency-Key stays the same while a retry is safe, so a double click
// or a retry after a timeout never creates a second order.
export function BuyBox({ productId, available, session }: { productId: string; available: number; session: Session | null }) {
  const [quantity, setQuantity] = useState(1), [pending, setPending] = useState(false), [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState("");
  const cart = useCart();
  const key = useRef(crypto.randomUUID());
  if (!session) return (
    <div className="buy-box">
      <a className="button buy-button" href="#/masuk">Masuk untuk membeli</a>
    </div>
  );
  if (session.role !== "buyer" || available < 1) return null;
  const max = Math.min(available, 100);
  async function buy() {
    setPending(true); setError(null); setNotice("");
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
    <button className="button outline" disabled={pending} onClick={() => {
      setError(null); setNotice("");
      try { cart.add(productId, quantity, available); setNotice("Produk ditambahkan ke keranjang."); }
      catch (failure) { setError(failure); }
    }}>Tambah ke keranjang</button>
    {notice && <p className="buy-notice" role="status">{notice} <a href="#/keranjang">Lihat keranjang</a></p>}
    {cart.storageWarning && <p className="buy-notice" role="status">{cart.storageWarning}</p>}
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
  const [paymentUrl, setPaymentUrl] = useState("");
  const [reachedDeadline, setReachedDeadline] = useState<number>();
  const mutationVersion = useRef(0), mutating = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    request<Order>(`/orders/${encodeURIComponent(id)}`, session, {}, controller.signal)
      .then(value => { if (!controller.signal.aborted) setOrder(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, session.token, revision]);
  useEffect(() => {
    if (order?.status !== "PENDING_PAYMENT") { setPaymentUrl(""); return; }
    const controller = new AbortController();
    function refresh() {
      if (document.visibilityState !== "visible" || mutating.current) return;
      const version = mutationVersion.current;
      request<Order>(`/orders/${encodeURIComponent(id)}`, session, {}, controller.signal)
        .then(value => { if (!controller.signal.aborted && version === mutationVersion.current && !mutating.current) setOrder(value); })
        .catch(() => {});
    }
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); clearInterval(interval); window.removeEventListener("focus", refresh); };
  }, [id, session.token, order?.status]);
  const deadline = order?.status === "PENDING_PAYMENT" ? Date.parse(order.expiresAt) : undefined;
  const paymentWindowEnded = deadline !== undefined && (deadline === reachedDeadline || deadline <= Date.now());
  const canPay = Boolean(order?._links?.pay) && !paymentWindowEnded;
  useEffect(() => {
    if (deadline === undefined || !Number.isFinite(deadline) || deadline <= Date.now()) return;
    const timer = window.setTimeout(() => setReachedDeadline(deadline), deadline - Date.now());
    return () => window.clearTimeout(timer);
  }, [deadline]);
  useEffect(() => {
    if (order?.status !== "PENDING_PAYMENT" || !canPay || paymentUrl) return;
    const controller = new AbortController();
    let timer = 0, attempt = 0;
    const schedule = () => {
      if (controller.signal.aborted || attempt >= paymentPollDelays.length) return;
      timer = window.setTimeout(async () => {
        // A hidden tab does not use up an attempt; the check resumes when the buyer comes back.
        if (document.visibilityState === "visible" && !mutating.current) {
          attempt += 1;
          try {
            const payment = await request<{ status?: string; paymentUrl?: unknown }>(`/payments?orderId=${encodeURIComponent(id)}`, session, {}, controller.signal);
            if (controller.signal.aborted || (deadline !== undefined && deadline <= Date.now())) return;
            const href = payment?.status === "READY" ? checkoutHref(payment.paymentUrl) : null;
            if (href) { setPaymentUrl(href); setNotice("Link pembayaran siap. Tekan Bayar sekarang."); return; }
            if (payment?.status && ["SUCCEEDED", "FAILED", "EXPIRED", "CANCELLED"].includes(payment.status)) return;
          } catch { /* the button stays available */ }
        }
        schedule();
      }, paymentPollDelays[attempt]);
    };
    schedule();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, session.token, order?.status, canPay, paymentUrl, deadline]);
  async function act(action: "cancel" | "ship" | "complete") {
    mutating.current = true; mutationVersion.current += 1;
    setBusy(action); setActionError(null); setNotice(""); setConfirmCancel(false);
    try { setOrder(await request<Order>(`/orders/${encodeURIComponent(id)}/${action}`, session, { method: "POST" })); }
    catch (failure) { setActionError(failure); }
    finally { mutating.current = false; setBusy(""); }
  }
  async function pay() {
    if (!canPay || (deadline !== undefined && deadline <= Date.now())) return;
    setBusy("pay"); setActionError(null); setNotice(""); setPaymentUrl("");
    try {
      const payment = await request<{ status: string; paymentUrl?: string }>(`/payments?orderId=${encodeURIComponent(id)}`, session);
      if (deadline !== undefined && deadline <= Date.now()) return;
      if (!payment || !["PENDING", "READY", "SUCCEEDED", "FAILED", "EXPIRED", "CANCELLED"].includes(payment.status) ||
          (payment.status === "READY" && (typeof payment.paymentUrl !== "string" || !payment.paymentUrl.trim()))) {
        throw new ApiError("Layanan pembayaran belum tersedia. Silakan coba lagi nanti.", "PAYMENT_NOT_CONFIGURED");
      }
      if (payment.status === "READY" && payment.paymentUrl) {
        const url = new URL(payment.paymentUrl);
        if (url.protocol !== "https:" || !paymentHosts.includes(url.hostname) || url.username || url.password) {
          throw new Error("Tautan pembayaran belum valid. Silakan hubungi pengelola.");
        }
        setPaymentUrl(url.href);
        window.open(url.href, "_blank", "noopener,noreferrer");
        setNotice("Halaman pembayaran dibuka. Jika tab baru tidak muncul, gunakan tautan pembayaran di bawah.");
      } else if (payment.status === "SUCCEEDED") {
        setNotice("Pembayaran sudah diterima. Muat ulang status jika pesanan masih menunggu pembaruan.");
        setRevision(value => value + 1);
      } else if (["FAILED", "EXPIRED", "CANCELLED"].includes(payment.status)) {
        setPaymentUrl(""); setNotice("Pembayaran sudah berakhir. Muat ulang status pesanan untuk melanjutkan.");
        setRevision(value => value + 1);
      } else setNotice("Link pembayaran sedang disiapkan. Coba lagi dalam beberapa detik.");
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "NOT_FOUND") setNotice("Link pembayaran sedang disiapkan. Coba lagi dalam beberapa detik.");
      else if (failure instanceof ApiError && paymentUnavailableCodes.includes(failure.code)) {
        setNotice("Layanan pembayaran belum tersedia. Silakan coba lagi nanti.");
      } else setActionError(failure);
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
      {order.status === "PENDING_PAYMENT" && (paymentWindowEnded
        ? <span>Batas pembayaran berakhir {dateTime(order.expiresAt)}</span>
        : <span>Bayar sebelum {dateTime(order.expiresAt)}</span>)}
      {order.status === "CANCELLED" && order.cancellationReason === "PAYMENT_FAILED" && <span>Pembayaran gagal</span>}
    </p>
    {order.requiresReconciliation && <p className="order-notice" role="status">Pembayaran untuk pesanan ini sedang diperiksa oleh tim kami.</p>}
    <table className="order-items">
      <thead><tr><th scope="col">Produk</th><th scope="col">Harga</th><th scope="col">Jumlah</th><th scope="col">Subtotal</th></tr></thead>
      <tbody>{order.items.map(item => <tr key={item.productId}><td>{item.name}</td><td>{rupiah(item.unitPrice)}</td><td>{item.quantity}</td><td>{rupiah(item.subtotal)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={3}>Total</th><td>{rupiah(order.totalAmount)}</td></tr></tfoot>
    </table>
    <div className="order-actions">
      {canPay && <button className="button" onClick={pay} disabled={!!busy}>{busy === "pay" ? "Membuka pembayaran..." : "Bayar sekarang"}</button>}
      {links.ship && <button className="button" onClick={() => act("ship")} disabled={!!busy}>{busy === "ship" ? "Menyimpan..." : "Tandai sudah dikirim"}</button>}
      {links.complete && <button className="button" onClick={() => act("complete")} disabled={!!busy}>{busy === "complete" ? "Menyimpan..." : "Pesanan sudah diterima"}</button>}
      {links.cancel && (confirmCancel
        ? <><button className="button danger" onClick={() => act("cancel")} disabled={!!busy}>{busy === "cancel" ? "Membatalkan..." : "Ya, batalkan pesanan"}</button>
          <button className="button outline" onClick={() => setConfirmCancel(false)} disabled={!!busy}>Tidak jadi</button></>
        : <button className="button outline" onClick={() => setConfirmCancel(true)} disabled={!!busy}>Batalkan pesanan</button>)}
      <button className="button outline" onClick={() => setRevision(value => value + 1)} disabled={!!busy}>Muat ulang status</button>
    </div>
    {notice && !paymentWindowEnded && <p className="order-notice" role="status">{notice}</p>}
    {paymentUrl && canPay && <a className="button outline" href={paymentUrl} target="_blank" rel="noopener noreferrer">Buka halaman pembayaran</a>}
    <Failure error={actionError} />
  </section>;
}
