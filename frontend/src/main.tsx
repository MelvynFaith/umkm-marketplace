import { ReactivationForm } from "./reactivation";
import {
  Fragment,
  StrictMode,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  allProducts,
  ApiError,
  categoryLabel,
  fields,
  graphql,
  resolveCatalogImageUrl,
  rupiah,
  uploadProductImage,
  type Product,
} from "./api";
import { ProductPhotoField } from "./ProductPhotoField";
import { useAuth } from "./auth";
import { AccountMenu, AccountProfile, roleLabel, useAccountProfile } from "./Account";
import { SellerApplication, AdminApplications } from './onboarding';
import { SellerCatalogActions, SellerDeleteProductButton } from "./SellerCatalogActions";
import { HeroCarousel } from "./HeroCarousel";
import { BuyBox, OrderDetail, OrderList } from "./Orders";
import { Cart, CartLink, CartProvider } from "./Cart";
import type { Session } from "./auth";
import "./styles.css";

function Icon({
  name,
  size = 20,
}: {
  name:
    | "search"
    | "arrow"
    | "bag"
    | "grid"
    | "box"
    | "logout"
    | "back"
    | "close"
    | "check"
    | "alert";
  size?: number;
}) {
  const paths = {
    search: "m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    bag: "M5 7h14l1 14H4L5 7Zm3 0V5a4 4 0 0 1 8 0v2",
    grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    box: "m3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10",
    logout: "M9 4H4v16h5m6-13 5 5-5 5m-7-5h12",
    back: "M20 12H4m6-6-6 6 6 6",
    close: "m6 6 12 12M6 18 18 6",
    check: "m5 12 4 4L19 6",
    alert: "M12 8v5m0 3v1M12 3 2 21h20L12 3Z",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
function GoogleMark() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.6h3.3c2-1.8 2.9-4.3 2.9-7.5Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.6c-.9.6-2 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.9v2.6A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.3 13.8a6 6 0 0 1 0-3.6V7.6H2.9a10 10 0 0 0 0 8.8l3.4-2.6Z"
      />
      <path
        fill="#EA4335"
        d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A9.5 9.5 0 0 0 12 2a10 10 0 0 0-9.1 5.6l3.4 2.6A6 6 0 0 1 12 6Z"
      />
    </svg>
  );
}
type ProductImageInfo = { kind: "custom" | "demo" | "none"; src: string; srcSet?: string };
function resolveProductImage(product: Product): ProductImageInfo {
  const customSrc = resolveCatalogImageUrl(product.imageUrl);
  if (customSrc) {
    return { kind: "custom", src: customSrc };
  }
  const demoName =
    product.id === "p-1" && product.shop.id === "shop-d"
      ? "kopi-rumpun-arabika"
      : product.id === "p-2" && product.shop.id === "shop-other"
        ? "kaos-laras-katun"
        : (product.shop.id === "shop-d" && /^demo-food-0[1-9]$/.test(product.id) && product.category === "FOOD") ||
            (product.shop.id === "shop-other" && /^demo-clothing-0[1-9]$/.test(product.id) && product.category === "CLOTHING")
          ? product.id
          : null;
  if (!demoName) return { kind: "none", src: "/product-placeholder.svg" };
  return {
    kind: "demo",
    src: `/products/${demoName}-960.webp`,
    srcSet: `/products/${demoName}-480.webp 480w, /products/${demoName}-960.webp 960w`,
  };
}
function ProductImage({
  product,
  className = "",
  sizes = "(max-width: 640px) 50vw, 240px",
  decorative = false,
}: {
  product: Product;
  className?: string;
  sizes?: string;
  decorative?: boolean;
}) {
  const info = resolveProductImage(product);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [info.src]);
  const empty = info.kind === "none" || failed;
  const alt = decorative
    ? ""
    : empty
      ? `Belum ada foto ${product.name}`
      : info.kind === "demo"
        ? `Ilustrasi ${product.name}`
        : product.name;
  return (
    <div className={`product-image ${className}`}>
      <img
        src={failed ? "/product-placeholder.svg" : info.src}
        srcSet={failed ? undefined : info.srcSet}
        sizes={info.srcSet && !failed ? sizes : undefined}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
      {empty && <span className="image-empty-label">Belum ada foto</span>}
      {product.available === 0 && (
        <span className="stock-overlay">Stok habis</span>
      )}
    </div>
  );
}
const DETAIL_SIZES = "(max-width: 900px) 100vw, 560px";
const ZOOM_SIZES = "(max-width: 1000px) 95vw, 960px";
function ProductCard({ product: p }: { product: Product }) {
  return <a className="product-card" href={`#/produk/${encodeURIComponent(p.id)}`}>
    <ProductImage product={p} decorative />
    <div className="product-card-body">
      <span className="product-category">{categoryLabel(p.category)}</span>
      <h3 title={p.name}>{p.name}</h3>
      <div className="card-bottom">
        <strong>{rupiah(p.price)}</strong>
        <p className="shop-name"><Icon name="bag" size={14} /><span>{p.shop.name}</span></p>
        <span className={`stock ${p.available === 0 ? "sold-out" : ""}`}>
          {p.available ? `Stok tersedia: ${p.available}` : "Stok habis"}
        </span>
      </div>
    </div>
  </a>;
}

function MoreProducts({ product }: { product: Product }) {
  const [data, setData] = useState<{ shop: Product[]; other: Product[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setFailed(false);
    graphql<{ fromShop: { nodes: Product[] }; catalog: { nodes: Product[] } }>(
      `query MoreProducts($shop: ID!) {
        fromShop: products(filter: { shopId: $shop }, first: 5) { nodes { ${fields} } }
        catalog: products(first: 8) { nodes { ${fields} } }
      }`, { shop: product.shop.id }, undefined, controller.signal,
    ).then(result => {
      if (!controller.signal.aborted) setData({
        shop: result.fromShop.nodes.filter(p => p.id !== product.id).slice(0, 4),
        other: result.catalog.nodes.filter(p => p.id !== product.id && p.shop.id !== product.shop.id).slice(0, 4),
      });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [product.id, product.shop.id, revision]);
  return <section className="detail-more" id="produk-toko" aria-label="Produk lainnya">
    <div className="detail-section-heading"><div><span className="eyebrow">DARI TOKO INI</span><h2>Produk lain dari {product.shop.name}</h2></div></div>
    {failed ? <div className="more-error" role="status">Produk lainnya belum dapat dimuat. <button className="text-link" onClick={() => setRevision(x => x + 1)}>Coba lagi</button></div>
      : !data ? <p className="subtle-text" role="status">Memuat produk lainnya…</p>
      : <>
        {data.shop.length ? <div className="product-grid">{data.shop.map(p => <ProductCard key={p.id} product={p} />)}</div>
          : <p className="detail-empty">Belum ada produk lain dari toko ini.</p>}
        {data.other.length > 0 && <div className="other-products"><div className="detail-section-heading"><h2>Jelajahi produk lainnya</h2><a className="text-link" href="#/">Lihat katalog <Icon name="arrow" size={16} /></a></div><div className="product-grid">{data.other.map(p => <ProductCard key={p.id} product={p} />)}</div></div>}
      </>}
  </section>;
}

function Notice({
  children,
  danger = false,
}: {
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <div
      className={`notice ${danger ? "danger" : ""}`}
      role={danger ? "alert" : "status"}
    >
      <Icon name={danger ? "alert" : "check"} />
      <div>{children}</div>
    </div>
  );
}
function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon name="box" size={32} />
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}
function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  const e = error instanceof Error ? error : new Error("Terjadi kesalahan.");
  return (
    <EmptyState
      title="Belum dapat memuat data"
      action={
        <button className="button" onClick={retry}>
          Coba Lagi
        </button>
      }
    >
      {e.message}
      {error instanceof ApiError && error.correlationId && (
        <small className="error-reference">
          ID bantuan: {error.correlationId}
        </small>
      )}
    </EmptyState>
  );
}
function Skeleton() {
  return (
    <div className="product-grid" aria-label="Memuat produk" aria-busy="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div className="skeleton-card" key={i}>
          <div className="skeleton-picture" />
          <div className="skeleton-line" />
          <div className="skeleton-line short" />
        </div>
      ))}
    </div>
  );
}
function useRoute() {
  const [route, setRoute] = useState(location.hash.slice(1) || "/");
  const previous = useRef(route);
  useEffect(() => {
    const change = () => {
      const next = location.hash.slice(1) || "/";
      const sameCatalog = isCatalogRoute(previous.current) && isCatalogRoute(next);
      previous.current = next;
      setRoute(next);
      if (!sameCatalog) window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return route;
}
function useProducts(token?: string) {
  const [products, setProducts] = useState<Product[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setProducts([]);
    allProducts(token, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setProducts(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token, revision]);
  return {
    products,
    loading,
    error,
    reload: () => setRevision((x) => x + 1),
    setProducts,
  };
}

const CATEGORY_HASH: Record<string, string> = { ALL: "/", FOOD: "/kategori/makanan", CLOTHING: "/kategori/pakaian" };
const isCatalogRoute = (route: string) => route === "/" || route.startsWith("/kategori/");
function Catalog({
  search,
  clearSearch,
  initialCategory = "ALL",
}: {
  search: string;
  clearSearch: () => void;
  initialCategory?: string;
}) {
  const { products, loading, error, reload } = useProducts();
  const [category, setCategory] = useState(initialCategory),
    [sort, setSort] = useState("default"),
    [page, setPage] = useState(1);
  useEffect(() => setCategory(initialCategory), [initialCategory]);
  useEffect(() => setPage(1), [category, sort, search]);
  const showCategory = (value: string) => {
    setCategory(value);
    location.hash = CATEGORY_HASH[value] ?? "/";
  };
  const filtered = products.filter(
    (p) =>
      (category === "ALL" || p.category === category) &&
      `${p.name} ${p.shop.name}`
        .toLocaleLowerCase("id")
        .includes(search.trim().toLocaleLowerCase("id")),
  );
  filtered.sort(
    (a, b) =>
      Number(b.available > 0) - Number(a.available > 0) ||
      (sort === "price-asc" ? a.price - b.price : sort === "price-desc" ? b.price - a.price : 0),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / 10));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * 10;
  const pageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1)
    .filter(number => number === 1 || number === pageCount || Math.abs(number - currentPage) <= 1);
  function changePage(number: number) {
    setPage(number);
    document.getElementById("produk")?.scrollIntoView({ block: "start" });
  }
  return (
    <>
      <HeroCarousel selectCategory={value => { showCategory(value); clearSearch(); }} />
      <section
        id="produk"
        className="catalog-section"
        aria-labelledby="catalog-title"
      >
        <div className="section-heading">
          <div>
            <span className="eyebrow">PILIHAN LOKAL</span>
            <h2 id="catalog-title">Temukan produkmu</h2>
          </div>
          <span className="section-note">
            Katalog dapat dilihat tanpa login
          </span>
        </div>
        <p className="subtle-text">Kedai Rumpun dan Rumah Laras adalah toko fiktif untuk demonstrasi proyek.</p>
        <div className="catalog-controls">
          <div className="category-tabs" aria-label="Kategori produk">
            {[
              ["ALL", "Semua Produk"],
              ["FOOD", "Makanan"],
              ["CLOTHING", "Pakaian"],
            ].map(([value, label]) => (
              <button
                key={value}
                aria-pressed={category === value}
                className={category === value ? "active" : ""}
                onClick={() => showCategory(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="sort-control">
            Urutkan
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="default">Stok tersedia dulu</option>
              <option value="price-asc">Harga terendah</option>
              <option value="price-desc">Harga tertinggi</option>
            </select>
          </label>
        </div>
        <div className="result-count" aria-live="polite">
          {!loading && !error && (
            <>
              <strong>{filtered.length} produk</strong>
              {search.trim() ? (
                <> untuk “{search.trim()}”</>
              ) : (
                " untuk dijelajahi"
              )}
            </>
          )}
        </div>
        {loading ? (
          <Skeleton />
        ) : error ? (
          <ErrorState error={error} retry={reload} />
        ) : !filtered.length ? (
          <EmptyState
            title={
              products.length
                ? "Produk belum ditemukan"
                : "Katalog masih kosong"
            }
            action={
              <button
                className="button outline"
                onClick={() => {
                  showCategory("ALL");
                  clearSearch();
                }}
              >
                Hapus Filter
              </button>
            }
          >
            {products.length
              ? "Coba kata kunci lain atau lihat semua kategori."
              : "Produk akan muncul di sini setelah tersedia."}
          </EmptyState>
        ) : (
          <>
            <div className="product-grid">
              {filtered.slice(start, start + 10).map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
            <div className="catalog-pagination">
              {pageCount > 1 && (
                <nav aria-label="Halaman katalog">
                  <button type="button" aria-label="Halaman sebelumnya" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}>
                    <Icon name="back" size={18} />
                  </button>
                  {pageNumbers.map((number, index) => (
                    <Fragment key={number}>
                      {index > 0 && number - pageNumbers[index - 1] > 1 && <span aria-hidden="true">…</span>}
                      <button type="button" aria-label={`Halaman ${number}`} aria-current={currentPage === number ? "page" : undefined} onClick={() => changePage(number)}>{number}</button>
                    </Fragment>
                  ))}
                  <button type="button" aria-label="Halaman berikutnya" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}>
                    <Icon name="arrow" size={18} />
                  </button>
                </nav>
              )}
              <p aria-live="polite">Menampilkan {start + 1}–{Math.min(start + 10, filtered.length)} dari {filtered.length} produk</p>
            </div>
          </>
        )}
      </section>
      <div className="catalog-footnote">
        <Icon name="bag" />
        <p>
          Kenali produk dan tokonya.
          <span> Lihat informasi lengkap sebelum menentukan pilihan.</span>
        </p>
      </div>
    </>
  );
}

function Detail({ id, editLink, session }: { id: string; editLink: boolean; session: Session | null }) {
  const imageDialog = useRef<HTMLDialogElement>(null);
  const [product, setProduct] = useState<Product | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setProduct(null);
    setError(null);
    graphql<{ product: Product | null }>(
      `query Detail($id: ID!) { product(id: $id) { ${fields} } }`,
      { id },
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setProduct(data.product);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, revision]);
  if (loading) return <Skeleton />;
  if (error)
    return <ErrorState error={error} retry={() => setRevision((x) => x + 1)} />;
  if (!product)
    return (
      <EmptyState
        title="Produk tidak ditemukan"
        action={
          <a href="#/" className="button">
            Kembali ke Katalog
          </a>
        }
      >
        Produk ini mungkin sudah tidak tersedia.
      </EmptyState>
    );
  const image = resolveProductImage(product);
  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <a href="#/">Katalog</a>
        <span>/</span>
        <a href={product.category === "FOOD" ? "#/kategori/makanan" : "#/kategori/pakaian"}>{categoryLabel(product.category)}</a>
        <span>/</span>
        <span>{product.name}</span>
      </nav>
      <article className="product-detail">
        <div className="detail-layout">
          <figure className="detail-gallery">
            {image.kind === "none" ? (
              <ProductImage product={product} className="detail-photo" sizes={DETAIL_SIZES} />
            ) : (
              <button className="detail-image-button" aria-label="Perbesar gambar produk" onClick={() => imageDialog.current?.showModal()}>
                <ProductImage product={product} className="detail-photo" sizes={DETAIL_SIZES} />
                <span className="image-zoom-label"><Icon name="search" size={14} /> Perbesar gambar</span>
              </button>
            )}
            {image.kind === "demo" && <figcaption className="image-caption">Gambar ilustrasi · merek demo fiktif</figcaption>}
            {image.kind === "custom" && <figcaption className="image-caption">Foto dari penjual</figcaption>}
          </figure>
          <div className="detail-info">
            <h1>{product.name}</h1>
            <button className="detail-shop" onClick={() => document.getElementById('informasi-toko')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><Icon name="bag" size={18} />{product.shop.name}<Icon name="arrow" size={14} /></button>
            <div className="detail-price-panel"><span>Harga produk</span><p className="detail-price">{rupiah(product.price)}</p></div>
            <span className={`availability ${product.available === 0 ? "sold-out" : ""}`}><Icon name={product.available ? "check" : "box"} size={16} />{product.available ? `Tersedia ${product.available} produk` : "Stok habis"}</span>
            <BuyBox key={product.id} productId={product.id} available={product.available} session={session} />
            <div className="detail-actions">
              <a href="#/" className="button outline">Kembali ke katalog <Icon name="arrow" size={16} /></a>
              {editLink && <a className="text-link seller-detail-link" href="#/seller">Kelola produk toko saya <Icon name="arrow" size={16} /></a>}
            </div>
          </div>

        </div>
        <nav className="detail-sections-nav" aria-label="Bagian detail produk">
          <button onClick={() => document.getElementById('spesifikasi-produk')?.scrollIntoView({ behavior: 'smooth' })}>Spesifikasi produk</button>
          <button onClick={() => document.getElementById('informasi-toko')?.scrollIntoView({ behavior: 'smooth' })}>Informasi toko</button>
          <button onClick={() => document.getElementById('produk-toko')?.scrollIntoView({ behavior: 'smooth' })}>Produk lainnya</button>
        </nav>
        <div className="detail-bottom-layout">
          <section className="detail-section" id="spesifikasi-produk">
            <h2>Spesifikasi produk</h2>
            <dl className="product-facts">
              {product.expiryDate && <div><dt>Tanggal kedaluwarsa</dt><dd>{new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(product.expiryDate))}</dd></div>}
              {product.size && <div><dt>Ukuran</dt><dd>{product.size}</dd></div>}
            </dl>
          </section>
          <section className="detail-section detail-store" id="informasi-toko">
            <span className="store-avatar"><Icon name="bag" size={28} /></span>
            <h2>{product.shop.name}</h2>
            <p className="subtle-text">Temukan produk yang tersedia dari toko ini.</p>
            <button className="button outline" onClick={() => document.getElementById('produk-toko')?.scrollIntoView({ behavior: 'smooth' })}>Lihat produk toko <Icon name="arrow" size={16} /></button>
          </section>
        </div>
        <MoreProducts key={product.id} product={product} />
      </article>
      {image.kind !== "none" && <dialog ref={imageDialog} className="product-image-dialog" aria-label="Gambar produk diperbesar" onClick={e => { if (e.target === e.currentTarget) imageDialog.current?.close(); }}>
        <button className="icon-button" aria-label="Tutup gambar" onClick={() => imageDialog.current?.close()}><Icon name="close" /></button>
        <ProductImage product={product} sizes={ZOOM_SIZES} />
        <p>{product.name}</p>
      </dialog>}
    </>
  );
}

function Login({ auth, register = false }: { auth: ReturnType<typeof useAuth>; register?: boolean }) {
  const notification = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = notification.current;
    if (auth.error && dialog && !dialog.open) dialog.showModal();
    else if (!auth.error && dialog?.open) dialog.close();
  }, [auth.error]);
  return (
    <section className="login-layout">
      <div className="login-intro">
        <div className="auth-brand-mark" aria-hidden="true"><img src="/brand/zenta-logo-500.webp" alt="" width="250" height="86" /></div>
        <h1>
          Dekat dengan{" "}
          <br />
          produk lokal.
        </h1>
        <p>
          Satu akun untuk menjelajahi produk dan mengelola toko yang terhubung
          dengan akunmu.
        </p>
        <a href="#/" className="text-link">
          <Icon name="back" size={17} /> Lihat katalog dulu
        </a>
      </div>
      <div className="login-panel">
        <span className="login-symbol">
          <Icon name="bag" size={30} />
        </span>
        <h2>{register ? "Daftar akun" : "Selamat datang kembali"}</h2>
        <p>{register ? "Mulai jelajahi produk lokal dengan akun Google-mu." : "Masuk ke ZENTA dengan akun Google."}</p>
        <dialog ref={notification} className="login-notification" aria-labelledby="login-notification-title" aria-describedby="login-notification-description" onCancel={auth.clearError}>
          <div className="login-notification-content">
            <span className="login-notification-symbol" aria-hidden="true"><Icon name="close" size={28} /></span>
            <h2 id="login-notification-title">{auth.error === "Akun Anda sedang ditangguhkan. Hubungi admin." ? "Akun ditangguhkan" : "Login belum berhasil"}</h2>
            <p id="login-notification-description">{auth.error === "Akun Anda sedang ditangguhkan. Hubungi admin." ? "Ajukan aktivasi kembali agar admin dapat meninjau akunmu." : auth.error}</p>
          </div>
          {auth.reactivationToken ? <ReactivationForm ticket={auth.reactivationToken} onClose={auth.clearError} /> : <button type="button" className="login-notification-ok" onClick={auth.clearError} autoFocus>OK</button>}
        </dialog>
        {auth.session ? (
          <>
            <Notice>
              Kamu sudah masuk sebagai{" "}
              {roleLabel(auth.session.role).toLocaleLowerCase("id")}.
            </Notice>
            <a
              className="button"
              href={auth.session.role === "admin" ? "#/admin" : auth.session.role === "seller" ? "#/seller" : "#/"}
            >
              Lanjutkan <Icon name="arrow" size={17} />
            </a>
          </>
        ) : (
          <>
            <button
              className="button google-button"
              onClick={auth.login}
              disabled={auth.pending}
            >
              <GoogleMark />
              {auth.pending
                ? "Menunggu login Google…"
                : register ? "Daftar dengan Google" : "Lanjutkan dengan Google"}
            </button>
            {auth.pending && (
              <p className="subtle-text" role="status">
                Selesaikan login di jendela Google yang terbuka.
              </p>
            )}
            <div className="login-divider" />
            <p className="login-note">
              {register ? "Akun baru otomatis terdaftar sebagai pembeli. Untuk berjualan, ajukan akses seller setelah masuk." : "Tidak perlu membuat kata sandi baru. Katalog tetap dapat dilihat tanpa login."}
            </p>
            {register && <p className="login-note">Sudah pernah masuk dengan Google? Akun yang sama tetap digunakan.</p>}
            <p className="auth-switch">
              {register ? "Sudah punya akun? " : "Baru di ZENTA? "}
              <a href={register ? "#/masuk" : "#/daftar"}>{register ? "Masuk" : "Daftar"}</a>
            </p>
          </>
        )}
      </div>
    </section>
  );
}

function EditProduct({
  product,
  token,
  onClose,
  onSaved,
}: {
  product: Product;
  token: string;
  onClose: () => void;
  onSaved: (p: Product) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const initialImageUrl =
    typeof product.imageUrl === "string" && /^https:\/\//i.test(product.imageUrl)
      ? product.imageUrl
      : "";
  const existingPhotoUrl = resolveCatalogImageUrl(product.imageUrl);
  const [name, setName] = useState(product.name),
    [price, setPrice] = useState(String(product.price)),
    [stock, setStock] = useState(String(product.onHand)),
    [attribute, setAttribute] = useState(
      product.expiryDate || product.size || "",
    ),
    [imageUrl, setImageUrl] = useState(initialImageUrl),
    [photoFile, setPhotoFile] = useState<File | null>(null),
    [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null),
    [removePhoto, setRemovePhoto] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const dirty =
    name !== product.name ||
    price !== String(product.price) ||
    stock !== String(product.onHand) ||
    attribute !== (product.expiryDate || product.size || "") ||
    Boolean(photoFile) ||
    removePhoto ||
    imageUrl.trim() !== initialImageUrl;
  useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photoFile]);
  const busy = useRef(false);
  busy.current = saving;
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  const originalHash = useRef(location.hash);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || busy.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const guardNavigation = () => {
      if (location.hash === originalHash.current) return;
      if (
        busy.current ||
        (dirty &&
          !window.confirm("Perubahan belum disimpan. Tinggalkan formulir?"))
      ) {
        history.replaceState(null, "", originalHash.current);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("hashchange", guardNavigation);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("hashchange", guardNavigation);
    };
  }, [dirty]);
  function close() {
    if (
      !busy.current &&
      (!dirty ||
        window.confirm("Perubahan belum disimpan. Tinggalkan formulir?"))
    )
      onClose();
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const p = Number(price),
      n = Number(stock);
    if (
      !name.trim() ||
      name.trim().length > 120 ||
      !price.trim() ||
      !stock.trim() ||
      !Number.isInteger(p) ||
      p < 0 ||
      p > 2147483647 ||
      !Number.isInteger(n) ||
      n < product.reserved ||
      n > 2147483647
    ) {
      setError(
        "Periksa nama, harga, dan stok. Stok fisik tidak boleh kurang dari jumlah yang direservasi.",
      );
      return;
    }
    let normalizedImageUrl: string | undefined;
    const clearingPhoto = !photoFile && (removePhoto || (Boolean(initialImageUrl) && !imageUrl.trim()));
    if (!photoFile && !clearingPhoto && imageUrl.trim() !== initialImageUrl && imageUrl.trim()) {
      let validUrl = false;
      try {
        const parsed = new URL(imageUrl.trim());
        validUrl = parsed.protocol === "https:" && !parsed.username && !parsed.password && parsed.href.length <= 2048;
        normalizedImageUrl = parsed.href;
      } catch {
        validUrl = false;
      }
      if (!validUrl) {
        setError("URL foto katalog harus diawali https:// yang valid.");
        return;
      }
    }
    setSaving(true);
    setError("");
    try {
      if (photoFile) {
        normalizedImageUrl = await uploadProductImage(photoFile, token);
      } else if (clearingPhoto) {
        normalizedImageUrl = "";
      }
      const input = {
        id: product.id,
        name: name.trim(),
        price: p,
        onHand: n,
        ...(product.category === "FOOD"
          ? { expiryDate: attribute }
          : { size: attribute.trim() }),
        ...(normalizedImageUrl !== undefined ? { imageUrl: normalizedImageUrl } : {}),
      };
      const data = await graphql<{ updateProduct: Product }>(
        `mutation Update($input: UpdateProductInput!) { updateProduct(input: $input) { ${fields} } }`,
        { input },
        token,
      );
      onSaved(data.updateProduct);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Perubahan belum tersimpan. Coba lagi.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="edit-dialog"
      aria-labelledby="edit-title"
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      <form onSubmit={save}>
        <div className="dialog-header">
          <div>
            <span className="eyebrow">PRODUK SAYA</span>
            <h2 id="edit-title">Edit produk</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={close}
            disabled={saving}
            aria-label="Tutup formulir"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">
          <div className="edit-product-preview">
            <ProductImage product={product} />
            <div>
              <strong>{product.name}</strong>
              <p>
                {product.shop.name} · {categoryLabel(product.category)}
              </p>
            </div>
          </div>
          {error && <Notice danger>{error}</Notice>}
          <fieldset disabled={saving}>
            <label>
              Nama produk
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
                autoFocus
              />
            </label>
            <div className="form-columns">
              <label>
                Harga (Rp)
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="2147483647"
                  step="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                />
              </label>
              <label>
                Stok fisik
                <input
                  type="number"
                  inputMode="numeric"
                  min={product.reserved}
                  max="2147483647"
                  step="1"
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  required
                />
              </label>
            </div>
            <p className="field-help">
              Direservasi: {product.reserved}. Stok tersedia dihitung dari stok
              fisik dikurangi reservasi.
            </p>
            {product.category === "FOOD" ? (
              <label>
                Tanggal kedaluwarsa
                <input
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  value={attribute}
                  onChange={(e) => setAttribute(e.target.value)}
                  required
                />
              </label>
            ) : (
              <label>
                Ukuran
                <input
                  value={attribute}
                  onChange={(e) => setAttribute(e.target.value)}
                  maxLength={20}
                  required
                />
              </label>
            )}
            <ProductPhotoField
              file={photoFile}
              previewUrl={photoPreviewUrl}
              existingPhotoUrl={existingPhotoUrl}
              removeExisting={removePhoto}
              imageUrl={imageUrl}
              disabled={saving}
              inputLabel="Ganti foto katalog (opsional)"
              onSelectFile={(selected) => {
                setError("");
                setPhotoFile(selected);
                setRemovePhoto(false);
              }}
              onRemovePhoto={() => {
                setError("");
                if (photoFile) {
                  setPhotoFile(null);
                } else if (existingPhotoUrl) {
                  setRemovePhoto(true);
                  setImageUrl("");
                } else {
                  setImageUrl("");
                }
              }}
              onCancelRemove={() => {
                setRemovePhoto(false);
                setImageUrl(initialImageUrl);
              }}
              onImageUrlChange={(value) => {
                setImageUrl(value);
                if (value.trim()) setRemovePhoto(false);
              }}
              onValidationError={(message) => {
                setError(message);
                setPhotoFile(null);
              }}
            />
          </fieldset>
        </div>
        <div className="dialog-footer">
          <button
            className="button outline"
            type="button"
            disabled={saving}
            onClick={close}
          >
            Batal
          </button>
          <button className="button" disabled={saving || !dirty} type="submit">
            {saving ? "Menyimpan…" : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Seller({ token }: { token: string }) {
  const { products, loading, error, reload, setProducts } = useProducts(token);
  const [tab, setTab] = useState("products"),
    [search, setSearch] = useState(""),
    [stockFilter, setStockFilter] = useState("all"),
    [editing, setEditing] = useState<Product | null>(null),
    [success, setSuccess] = useState("");
  const filtered = products.filter(
    (p) =>
      p.name.toLocaleLowerCase("id").includes(search.toLocaleLowerCase("id")) &&
      (stockFilter === "all" ||
        (stockFilter === "empty" ? p.available === 0 : p.available > 0)),
  );
  return (
    <div className="seller-layout">
      <aside className="seller-sidebar">
        <span className="eyebrow">RUANG SELLER</span>
        <h2>Toko saya</h2>
        <nav aria-label="Navigasi seller">
          <button
            className={tab === "summary" ? "active" : ""}
            onClick={() => setTab("summary")}
          >
            <Icon name="grid" />
            Ringkasan
          </button>
          <button
            className={tab === "products" ? "active" : ""}
            onClick={() => setTab("products")}
          >
            <Icon name="box" />
            Produk Saya
          </button>
          <a href="#/">
            <Icon name="bag" />
            Lihat Katalog
          </a>
        </nav>
        <p>Kelola informasi produk dan ketersediaan stok tokomu.</p>
      </aside>
      <section className="seller-main">
        <div className="section-heading">
          <div>
            <span className="eyebrow">KELOLA TOKOMU</span>
            <h1>{tab === "summary" ? "Ringkasan toko" : "Produk saya"}</h1>
            <p className="subtle-text">
              {[...new Set(products.map((p) => p.shop.name))].join(" · ") ||
                "Produk dari toko yang terhubung dengan akunmu."}
            </p>
          </div>
          <button
            className="button outline small"
            onClick={reload}
            disabled={loading}
          >
            Muat Ulang
          </button>
        </div>
        {success && <Notice>{success}</Notice>}
        {loading ? (
          <Skeleton />
        ) : error ? (
          <ErrorState error={error} retry={reload} />
        ) : (
          <>
            {tab === "products" && (
              <SellerCatalogActions
                products={products}
                token={token}
                onProductCreated={(product) => {
                  setProducts((current) => [...current, product]);
                  setSuccess(`${product.name} berhasil ditambahkan.`);
                }}
              />
            )}
            <div className="summary-grid">
              <div>
                <span>Total produk</span>
                <strong>{products.length}</strong>
                <small>Produk milik tokomu</small>
              </div>
              <div>
                <span>Produk tersedia</span>
                <strong>
                  {products.filter((p) => p.available > 0).length}
                </strong>
                <small>Stok siap ditampilkan</small>
              </div>
              <div>
                <span>Stok habis</span>
                <strong>{products.filter((p) => !p.available).length}</strong>
                <small>Perlu diperiksa kembali</small>
              </div>
            </div>
            {tab === "summary" ? (
              <div className="summary-callout">
                <h2>Pastikan produkmu selalu terkini.</h2>
                <p>
                  Perbarui harga dan stok agar informasi katalog tetap sesuai.
                </p>
                <button className="button" onClick={() => setTab("products")}>
                  Kelola Produk <Icon name="arrow" size={16} />
                </button>
              </div>
            ) : (
              <>
                <div className="seller-filters">
                  <label className="search-field">
                    <Icon name="search" />
                    <input
                      aria-label="Cari produk saya"
                      placeholder="Cari nama produk…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Filter stok"
                    value={stockFilter}
                    onChange={(e) => setStockFilter(e.target.value)}
                  >
                    <option value="all">Semua stok</option>
                    <option value="available">Tersedia</option>
                    <option value="empty">Stok habis</option>
                  </select>
                </div>
                {!filtered.length ? (
                  <EmptyState title="Belum ada produk yang ditampilkan">
                    {products.length
                      ? "Coba ubah pencarian atau filter stok."
                      : "Belum ada produk toko yang terhubung dengan akun seller ini."}
                  </EmptyState>
                ) : (
                  <div className="seller-table-wrap">
                    <table className="seller-table">
                      <thead>
                        <tr>
                          <th>Produk</th>
                          <th>Harga</th>
                          <th>Stok tersedia</th>
                          <th>
                            <span className="sr-only">Tindakan</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((p) => (
                          <tr key={p.id}>
                            <td data-label="Produk">
                              <div className="seller-product">
                                <ProductImage product={p} decorative />
                                <div>
                                  <a
                                    href={`#/produk/${encodeURIComponent(p.id)}`}
                                  >
                                    {p.name}
                                  </a>
                                  <small>{categoryLabel(p.category)}</small>
                                </div>
                              </div>
                            </td>
                            <td data-label="Harga">{rupiah(p.price)}</td>
                            <td data-label="Stok tersedia">
                              <span
                                className={`stock ${!p.available ? "sold-out" : ""}`}
                              >
                                {p.available
                                  ? `${p.available} tersedia`
                                  : "Stok habis"}
                              </span>
                            </td>
                            <td data-label="Tindakan">
                              <div className="seller-row-actions">
                              <button
                                className="button outline small"
                                onClick={() => {
                                  setSuccess("");
                                  setEditing(p);
                                }}
                              >
                                Edit<span className="sr-only"> {p.name}</span>
                              </button>
                              <SellerDeleteProductButton
                                product={p}
                                token={token}
                                onDeleted={() => {
                                  setProducts((current) => current.filter((product) => product.id !== p.id));
                                  setSuccess(`${p.name} berhasil dihapus.`);
                                }}
                              />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </>
        )}
        {editing && (
          <EditProduct
            key={editing.id}
            product={editing}
            token={token}
            onClose={() => setEditing(null)}
            onSaved={(p) => {
              setProducts((old) => old.map((x) => (x.id === p.id ? p : x)));
              setEditing(null);
              setSuccess(`${p.name} berhasil diperbarui.`);
            }}
          />
        )}
      </section>
    </div>
  );
}

function decodeProductId(route: string) {
  try {
    return decodeURIComponent(route.slice(8));
  } catch {
    return route.slice(8);
  }
}
function App() {
  const auth = useAuth(),
    route = useRoute();
  const account = useAccountProfile(auth.session);
  const [search, setSearch] = useState(""),
    [draftSearch, setDraftSearch] = useState("");
  const categoryRoute = route === "/kategori/makanan" ? "FOOD" : route === "/kategori/pakaian" ? "CLOTHING" : undefined;
  const lastRoute = useRef(route);
  useEffect(() => {
    if (categoryRoute && !isCatalogRoute(lastRoute.current)) { setSearch(""); setDraftSearch(""); }
    lastRoute.current = route;
  }, [route, categoryRoute]);
  const seller = auth.session?.role === "seller";
  useEffect(() => {
    document.title = `${route === "/keranjang" ? "Keranjang" : route === "/profil" ? "Profil Saya" : route.startsWith("/seller") ? "Produk Saya" : route === "/masuk" ? "Masuk" : route === "/daftar" ? "Daftar" : route.startsWith("/produk/") ? "Detail Produk" : route.startsWith("/pesanan") ? "Pesanan" : "Katalog Produk"} · ZENTA`;
  }, [route]);
  function submitSearch(e: FormEvent) {
    e.preventDefault();
    setSearch(draftSearch);
    location.hash = "/";
  }
  const authPage = route === "/masuk" || route === "/daftar";
  // Wait for the cookie check so a reload does not flash the login gate for a signed-in user.
  if (auth.restoring) return <p role="status" className="restoring">Memuat sesi…</p>;
  return (
    <CartProvider key={`${auth.session?.sub || "guest"}:${auth.session?.role || "guest"}`} owner={auth.session?.role === "buyer" ? auth.session.sub : undefined}>
    <div className={authPage ? "auth-page" : undefined}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Lewati ke konten
      </a>
      <div className="top-strip">
        <div className="container">
          Ruang bertemu produk lokal dan kebutuhan sehari-hari.
          <span>UMKM Indonesia</span>
        </div>
      </div>
      <header className="site-header">
        <div className="container header-content">
          <a className="brand" href="#/" aria-label="ZENTA beranda">
            <img className="brand-wordmark" src="/brand/zenta-logo-500.webp" alt="ZENTA" width="190" height="64" />
          </a>
          {authPage && <span className="auth-page-label">{route === "/daftar" ? "Daftar" : "Masuk"}</span>}
          <form role="search" className="header-search" onSubmit={submitSearch}>
            <Icon name="search" size={20} />
            <input
              aria-label="Cari produk atau nama toko"
              placeholder="Cari produk atau nama toko"
              value={draftSearch}
              onChange={(e) => setDraftSearch(e.target.value)}
            />
            {draftSearch && (
              <button
                type="button"
                aria-label="Hapus pencarian"
                onClick={() => {
                  setDraftSearch("");
                  setSearch("");
                }}
              >
                <Icon name="close" size={17} />
              </button>
            )}
            <button type="submit" className="search-submit" aria-label="Cari">
              <Icon name="search" size={19} />
            </button>
          </form>
          <div className="account-area">
            {auth.session ? (
              <AccountMenu session={auth.session} account={account} logout={auth.logout} />
            ) : (
              <nav className="auth-links" aria-label="Akun">
                <a href="#/daftar" aria-current={route === "/daftar" ? "page" : undefined}>Daftar</a>
                <span aria-hidden="true">|</span>
                <a href="#/masuk" aria-current={route === "/masuk" ? "page" : undefined}>Masuk</a>
              </nav>
            )}
          </div>
        </div>
      </header>
      <div className="nav-border">
        <nav className="container main-nav" aria-label="Navigasi utama">
          <a href="#/" className={route === "/" || categoryRoute ? "active" : ""}>
            <Icon name="grid" size={16} />
            Katalog Produk
          </a>
          {seller && (
            <a
              href="#/seller"
              className={route.startsWith("/seller") ? "active" : ""}
            >
              <Icon name="bag" size={17} />
              Toko Saya
            </a>
          )}
          {(auth.session?.role === 'buyer' || seller) && <a href="#/pesanan" className={route.startsWith('/pesanan') ? 'active' : ''}>{seller ? 'Pesanan Masuk' : 'Pesanan Saya'}</a>}
          {auth.session?.role === "buyer" && <CartLink />}
          {auth.session && auth.session.role !== 'admin' && <a href="#/pengajuan-seller" className={route === '/pengajuan-seller' ? 'active' : ''}>Pengajuan Seller</a>}
          {auth.session?.role === 'admin' && <a href="#/admin" className={route === '/admin' ? 'active' : ''}>Administrasi</a>}
          <span>Kenali karya. Dukung usaha lokal.</span>
        </nav>
      </div>
      <main className="container main-content" id="main-content" tabIndex={-1}>
        {auth.error && !authPage && (
          <div className="auth-error">
            <Notice danger>{auth.error}</Notice>
            <button
              className="icon-button"
              aria-label="Tutup pemberitahuan"
              onClick={auth.clearError}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {route === "/" || categoryRoute ? (
          <Catalog
            key="catalog"
            initialCategory={categoryRoute ?? "ALL"}
            search={search}
            clearSearch={() => {
              setSearch("");
              setDraftSearch("");
            }}
          />
        ) : route === "/profil" ? (
          auth.session ? <AccountProfile key={auth.session.sub} session={auth.session} account={account} /> : <EmptyState title="Masuk untuk melihat profil" action={<a className="button" href="#/masuk">Masuk dengan Google</a>}>Profil hanya dapat dilihat oleh pemilik akun.</EmptyState>
        ) : route === "/masuk" || route === "/daftar" ? (
          <Login auth={auth} register={route === "/daftar"} />
        ) : route === '/pengajuan-seller' || route === '/admin' ? (
          !auth.session ? <EmptyState title="Masuk untuk melanjutkan" action={<a className="button" href="#/masuk">Masuk dengan Google</a>}>Gunakan akun yang memiliki akses untuk halaman ini.</EmptyState>
          : route === '/admin' ? auth.session.role === 'admin' ? <AdminApplications key={auth.session.sub} session={auth.session} /> : <EmptyState title="Akses admin diperlukan">Akun ini tidak memiliki akses administrasi.</EmptyState>
          : auth.session.role === 'admin' ? <EmptyState title="Halaman pengajuan untuk buyer dan seller">Gunakan menu Administrasi untuk meninjau pengajuan.</EmptyState>
          : <SellerApplication key={auth.session.sub} session={auth.session} login={auth.login} />
        ) : route === "/seller" ? (
          !auth.session ? (
            <EmptyState
              title="Masuk untuk mengelola toko"
              action={
                <a className="button" href="#/masuk">
                  Masuk dengan Google
                </a>
              }
            >
              Gunakan akun seller yang terhubung dengan tokomu.
            </EmptyState>
          ) : !seller ? (
            <EmptyState
              title="Akses seller diperlukan"
              action={
                <a className="button outline" href="#/">
                  Kembali ke Katalog
                </a>
              }
            >
              Akun ini tidak memiliki akses untuk mengelola produk toko.
            </EmptyState>
          ) : (
            <Seller key={auth.session.sub} token={auth.session.token} />
          )
        ) : route === "/keranjang" ? (
          !auth.session ? <EmptyState title="Masuk untuk membuka keranjang" action={<a className="button" href="#/masuk">Masuk dengan Google</a>}>Gunakan akun pembeli untuk melihat keranjang milikmu.</EmptyState>
          : auth.session.role !== "buyer" ? <EmptyState title="Keranjang untuk akun pembeli">Gunakan akun buyer untuk berbelanja.</EmptyState>
          : <Cart key={auth.session.sub} session={auth.session} />
        ) : route === "/pesanan" || /^\/pesanan\/[^/]+$/.test(route) ? (
          !auth.session ? <EmptyState title="Masuk untuk melihat pesanan" action={<a className="button" href="#/masuk">Masuk dengan Google</a>}>Pesanan hanya dapat dilihat oleh pembeli dan toko yang bersangkutan.</EmptyState>
          : auth.session.role !== 'buyer' && !seller ? <EmptyState title="Halaman pesanan untuk pembeli dan seller">Akun ini tidak memiliki pesanan.</EmptyState>
          : route === "/pesanan" ? <OrderList key={auth.session.sub} session={auth.session} />
          : <OrderDetail key={`${route}:${auth.session.sub}`} id={route.slice("/pesanan/".length)} session={auth.session} />
        ) : /^\/produk\/[^/]+$/.test(route) ? (
          <Detail id={decodeProductId(route)} editLink={seller} session={auth.session} />
        ) : (
          <EmptyState
            title="Halaman tidak ditemukan"
            action={
              <a className="button" href="#/">
                Kembali ke Katalog
              </a>
            }
          >
            Periksa alamat halaman yang kamu buka.
          </EmptyState>
        )}
      </main>
      <footer className="site-footer">
        <div className="container">
          <div className="footer-top">
            <div>
              <a href="#/" className="footer-brand">
                ZENTA
              </a>
              <p>Temukan produk lokal untuk keseharianmu.</p>
            </div>
            <div className="footer-links">
              <a href="#/">Jelajahi Katalog</a>
              <a href="/api-docs/">Dokumentasi API</a>
              {auth.session ? (
                <a href="#/profil">Profil Saya</a>
              ) : (
                <a href="#/masuk">Masuk ke Akun</a>
              )}
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} ZENTA.</span>
            <span>Dibangun untuk mendukung UMKM Indonesia.</span>
          </div>
        </div>
      </footer>
    </div>
    </CartProvider>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
