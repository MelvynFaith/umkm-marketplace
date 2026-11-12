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
  payment = { status: "READY", paymentUrl: "https://app.sandbox.midtrans.com/snap/v2/vtweb/test-token" };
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
  // Records the Snap URL instead of leaving the test page; the login popup still opens normally.
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    (window as any).opened = [];
    window.open = (url?: string | URL, ...rest: any[]) => {
      if (String(url).startsWith("https://app.sandbox.midtrans.com/")) { (window as any).opened.push(String(url)); return null; }
      return open(url, ...rest);
    };
  });
});

async function login(page: Page, role: "buyer" | "seller") {
  const sub = role === "seller" ? "demo:seller-d" : "demo:buyer";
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

test("a buyer buys from the product page, opens the Snap payment and can cancel the order", async ({ page }) => {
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
