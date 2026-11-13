import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { allProducts, ApiError, rupiah, type Product } from "./api";
import { requestOrder, OrderFailure, type Order } from "./order-api";
import type { Session } from "./auth";

interface Item { productId: string; quantity: number }
interface Attempt { key: string; fingerprint: string }
interface SavedCart { version: 1; items: Item[]; attempts: Record<string, Attempt> }
const emptyCart = (): SavedCart => ({ version: 1, items: [], attempts: {} });
function readCart(key: string | null): SavedCart {
  try {
    const saved = key && JSON.parse(localStorage.getItem(key) || "null");
    if (!saved || saved.version !== 1 || !Array.isArray(saved.items)) return emptyCart();
    const seen = new Set<string>();
    const items: Item[] = saved.items.slice(0, 200).filter((item: Item) => {
      if (!item || typeof item.productId !== "string" || !item.productId || item.productId.length > 100 || seen.has(item.productId) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) return false;
      seen.add(item.productId); return true;
    }).map(({ productId, quantity }: Item) => ({ productId, quantity }));
    const attempts: Record<string, Attempt> = {};
    for (const [shop, attempt] of Object.entries(saved.attempts || {}).slice(0, 200) as [string, Attempt][]) {
      if (attempt && /^[a-f\d-]{36}$/i.test(attempt.key) && typeof attempt.fingerprint === "string" && attempt.fingerprint.length <= 5000) attempts[shop] = attempt;
    }
    return { version: 1, items, attempts };
  } catch { return emptyCart(); }
}

interface CartState {
  items: Item[];
  storageWarning: string;
  add: (id: string, quantity: number, available: number) => void;
  change: (id: string, quantity: number) => void;
  begin: (shop: string, items: Item[]) => string;
  complete: (shop: string, items: Item[], key: string) => void;
}
const CartContext = createContext<CartState | null>(null);
export function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("CartProvider diperlukan");
  return cart;
}
export function CartProvider({ owner, children }: { owner?: string; children: ReactNode }) {
  const storageKey = owner ? `zenta:cart:v1:${owner}` : null;
  const [saved, setSaved] = useState(() => readCart(storageKey));
  const current = useRef(saved);
  const [storageWarning, setStorageWarning] = useState("");
  function commit(next: SavedCart) {
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageWarning("");
    } catch { setStorageWarning("Penyimpanan browser tidak tersedia. Keranjang hanya disimpan sampai halaman ditutup."); }
    current.current = next; setSaved(next);
  }
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
        const next = readCart(storageKey); current.current = next; setSaved(next);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);
  function add(id: string, quantity: number, available: number) {
    if (!owner) throw new ApiError("Masuk sebagai pembeli untuk menambahkan produk.");
    const old = current.current;
    const total = (old.items.find(item => item.productId === id)?.quantity || 0) + quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || total > Math.min(available, 100)) throw new ApiError("Jumlah di keranjang melebihi stok tersedia atau batas 100 produk.");
    if (!old.items.some(item => item.productId === id) && old.items.length >= 200) throw new ApiError("Keranjang penuh. Selesaikan pembelian atau hapus produk terlebih dahulu.");
    const items = old.items.filter(item => item.productId !== id);
    commit({ ...old, items: [...items, { productId: id, quantity: total }] });
  }
  function change(id: string, quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 100) return;
    commit({ ...current.current, items: current.current.items.flatMap(item => item.productId !== id ? [item] : quantity ? [{ ...item, quantity }] : []) });
  }
  function begin(shop: string, items: Item[]) {
    const fingerprint = JSON.stringify([...items].sort((a, b) => a.productId.localeCompare(b.productId)));
    const previous = current.current.attempts[shop];
    if (previous?.fingerprint === fingerprint) return previous.key;
    const key = crypto.randomUUID();
    commit({ ...current.current, attempts: { ...current.current.attempts, [shop]: { key, fingerprint } } });
    return key;
  }
  function complete(shop: string, items: Item[], key: string) {
    if (current.current.attempts[shop]?.key !== key) return;
    const remaining = current.current.items.flatMap(item => {
      const quantity = item.quantity - (items.find(paid => paid.productId === item.productId)?.quantity || 0);
      return quantity > 0 ? [{ ...item, quantity }] : [];
    });
    const attempts = { ...current.current.attempts }; delete attempts[shop];
    commit({ ...current.current, items: remaining, attempts });
  }
  return <CartContext.Provider value={{ items: saved.items, storageWarning, add, change, begin, complete }}>{children}</CartContext.Provider>;
}

export function CartLink() {
  const { items } = useCart();
  return <a href="#/keranjang" aria-current={location.hash === "#/keranjang" ? "page" : undefined}>Keranjang ({items.reduce((total, item) => total + item.quantity, 0)})</a>;
}

export function Cart({ session }: { session: Session }) {
  const cart = useCart();
  const [products, setProducts] = useState<Product[]>([]), [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null), [checkoutError, setCheckoutError] = useState<unknown>(null);
  const [revision, setRevision] = useState(0), [pending, setPending] = useState("");
  const submitting = useRef(false);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(null);
    allProducts(undefined, controller.signal).then(data => { if (!controller.signal.aborted) setProducts(data); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  const shops = new Map<string, { name: string; rows: { item: Item; product: Product }[] }>();
  const missing: Item[] = [];
  for (const item of cart.items) {
    const product = products.find(candidate => candidate.id === item.productId);
    if (!product) { missing.push(item); continue; }
    const group = shops.get(product.shop.id) || { name: product.shop.name, rows: [] };
    group.rows.push({ item, product }); shops.set(product.shop.id, group);
  }
  async function checkout(shop: string, items: Item[]) {
    if (submitting.current) return;
    submitting.current = true; setPending(shop); setCheckoutError(null);
    const key = cart.begin(shop, items);
    try {
      const order = await requestOrder<Order>("/orders", session, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ items }) });
      cart.complete(shop, items, key);
      location.hash = `/pesanan/${order.id}`;
    } catch (failure) { setCheckoutError(failure); }
    finally { submitting.current = false; setPending(""); }
  }
  return <section className="cart-page orders-page">
    <span className="eyebrow">AKUN SAYA</span><h1>Keranjang Belanja</h1>
    <p className="subtle-text">Checkout dilakukan per toko. Harga dan stok mengikuti katalog terbaru, dan total akhir ditampilkan pada pesanan.</p>
    {cart.storageWarning && <p role="status">{cart.storageWarning}</p>}
    <button className="button outline" onClick={() => setRevision(value => value + 1)} disabled={loading || !!pending}>Muat ulang harga dan stok</button>
    {loading ? <p aria-busy="true">Memuat keranjang...</p> : error ? <OrderFailure error={error} /> : <>
      {!cart.items.length && <div className="cart-empty"><p>Keranjang masih kosong.</p><a className="button" href="#/">Jelajahi katalog</a></div>}
      {[...shops].map(([id, group]) => {
        const invalid = group.rows.length > 20 || group.rows.some(({ item, product }) => item.quantity > product.available);
        const total = group.rows.reduce((sum, { item, product }) => sum + item.quantity * product.price, 0);
        return <section key={id} className="cart-shop" aria-label={`Keranjang ${group.name}`}>
          <h2>{group.name}</h2>
          <ul className="cart-items">{group.rows.map(({ item, product }) => <li key={product.id}>
            <div><a className="cart-product-name" href={`#/produk/${encodeURIComponent(product.id)}`}>{product.name}</a><p>{rupiah(product.price)} / produk</p>
              <p className={item.quantity > product.available ? "order-error" : "subtle-text"}>{product.available ? `Tersedia ${product.available} produk` : "Stok habis"}</p></div>
            <label>Jumlah<span className="sr-only"> {product.name}</span><input aria-label={`Jumlah ${product.name}`} type="number" min={1} max={Math.min(product.available, 100)} value={item.quantity} disabled={!!pending}
              onChange={event => cart.change(product.id, Number(event.target.value) || 1)} /></label>
            <strong>{rupiah(item.quantity * product.price)}</strong>
            <button className="button outline" aria-label={`Hapus ${product.name}`} disabled={!!pending} onClick={() => cart.change(product.id, 0)}>Hapus</button>
          </li>)}</ul>
          {invalid && <p className="order-error" role="status">Sesuaikan jumlah dengan stok tersedia. Maksimal 20 jenis produk dalam satu pesanan.</p>}
          <div className="cart-shop-total"><span>Subtotal toko <strong>{rupiah(total)}</strong></span>
            <button className="button" disabled={invalid || !!pending} onClick={() => checkout(id, group.rows.map(({ item }) => ({ ...item })))}>{pending === id ? "Memproses..." : `Checkout ${group.name}`}</button></div>
        </section>;
      })}
      {!!missing.length && <section className="cart-shop"><h2>Produk tidak tersedia</h2><p>Produk berikut sudah tidak tersedia di katalog. Hapus untuk merapikan keranjang.</p><ul>{missing.map(item => <li key={item.productId}>Produk tidak tersedia · jumlah {item.quantity} <button className="button outline" disabled={!!pending} onClick={() => cart.change(item.productId, 0)}>Hapus produk tidak tersedia</button></li>)}</ul></section>}
    </>}
    <OrderFailure error={checkoutError} />
  </section>;
}
