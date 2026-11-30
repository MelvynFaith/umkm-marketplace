import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { exportJWK, generateKeyPair } from "jose";
import { createCatalogApp } from "../../services/catalog/src/index.js";
import { createMemoryStore } from "../../services/catalog/src/store.js";
import { createOrderApp, type OrderEnv } from "../../services/order/src/index.js";
import type { Database } from "../../services/order/src/database.js";
import { issueToken } from "../../packages/security/src/index.js";
import type { CatalogEnv } from "../../services/catalog/src/types.js";
import { fakeCatalog } from "../../tests/helpers/fake-catalog.js";

// FR-UI-04: the browser talks to the real Order app (PGlite and a contract-following Catalog fake);
// product pages use the real Catalog app with memory data.
const pg = new PGlite();
const database: Database = {
  query: async (sql, values) => pg.query<any>(sql, values), close: async () => {},
  transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })),
};
let env: CatalogEnv & OrderEnv & { JWT_PRIVATE_JWK: string; JWT_ISSUER: string; JWT_AUDIENCE: string; JWT_PUBLIC_JWK: string };
let orders: ReturnType<typeof createOrderApp>;
let payment: { status: string; paymentUrl?: string };
test.beforeAll(async () => {
  await pg.exec(await readFile(new URL("../../services/order/migrations/001_orders.sql", import.meta.url), "utf8"));
  const keys = await generateKeyPair("RS256", { extractable: true });
  env = {
    APP_ENV: "test", CATALOG_STORAGE: "memory", JWT_ISSUER: "http://auth.test", JWT_AUDIENCE: "umkm-api",
    JWT_PRIVATE_JWK: JSON.stringify({ ...(await exportJWK(keys.privateKey)), kid: "orders-ui-test" }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...(await exportJWK(keys.publicKey)), kid: "orders-ui-test" }),
  };
});
test.beforeEach(async ({ page }) => {
  await pg.exec("TRUNCATE order_inbox, order_outbox, order_items, order_idempotency_keys, order_orders");
  orders = createOrderApp({ database, catalog: fakeCatalog().catalog });
  payment = { status: "READY", paymentUrl: "https://checkout-staging.xendit.co/web/test-invoice" };
  const catalog = createCatalogApp({ store: createMemoryStore() });
  await page.route("**/api/catalog/graphql", async route => {
    const response = await catalog.request("/graphql", { method: "POST", headers: route.request().headers(), body: route.request().postData() }, env);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.route(url => url.origin === "http://127.0.0.1:3001" && url.pathname.startsWith("/orders"), async route => {
    const request = route.request();
    const response = await orders.request(new URL(request.url()).pathname + new URL(request.url()).search, {
      method: request.method(), headers: request.headers(), body: request.method() === "POST" ? request.postData() ?? undefined : undefined,
    }, env);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.route(url => url.origin === "http://127.0.0.1:3001" && url.pathname === "/payments", route => route.fulfill({ json: payment }));
  // Records the checkout URL instead of leaving the test page; the login popup still opens normally.
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    (window as any).opened = [];
    window.open = (url?: string | URL, ...rest: any[]) => {
      if (/^https:\/\/(checkout(-staging)?\.xendit\.co)\//.test(String(url))) { (window as any).opened.push(String(url)); return null; }
      return open(url, ...rest);
    };
  });
});

async function login(page: Page, role: "buyer" | "seller", subject?: string) {
  if (await page.getByLabel("Menu akun", { exact: true }).isVisible()) {
    await page.getByLabel("Menu akun", { exact: true }).click();
    await page.getByRole("button", { name: "Keluar", exact: true }).click();
  }
  const sub = subject || (role === "seller" ? "demo:seller-d" : "demo:buyer");
  const token = await issueToken({ sub, role, scope: role === "seller" ? "read:catalog write:catalog" : "read:catalog" }, env);
  // Simulated OAuth result only; real OIDC is covered by tests/auth.test.ts.
  await page.context().route("http://127.0.0.1:3001/auth/login?ui=1", route => route.fulfill({
    contentType: "text/html",
    body: `<script>window.opener.postMessage(${JSON.stringify({ type: "umkm:login", access_token: token })},${JSON.stringify(new URL(page.url()).origin)});</script>`,
  }));
  await page.route("http://127.0.0.1:3001/auth/me", route => route.fulfill({ json: { id: sub, displayName: "Pengguna Demo", email: "demo@example.test", role, status: "ACTIVE" } }));
  await page.goto("/#/masuk");
  await page.getByRole("button", { name: "Lanjutkan dengan Google" }).click();
  await expect(page.getByLabel("Menu akun", { exact: true })).toBeVisible();
}

test("guest purchase link has its own row below stock on desktop and mobile", async ({ page }) => {
  await page.goto("/#/produk/p-1");
  const stock = page.locator(".detail-info .availability");
  const buy = page.getByRole("link", { name: "Masuk untuk membeli" });
  await expect(buy).toHaveAttribute("href", "#/masuk");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const stockBox = await stock.boundingBox();
    const buyBox = await buy.boundingBox();
    expect(buyBox!.y).toBeGreaterThanOrEqual(stockBox!.y + stockBox!.height + 12);
    expect(Math.abs(buyBox!.x - stockBox!.x)).toBeLessThan(1);
  }
});

test("cart persists per buyer, separates shops, and sends only quantities to Order", async ({ page }) => {
  await login(page, "buyer");
  for (const id of ["p-1", "p-2"]) {
    await page.goto(`/#/produk/${id}`);
    await page.getByRole("button", { name: "Tambah ke keranjang" }).click();
    await expect(page.getByRole("status").filter({ hasText: "ditambahkan" })).toBeVisible();
  }
  await page.goto("/#/keranjang");
  await expect(page.locator(".cart-shop")).toHaveCount(2);
  await page.getByLabel("Jumlah Kopi Rumpun Arabika 200 g").fill("2");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Masuk untuk membuka keranjang" })).toBeVisible();
  await login(page, "buyer", "demo:another-buyer");
  await page.goto("/#/keranjang");
  await expect(page.getByText("Keranjang masih kosong.")).toBeVisible();
  await login(page, "buyer");
  await page.goto("/#/keranjang");
  await expect(page.getByLabel("Jumlah Kopi Rumpun Arabika 200 g")).toHaveValue("2");
  const posted = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === "/orders");
  await page.getByRole("button", { name: "Checkout Kedai Rumpun" }).click();
  const request = await posted;
  expect(request.postDataJSON()).toEqual({ items: [{ productId: "p-1", quantity: 2 }] });
  expect(request.headers()["idempotency-key"]).toMatch(/^[a-f\d-]{36}$/i);
  await expect(page.getByRole("heading", { name: "Detail Pesanan" })).toBeVisible();
  await expect(page.locator(".order-items tfoot")).toContainText("70.000");
  await page.getByRole("link", { name: "Keranjang (1)" }).click();
  await expect(page.locator(".cart-shop")).toHaveCount(1);
  await expect(page.locator(".cart-shop")).toContainText("Rumah Laras");
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  expect(saved).not.toContain("access_token");
  expect(saved).not.toContain("Bearer");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: ".local/cart-mobile.png", fullPage: true });
});

test("cart keeps its idempotency key and contents after a lost checkout response", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Tambah ke keranjang" }).click();
  await page.goto("/#/keranjang");
  const keys: string[] = [];
  let first = true;
  // The server creates an order but the first response is lost. Retry must replay that order.
  await page.route(url => url.pathname === "/orders", async route => {
    keys.push(route.request().headers()["idempotency-key"]);
    const response = await orders.request("/orders", { method: "POST", headers: route.request().headers(), body: route.request().postData() }, env);
    if (first) { first = false; await route.abort("failed"); }
    else await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
  });
  await page.getByRole("button", { name: "Checkout Kedai Rumpun" }).click();
  await expect(page.getByRole("alert")).toContainText("Koneksi terputus");
  await expect(page.getByLabel("Jumlah Kopi Rumpun Arabika 200 g")).toHaveValue("1");
  await page.reload();
  await login(page, "buyer");
  await page.goto("/#/keranjang");
  await page.getByRole("button", { name: "Checkout Kedai Rumpun" }).click();
  await expect(page.getByRole("heading", { name: "Detail Pesanan" })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  const result = await pg.query<{ count: number }>("SELECT count(*)::int AS count FROM order_orders");
  expect(result.rows[0].count).toBe(1);
  await page.goto("/#/keranjang");
  await expect(page.getByText("Keranjang masih kosong.")).toBeVisible();
});

test("cart checks out multiple products from one shop in a single order", async ({ page }) => {
  const catalog = createCatalogApp({ store: createMemoryStore({ extraProducts: [{
    id: "p-2", shopId: "shop-d", category: "FOOD", name: "Teh Melati", price: 10000,
    onHand: 10, reserved: 0, expiryDate: "2027-12-31", size: null,
  }] }) });
  await page.route("**/api/catalog/graphql", async route => {
    const response = await catalog.request("/graphql", { method: "POST", headers: route.request().headers(), body: route.request().postData() }, env);
    await route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
  });
  await login(page, "buyer");
  for (const id of ["p-1", "p-2"]) {
    await page.goto(`/#/produk/${id}`);
    await page.getByRole("button", { name: "Tambah ke keranjang" }).click();
    await expect(page.getByRole("status").filter({ hasText: "ditambahkan" })).toBeVisible();
  }
  await page.goto("/#/keranjang");
  await expect(page.locator(".cart-shop")).toHaveCount(1);
  await page.getByLabel("Jumlah Teh Melati").fill("2");
  await page.getByRole("button", { name: "Checkout Kedai Rumpun" }).click();
  await expect(page.locator(".order-items tbody tr")).toHaveCount(2);
  await expect(page.locator(".order-items tfoot")).toContainText("55.000");
  const result = await pg.query<{ count: number }>("SELECT count(*)::int AS count FROM order_orders");
  expect(result.rows[0].count).toBe(1);
});

test("unconfigured payment remains recoverable without pretending payment succeeded", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await page.route(url => url.pathname === "/payments", route => route.fulfill({ status: 503, json: { error: { code: "SERVICE_NOT_CONFIGURED" } } }));
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Layanan pembayaran belum tersedia" })).toBeVisible();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Menunggu pembayaran");
  await expect(page.getByRole("link", { name: "Buka halaman pembayaran" })).toHaveCount(0);
  await page.route(url => url.pathname === "/payments", route => route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND" } } }));
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link pembayaran sedang disiapkan" })).toBeVisible();
});

test("invalid successful Payment responses remain recoverable without opening checkout", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  let body = "Hello World!";
  await page.route(url => url.pathname === "/payments", route => route.fulfill({ status: 200, contentType: "application/json", body }));
  for (const invalid of ["Hello World!", "null", "{}", JSON.stringify({ status: "READY", paymentUrl: 42 }), JSON.stringify({ status: "UNKNOWN" })]) {
    body = invalid;
    await page.getByRole("button", { name: "Bayar sekarang" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Layanan pembayaran belum tersedia" })).toBeVisible();
    await expect(page.locator(".order-meta .order-status")).toHaveText("Menunggu pembayaran");
    await expect(page.getByRole("link", { name: "Buka halaman pembayaran" })).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  body = JSON.stringify({ status: "PENDING" });
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link pembayaran sedang disiapkan" })).toBeVisible();
});

test("cart rejects unavailable stock, handles deleted products and corrupt storage", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("zenta:cart:v1:demo:buyer", JSON.stringify({ version: 1, items: [
    { productId: "p-1", quantity: 11 }, { productId: "deleted", quantity: 1 },
    { productId: "p-1", quantity: 1 }, { productId: "p-2", quantity: -5 },
  ] })));
  await login(page, "buyer");
  await page.goto("/#/keranjang");
  await expect(page.getByRole("button", { name: "Checkout Kedai Rumpun" })).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Produk tidak tersedia" })).toBeVisible();
  await page.getByRole("button", { name: "Hapus produk tidak tersedia" }).click();
  await page.getByLabel("Jumlah Kopi Rumpun Arabika 200 g").fill("2");
  await expect(page.getByRole("button", { name: "Checkout Kedai Rumpun" })).toBeEnabled();
  await page.getByRole("button", { name: "Hapus Kopi Rumpun Arabika 200 g" }).click();
  await expect(page.getByText("Keranjang masih kosong.")).toBeVisible();
});

test("payment fallback accepts Xendit Test Mode and rejects other hosts", async ({ page }) => {
  payment = { status: "READY", paymentUrl: "https://checkout-staging.xendit.co/web/test-invoice" };
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("link", { name: "Buka halaman pembayaran" })).toHaveAttribute("href", payment.paymentUrl!);
  payment = { status: "READY", paymentUrl: "https://checkout.xendit.co/web/live-invoice" };
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("link", { name: "Buka halaman pembayaran" })).toHaveAttribute("href", payment.paymentUrl);
  for (const rejected of ["https://example.test/checkout", "https://checkout.xendit.co.example.test/web/x", "http://checkout.xendit.co/web/x"]) {
    payment = { status: "READY", paymentUrl: rejected };
    await page.getByRole("button", { name: "Bayar sekarang" }).click();
    await expect(page.getByRole("alert")).toContainText("Tautan pembayaran belum valid");
  }
  expect(await page.evaluate(() => (window as any).opened.length)).toBe(2);
});

test("buyer refreshes a paid order, confirms delivery, and loses payment actions", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.getByRole("heading", { name: "Detail Pesanan" })).toBeVisible();
  const id = new URL(page.url()).hash.split("/").at(-1)!;
  // Simulates a confirmed provider event; this is not a real Xendit transaction.
  await pg.query("UPDATE order_orders SET status = 'PAID', paid_at = now() WHERE id = $1", [id]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".order-meta .order-status")).toHaveText("Dibayar");
  await expect(page.getByRole("button", { name: "Bayar sekarang" })).toHaveCount(0);
  await pg.query("UPDATE order_orders SET status = 'SHIPPED', shipped_at = now() WHERE id = $1", [id]);
  await page.getByRole("button", { name: "Muat ulang status" }).click();
  await page.getByRole("button", { name: "Pesanan sudah diterima" }).click();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Selesai");
});

test("a delayed background read cannot restore payment actions after cancellation", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.getByRole("heading", { name: "Detail Pesanan" })).toBeVisible();
  const path = `/orders/${new URL(page.url()).hash.split("/").at(-1)}`;
  let release!: () => void, started!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const reading = new Promise<void>(resolve => { started = resolve; });
  await page.route(url => url.pathname === path, async route => {
    const response = await orders.request(path, { headers: route.request().headers() }, env);
    const stale = await response.text(); started();
    await blocked;
    await route.fulfill({ status: response.status, contentType: "application/json", body: stale });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await reading;
  await page.getByRole("button", { name: "Batalkan pesanan" }).click();
  await page.getByRole("button", { name: "Ya, batalkan pesanan" }).click();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Dibatalkan");
  release();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator(".order-meta .order-status")).toHaveText("Dibatalkan");
  await expect(page.getByRole("button", { name: "Bayar sekarang" })).toHaveCount(0);
});

test("TC-14-01: all payment links disappear at the deadline even if Order refresh fails", async ({ page }) => {
  await login(page, "buyer");
  await page.clock.install();
  await page.goto("/#/produk/p-1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  const fallback = page.getByRole("link", { name: "Buka halaman pembayaran" });
  await expect(fallback).toBeVisible();
  await page.route(url => url.origin === "http://127.0.0.1:3001" && url.pathname.startsWith("/orders/"),
    route => route.fulfill({ status: 503 }));
  await page.clock.fastForward(16 * 60 * 1000);
  await expect(page.getByText("Batas pembayaran berakhir", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bayar sekarang" })).toHaveCount(0);
  await expect(fallback).toHaveCount(0);
  await expect(page.getByText("Link pembayaran siap", { exact: false })).toHaveCount(0);
});

test("seller actions align on the product detail page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "seller");
  await page.goto("/#/produk/p-1");
  const catalog = page.getByRole("link", { name: "Kembali ke katalog" });
  const manage = page.getByRole("link", { name: "Kelola produk toko saya" });
  await expect(manage).toHaveAttribute("href", "#/seller");
  const left = (await catalog.boundingBox())!;
  const right = (await manage.boundingBox())!;
  expect(right.x).toBeGreaterThan(left.x + left.width);
  expect(Math.abs(left.y + left.height / 2 - right.y - right.height / 2)).toBeLessThan(1);
});

test("a buyer buys from the product page, opens the payment page and can cancel the order", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  await page.getByLabel("Jumlah").fill("2");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.getByRole("heading", { name: "Detail Pesanan" })).toBeVisible();
  await expect(page.getByText("Menunggu pembayaran")).toBeVisible();
  await expect(page.locator(".order-items tfoot")).toContainText("70.000");
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).opened)).toEqual([payment.paymentUrl]);
  await page.getByRole("button", { name: "Batalkan pesanan" }).click();
  await page.getByRole("button", { name: "Ya, batalkan pesanan" }).click();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Dibatalkan");
  await expect(page.getByRole("button", { name: "Bayar sekarang" })).toHaveCount(0);
  await page.getByRole("link", { name: "Pesanan Saya" }).click();
  await expect(page.locator(".order-card")).toHaveCount(1);
  await expect(page.locator(".order-card")).toContainText("Dibatalkan");
});

test("checkout shows Catalog's stock answer, and a payment link that is not ready yet is explained", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  // The fake Catalog holds 3 units, fewer than the 10 the public catalog shows.
  await page.getByLabel("Jumlah").fill("5");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.getByRole("alert")).toContainText("Stok tidak cukup");
  await page.getByLabel("Jumlah").fill("1");
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.getByText("Menunggu pembayaran")).toBeVisible();
  payment = { status: "PENDING" };
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link pembayaran sedang disiapkan" })).toBeVisible();
});

test("the shop's seller sees the paid order and marks it shipped; other pages need a login", async ({ page }) => {
  const buyerToken = await issueToken({ sub: "demo:buyer", role: "buyer", scope: "read:catalog" }, env);
  const created = await orders.request("/orders", {
    method: "POST", body: JSON.stringify({ items: [{ productId: "p-1", quantity: 1 }] }),
    headers: { Authorization: `Bearer ${buyerToken}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
  }, env);
  const { id } = await created.json() as { id: string };
  await pg.query("UPDATE order_orders SET status = 'PAID', paid_at = now() WHERE id = $1", [id]);
  await page.goto(`/#/pesanan/${id}`);
  await expect(page.getByRole("heading", { name: "Masuk untuk melihat pesanan" })).toBeVisible();
  await login(page, "seller");
  // The sign-in page has no main navigation; open the catalog first, then use the seller's menu.
  await page.goto("/#/");
  await page.getByRole("link", { name: "Pesanan Masuk" }).click();
  await expect(page.locator(".order-card")).toContainText("Dibayar");
  await page.locator(".order-card").click();
  await expect(page.getByRole("button", { name: "Batalkan pesanan" })).toHaveCount(0);
  await page.getByRole("button", { name: "Tandai sudah dikirim" }).click();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Dikirim");
});

// FR-UI-04, NFR-PERF-04: the payment link appears by itself shortly after checkout. The page asks Payment
// a bounded number of times, so a long wait does not keep loading the service and its database.
test("the payment link appears without a click once Payment has prepared it, then polling stops", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  let requests = 0;
  await page.unroute(url => url.origin === "http://127.0.0.1:3001" && url.pathname === "/payments");
  await page.route(url => url.origin === "http://127.0.0.1:3001" && url.pathname === "/payments", route => {
    requests += 1;
    return route.fulfill({ json: requests < 2 ? { status: "PENDING" } : { status: "READY", paymentUrl: "https://checkout-staging.xendit.co/web/auto-invoice" } });
  });
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  const link = page.getByRole("link", { name: "Buka halaman pembayaran" });
  await expect(link).toHaveAttribute("href", "https://checkout-staging.xendit.co/web/auto-invoice", { timeout: 10000 });
  await expect(page.getByRole("status").filter({ hasText: "Link pembayaran siap" })).toBeVisible();
  expect(requests).toBe(2);
  await page.waitForTimeout(6000);
  expect(requests).toBe(2);
  await page.getByRole("button", { name: "Bayar sekarang" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).opened)).toEqual(["https://checkout-staging.xendit.co/web/auto-invoice"]);
  expect(requests).toBe(3);
});

test("the page stops asking for the payment link after a bounded number of attempts", async ({ page }) => {
  await login(page, "buyer");
  await page.goto("/#/produk/p-1");
  let requests = 0;
  await page.unroute(url => url.origin === "http://127.0.0.1:3001" && url.pathname === "/payments");
  await page.route(url => url.origin === "http://127.0.0.1:3001" && url.pathname === "/payments", route => {
    requests += 1;
    return route.fulfill({ json: { status: "PENDING" } });
  });
  await page.clock.install();
  await page.getByRole("button", { name: "Beli sekarang" }).click();
  await expect(page.locator(".order-meta .order-status")).toHaveText("Menunggu pembayaran");
  for (let step = 0; step < 12; step++) { await page.clock.runFor(10000); await page.waitForTimeout(50); }
  expect(requests).toBe(7);
  await expect(page.getByRole("link", { name: "Buka halaman pembayaran" })).toHaveCount(0);
});
