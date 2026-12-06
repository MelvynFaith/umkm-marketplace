import { test, expect, type Page } from "@playwright/test";
import { exportJWK, generateKeyPair } from "jose";
import { createCatalogApp } from "../../services/catalog/src/index.js";
import { createAuthApp } from "../../services/auth/src/index.js";
import { createMemoryStore } from "../../services/catalog/src/store.js";
import { issueToken } from "../../packages/security/src/index.js";
import type { CatalogEnv } from "../../services/catalog/src/types.js";

let env: CatalogEnv & { JWT_PRIVATE_JWK: string };
let memoryStore: ReturnType<typeof createMemoryStore>;
test.beforeAll(async () => {
  const keys = await generateKeyPair("RS256", { extractable: true });
  env = {
    APP_ENV: "test",
    CATALOG_STORAGE: "memory",
    JWT_ISSUER: "http://auth.test",
    JWT_AUDIENCE: "umkm-api",
    JWT_PRIVATE_JWK: JSON.stringify({
      ...(await exportJWK(keys.privateKey)),
      kid: "ui-test",
    }),
    JWT_PUBLIC_JWK: JSON.stringify({
      ...(await exportJWK(keys.publicKey)),
      kid: "ui-test",
    }),
  };
});
test.beforeEach(async ({ page }) => {
  // Run the actual Catalog resolver and ownership checks with isolated memory data.
  memoryStore = createMemoryStore();
  const app = createCatalogApp({ store: memoryStore });
  await page.route("**/api/catalog/graphql", async (route) => {
    const response = await app.request(
      "/graphql",
      {
        method: "POST",
        headers: route.request().headers(),
        body: route.request().postData(),
      },
      env,
    );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
  await page.route("**/api/catalog/images**", async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace(/^\/api\/catalog/, "");
    const rawBody = route.request().postDataBuffer();
    const response = await app.request(
      pathname,
      {
        method: route.request().method(),
        headers: route.request().headers(),
        body: rawBody ? new Uint8Array(rawBody) : undefined,
      },
      env,
    );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
});
async function login(page: Page, role: "buyer" | "seller", register = false, subject?: string) {
  const userId = subject ?? (role === "seller" ? "demo:seller-d" : "demo:buyer");
  const token = await issueToken(
    {
      sub: userId,
      role,
      scope: role === "seller" ? "read:catalog write:catalog" : "read:catalog",
    },
    env,
  );
  // Simulated OAuth result only; real OIDC state/PKCE/nonce/signature is covered by auth.test.ts.
  await page
    .context()
    .route("http://127.0.0.1:3001/auth/login?ui=1", (route) =>
      route.fulfill({
        contentType: "text/html",
        // The application closes the popup after checking event.source. Closing it
        // here can race delivery and make the sender unavailable in Edge.
        body: `<script>window.opener.postMessage(${JSON.stringify({ type: "umkm:login", access_token: token })},${JSON.stringify(new URL(page.url()).origin)});</script>`,
      }),
    );
  await page.route('http://127.0.0.1:3001/auth/me', route => route.fulfill({ json: { id: userId, displayName: 'Bambang Demo', email: 'demo@example.test', role, status: 'ACTIVE' } }));
  await page.goto(register ? "/#/daftar" : "/#/masuk");
  await page.getByRole("button", { name: register ? "Daftar dengan Google" : "Lanjutkan dengan Google" }).click();
  await expect(page.getByLabel("Menu akun", { exact: true })).toBeVisible();
}
test("public catalog filters, searches and opens real product details without login", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Pakaian", exact: true }).click();
  await expect(page.locator(".product-card")).toHaveCount(1);
  await expect(page.locator(".product-card")).toContainText("Kaos Laras Katun");
  await page.getByRole("button", { name: "Semua Produk" }).click();
  await page
    .getByRole("textbox", { name: "Cari produk atau nama toko" })
    .fill("kopi");
  await page.getByRole("button", { name: "Cari", exact: true }).click();
  await expect(page.locator(".product-card")).toHaveCount(1);
  await page.locator(".product-card").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kopi Rumpun Arabika 200 g");
  await expect(page.getByText("31 Desember 2027")).toBeVisible();
});
test("empty search can reset filters and sorting uses actual prices", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page
    .getByRole("combobox", { name: "Urutkan" })
    .selectOption("price-desc");
  await expect(page.locator(".product-card").first()).toContainText(
    "Kaos Laras Katun",
  );
  await page
    .getByRole("textbox", { name: "Cari produk atau nama toko" })
    .fill("produk-tidak-ada");
  await page.getByRole("button", { name: "Cari", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Produk belum ditemukan" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Hapus Filter" }).click();
  await expect(page.locator(".product-card")).toHaveCount(2);
});
test("failed requests show retry and recover without fabricated products", async ({
  page,
}) => {
  await page.route("**/api/catalog/graphql", (route) =>
    route.fulfill({ status: 503, body: "{}" }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Belum dapat memuat data" }),
  ).toBeVisible();
  await expect(page.locator(".product-card")).toHaveCount(0);
  await page.unroute("**/api/catalog/graphql");
  // New isolated real resolver after transient failure.
  const app = createCatalogApp({ store: createMemoryStore() });
  await page.route("**/api/catalog/graphql", async (route) => {
    const res = await app.request(
      "/graphql",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: route.request().postData(),
      },
      env,
    );
    await route.fulfill({
      contentType: "application/json",
      body: await res.text(),
    });
  });
  await page.getByRole("button", { name: "Coba Lagi" }).click();
  await expect(page.locator(".product-card")).toHaveCount(2);
});
test("seller sees only owned products and saves through the protected mutation", async ({
  page,
}) => {
  await login(page, "seller");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page
    .getByRole("link", { name: "Toko Saya", exact: true })
    .first()
    .click();
  await expect(page.locator(".seller-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".seller-table")).toContainText("Kopi Rumpun Arabika 200 g");
  await expect(page.locator(".seller-table")).not.toContainText("Kaos Laras Katun");
  await page.getByRole("button", { name: "Edit Kopi Rumpun Arabika 200 g" }).click();
  await page.screenshot({
    path: ".local/frontend-seller-edit.png",
    fullPage: true,
  });
  await page
    .getByRole("textbox", { name: "Nama produk", exact: true })
    .fill("Kopi Pilihan D");
  await page
    .getByRole("spinbutton", { name: "Harga (Rp)", exact: true })
    .fill("42000");
  await page.getByRole("button", { name: "Simpan Perubahan" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("status")).toContainText("berhasil diperbarui");
  await page.reload();
  // Session intentionally stays in memory; reload requires login again.
  await expect(
    page.getByRole("heading", { name: "Masuk untuk mengelola toko" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
    })),
  ).toEqual({ local: 0, session: 0 });
});
test("seller keeps the existing shop available after deleting its last product", async ({ page }) => {
  await login(page, "seller");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("link", { name: "Toko Saya", exact: true }).first().click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Hapus Kopi Rumpun Arabika 200 g", exact: true }).click();
  await expect(page.locator(".seller-table")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Kedai Rumpun" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tambah produk", exact: true })).toBeVisible();
});
test("FR-UI-03: seller recovers the ID of an existing shop without products", async ({ page }) => {
  await memoryStore.createShop("shop-empty", "Toko Kosong", "test:seller-empty-shop");
  await login(page, "seller", false, "test:seller-empty-shop");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("link", { name: "Toko Saya", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Toko Kosong" })).toBeVisible();
  await expect(page.getByText("ID toko: shop-empty")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tambah produk", exact: true })).toBeVisible();
  await expect(page.getByLabel("Nama toko", { exact: true })).toHaveCount(0);
});
test("FR-UI-03: seller can create a shop, add a product, and delete it through Catalog", async ({ page }) => {
  await login(page, "seller", false, "test:seller-without-shop");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("link", { name: "Toko Saya", exact: true }).first().click();

  await page.getByLabel("Nama toko", { exact: true }).fill("Toko Siklus UI");
  await page.getByRole("button", { name: "Buat toko", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Toko Siklus UI" })).toBeVisible();
  await page.getByRole("button", { name: "Ubah nama toko", exact: true }).click();
  await page.getByLabel("Nama toko", { exact: true }).fill("Toko Siklus UI Diperbarui");
  await page.getByRole("button", { name: "Simpan nama toko", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Toko Siklus UI Diperbarui" })).toBeVisible();

  await page.getByRole("button", { name: "Tambah produk", exact: true }).click();
  await page.getByLabel("Nama produk baru").fill("Produk Siklus UI");
  await page.getByLabel("Harga (Rp)", { exact: true }).fill("18000");
  await page.getByLabel("Stok fisik", { exact: true }).fill("4");
  await page.getByLabel("Tanggal kedaluwarsa").fill("2027-12-31");
  const imageUrl = "https://images.example.test/catalog-qa.png";
  await page.route(imageUrl, route => route.fulfill({
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"),
  }));
  await page.getByLabel("URL foto katalog").fill(imageUrl.replace("https", "HTTPS"));
  await page.getByRole("button", { name: "Simpan produk", exact: true }).click();
  await expect(page.locator(".seller-table")).toContainText("Produk Siklus UI");
  await expect(page.getByRole("status")).toContainText("berhasil ditambahkan");

  await page.goto("/#/");
  const card = page.locator(".product-card").filter({ hasText: "Produk Siklus UI" });
  await expect(card.locator("img")).toHaveAttribute("src", imageUrl);
  await expect.poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await card.click();
  await expect(page.locator(`img[src="${imageUrl}"]`).first()).toBeVisible();
  await page.goto("/#/seller");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Hapus Produk Siklus UI", exact: true }).click();
  await expect(page.locator(".seller-table")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Produk Siklus UI berhasil dihapus" })).toBeVisible();
});
test("buyer cannot access seller screens and logout removes access", async ({
  page,
}) => {
  await login(page, "buyer");
  await page.goto("/#/seller");
  await expect(
    page.getByRole("heading", { name: "Akses seller diperlukan" }),
  ).toBeVisible();
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(
    page.getByRole("heading", { name: "Masuk untuk mengelola toko" }),
  ).toBeVisible();
});
test("mobile catalog and product detail fit within the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".product-card")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator(".product-card").first().click();
  await expect(page.getByRole("heading", { name: "Kopi Rumpun Arabika 200 g" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: ".local/frontend-mobile.png", fullPage: true });
});

test('blocked popup reports a useful error without logging in', async ({ page }) => {
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto('/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('dialog', { name: 'Login belum berhasil' })).toContainText('Izinkan pop-up');
  await expect(page.getByRole('button', { name: 'Keluar' })).toHaveCount(0);
});

test('seller form rejects negative prices and confirms discarding changes', async ({ page }) => {
  await login(page, 'seller');
  await page.getByLabel('Menu akun', { exact: true }).click();
  await page.getByRole('link', { name: 'Toko Saya', exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit Kopi Rumpun Arabika 200 g' }).click();
  const input = page.getByRole('spinbutton', { name: 'Harga (Rp)', exact: true });
  await input.fill('-1');
  await page.getByRole('button', { name: 'Simpan Perubahan' }).click();
  expect(await input.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(false);
  await expect(page.getByRole('dialog')).toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Batal', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Batal', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('API docs publish actual local-service OpenAPI and SDL contracts', async ({ page }) => {
  const response = await page.request.get('/api-docs/generated/openapi.json');
  expect(response.status()).toBe(200);
  const contract = await response.json();
  expect(contract.openapi).toBe('3.0.3');
  expect(Object.keys(contract.paths).filter(path => !path.startsWith('/orders') && !path.startsWith('/payments') && !path.startsWith('/webhooks/')).sort()).toEqual(['/auth/reactivation-requests', '/admin/reactivation-requests', '/admin/reactivation-requests/{requestId}/approve', '/admin/reactivation-requests/{requestId}/reject', '/', '/.well-known/jwks.json', '/auth/callback', '/auth/login', '/auth/me', '/auth/token', '/health', '/seller-applications', '/seller-applications/me', '/admin/seller-applications', '/admin/seller-applications/{applicationId}/approve', '/admin/seller-applications/{applicationId}/reject', '/admin/users', '/admin/users/{userId}/suspend', '/admin/users/{userId}/reactivate', '/auth/refresh', '/auth/logout'].sort());
  expect(contract.paths['/orders'].post).toBeDefined();
  expect(contract.paths['/payments'].get).toBeDefined();
  expect(contract.paths['/webhooks/xendit'].post.security).toEqual([{ Payment_xenditCallbackToken: [] }]);
  expect(contract.servers).toHaveLength(1);
  expect(contract.servers[0].url).toBe('http://127.0.0.1:3001');
  const sdl = await page.request.get('/api-docs/generated/schema.graphql');
  expect(await sdl.text()).toContain('myProducts(first: Int = 20');
  await page.goto('/api-docs/');
  await expect(page.getByRole('heading', { name: 'Jelajahi API ZENTA' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buka Swagger UI', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buka Apollo Sandbox', exact: true })).toBeVisible();
});

test('Swagger Try it out executes the Auth health endpoint', async ({ page }) => {
  const auth = createAuthApp();
  await page.route('http://127.0.0.1:3001/health', async route => {
    const response = await auth.request('/health', { headers: route.request().headers() }, {
      ...env, SESSION_SECRET: 'ui-test-session-secret-no-real-credentials', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback', FRONTEND_ORIGIN: 'http://127.0.0.1:5173',
    });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.goto('/api-docs/swagger/');
  const operation = page.locator('#operations-Health-authHealth');
  await operation.locator('.opblock-summary').click();
  await operation.getByRole('button', { name: 'Try it out', exact: true }).click();
  await operation.getByRole('button', { name: 'Execute', exact: true }).click();
  await expect(operation.locator('.live-responses-table')).toContainText('200');
  await expect(operation.locator('.live-responses-table')).toContainText('auth');
});

test('Apollo page embeds Sandbox and includes a safe public query without injected credentials', async ({ page }) => {
  await page.goto('/api-docs/apollo/');
  await expect(page.getByRole('heading', { name: 'Apollo Sandbox — Catalog' })).toBeVisible();
  await expect(page.locator('iframe[title="Apollo Sandbox Catalog"]')).toHaveCount(1);
  const hosted = page.getByRole('link', { name: 'Buka Sandbox di tab baru' });
  const url = new URL((await hosted.getAttribute('href'))!);
  expect(url.hostname).toBe('studio.apollographql.com');
  expect(url.searchParams.get('headers')).toBeNull();
  expect(url.searchParams.get('document')).toContain('query KatalogPublik');
  expect(url.searchParams.get('endpoint')).toBe('http://127.0.0.1:3002/graphql');
});

test("separate registration and login routes stay clear on desktop and mobile", async ({ page }) => {
  await page.goto('/');
  const account = page.getByRole('navigation', { name: 'Akun', exact: true });
  await account.getByRole('link', { name: 'Daftar', exact: true }).click();
  await expect(page).toHaveURL(/#\/daftar$/);
  await expect(page).toHaveTitle(/Daftar.*ZENTA/);
  await expect(page.getByRole('heading', { name: 'Daftar akun', exact: true })).toBeVisible();
  await expect(page.getByText('Akun baru otomatis terdaftar sebagai pembeli.', { exact: false })).toBeVisible();
  await page.screenshot({ path: '.local/registration-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(account.getByRole('link', { name: 'Daftar', exact: true })).toBeVisible();
  await expect(account.getByRole('link', { name: 'Masuk', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/registration-mobile.png', fullPage: true });
  await page.locator('.auth-switch').getByRole('link', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/#\/masuk$/);
  await expect(page.getByRole('button', { name: 'Lanjutkan dengan Google' })).toBeVisible();
  await login(page, 'buyer', true);
  await page.getByRole('link', { name: 'Lanjutkan', exact: true }).click();
  await expect(account).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Pengajuan Seller', exact: true })).toBeVisible();
});

test('banner rotates over hover and after pointer selection, supports keyboard pause and filters the real catalog', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.mouse.move(1, 1);
  const banner = page.getByRole('region', { name: 'Banner pilihan UMKM' });
  const dots = banner.getByRole('button', { name: /^Tampilkan banner/ });
  await expect(dots.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.clock.fastForward(5100);
  await expect(dots.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await banner.hover();
  await page.clock.fastForward(5100);
  await expect(dots.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await dots.nth(0).click();
  await expect(dots.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.clock.fastForward(5100);
  await expect(dots.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  await page.clock.fastForward(10000);
  await expect(dots.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await banner.getByRole('button', { name: 'Jeda banner' }).focus();
  await banner.getByRole('button', { name: 'Jeda banner' }).click();
  await page.mouse.move(1, 1);
  await page.clock.fastForward(10000);
  await expect(dots.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await dots.nth(1).click();
  await banner.getByRole('link', { name: 'Lihat makanan' }).click();
  await expect(page.getByRole('button', { name: 'Makanan', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('.product-card')).toContainText('Kopi Rumpun Arabika 200 g');
  await dots.nth(2).click();
  await banner.getByRole('link', { name: 'Lihat pakaian' }).click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('.product-card')).toContainText('Kaos Laras Katun');
});

test.describe('touch banner', () => {
  test.use({ hasTouch: true });
  test('reduced-motion banner changes without a sliding animation and touch selection keeps autoplay', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto('/');
  const banner = page.getByRole('region', { name: 'Banner pilihan UMKM' });
  await expect(banner.getByRole('button', { name: 'Jeda banner' })).toBeAttached();
  await expect(banner.locator('.hero-track')).toHaveCSS('transition-duration', '0s');
  await expect(banner.locator('.hero-controls button')).toHaveCount(3);
  await expect(banner.getByRole('button', { name: 'Banner sebelumnya' })).toHaveCount(0);
  await page.clock.fastForward(5100);
  await expect(banner.getByRole('button', { name: /^Tampilkan banner 2:/ })).toHaveAttribute('aria-pressed', 'true');
  await banner.getByRole('button', { name: /^Tampilkan banner 3:/ }).tap();
  await expect(banner.getByRole('button', { name: /^Tampilkan banner 3:/ })).toHaveAttribute('aria-pressed', 'true');
  await page.clock.fastForward(5100);
  await expect(banner.getByRole('button', { name: /^Tampilkan banner 1:/ })).toHaveAttribute('aria-pressed', 'true');
  const overlay = await banner.locator('.hero-controls').boundingBox();
  const frame = await banner.boundingBox();
  expect(overlay!.y + overlay!.height).toBeLessThanOrEqual(frame!.y + frame!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/carousel-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: '.local/carousel-desktop.png', fullPage: true });
});

});

test('product detail shows real shop products, accessible image zoom and responsive information panels', async ({ page }) => {
  await page.goto('/#/produk/p-1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kopi Rumpun Arabika 200 g');
  await expect(page.getByRole('heading', { name: 'Spesifikasi produk', exact: true })).toBeVisible();
  await expect(page.getByText('Belum ada produk lain dari toko ini.')).toBeVisible();
  await expect(page.locator('.detail-more .product-card')).toHaveCount(1);
  await expect(page.locator('.detail-more .product-card')).toContainText('Kaos Laras Katun');
  await page.getByRole('button', { name: 'Perbesar gambar produk' }).click();
  const dialog = page.getByRole('dialog', { name: 'Gambar produk diperbesar' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Perbesar gambar produk' })).toBeFocused();
  await page.screenshot({ path: '.local/detail-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/detail-mobile.png', fullPage: true });
  await page.locator('.detail-more .product-card').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kaos Laras Katun');
  await expect(page.locator('.product-facts')).toContainText('Ukuran');
  await expect(page.locator('.product-facts')).not.toContainText('Tanggal kedaluwarsa');
});

test('detail category breadcrumb opens a filtered catalog and survives refresh for both categories', async ({ page }) => {
  for (const [id, label, path, product] of [
    ['p-1', 'Makanan', '/kategori/makanan', 'Kopi Rumpun Arabika 200 g'],
    ['p-2', 'Pakaian', '/kategori/pakaian', 'Kaos Laras Katun'],
  ]) {
    await page.goto(`/#/produk/${id}`);
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${path}$`));
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.product-card')).toHaveCount(1);
    await expect(page.locator('.product-card')).toContainText(product);
    await page.reload();
    await expect(page.locator('.product-card')).toHaveCount(1);
    await expect(page.locator('.product-card')).toContainText(product);
    await page.getByRole('button', { name: 'Semua Produk', exact: true }).click();
    await expect(page.locator('.product-card')).toHaveCount(2);
  }
});


test('account menu and profile show own identity, role and seller store, and close on Escape', async ({ page }) => {
  await page.goto('/#/profil');
  await expect(page.getByRole('heading', { name: 'Masuk untuk melihat profil' })).toBeVisible();
  for (const role of ['buyer', 'seller'] as const) {
    await login(page, role);
    const toggle = page.getByLabel('Menu akun', { exact: true });
    await toggle.click();
    await expect(page.getByRole('navigation', { name: 'Menu akun pengguna' }).getByRole('link', { name: role === 'seller' ? 'Toko Saya' : 'Pengajuan Seller' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(page.locator('.account-menu')).not.toHaveAttribute('open');
    await toggle.click();
    await page.getByRole('navigation', { name: 'Menu akun pengguna' }).getByRole('link', { name: 'Profil Saya' }).click();
    await expect(page).toHaveURL(/#\/profil$/);
    await expect(page.locator('.profile-fields')).toContainText('demo@example.test');
    await expect(page.locator('.profile-fields')).toContainText(role === 'seller' ? 'Seller' : 'Pembeli');
    if (role === 'seller') await expect(page.locator('.profile-store')).toContainText('Kedai Rumpun');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `.local/profile-${role}-mobile.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `.local/profile-${role}-desktop.png`, fullPage: true });
    await toggle.click(); await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Masuk untuk melihat profil' })).toBeVisible();
  }
});

test('profile failure can be retried without showing stale identity', async ({ page }) => {
  await login(page, 'buyer');
  // Deliver another valid login after replacing the profile response.
  await page.route('http://127.0.0.1:3001/auth/me', route => route.fulfill({ status: 503, json: { error: { message: 'Profil sementara tidak tersedia' } } }));
  await page.evaluate(() => { location.hash = '/masuk'; });
  await page.getByLabel('Menu akun', { exact: true }).click();
  await page.getByRole('button', { name: 'Keluar', exact: true }).click();
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await page.goto('/#/profil');
  await expect(page.getByRole('alert')).toContainText('Profil sementara tidak tersedia');
  await expect(page.locator('.profile-fields')).toHaveCount(0);
  await page.route('http://127.0.0.1:3001/auth/me', route => route.fulfill({ json: { id: 'demo:buyer', displayName: 'Pulih', email: 'recovered@example.test', role: 'buyer', status: 'ACTIVE' } }));
  await page.getByRole('button', { name: 'Muat ulang profil' }).click();
  await expect(page.locator('.profile-fields')).toContainText('recovered@example.test');
});

test('catalog pagination shows ten products and preserves filters and sorting', async ({ page }) => {
  const products = Array.from({ length: 25 }, (_, index) => ({
    id: `paging-${index + 1}`, name: `Produk ${String(index + 1).padStart(2, '0')}`,
    category: index < 15 ? 'FOOD' : 'CLOTHING', price: (index + 1) * 1000,
    currency: 'IDR', onHand: 10, reserved: 0, available: 10,
    shop: { id: 'paging-shop', name: 'Toko Uji' }, size: 'L', expiryDate: '2027-12-31',
  }));
  await page.route('**/api/catalog/graphql', route => route.fulfill({ json: {
    data: { products: { nodes: products, pageInfo: { hasNextPage: false, endCursor: null } } },
  } }));
  await page.goto('/');
  const cards = page.locator('.product-card');
  const navigation = page.getByRole('navigation', { name: 'Halaman katalog' });
  await expect(cards).toHaveCount(10);
  await expect(cards.first()).toContainText('Produk 01');
  await expect(navigation.getByLabel('Halaman sebelumnya', { exact: true })).toBeDisabled();
  await navigation.getByLabel('Halaman 2', { exact: true }).click();
  await expect(cards).toHaveCount(10);
  await expect(cards.first()).toContainText('Produk 11');
  await expect(navigation.getByLabel('Halaman 2', { exact: true })).toHaveAttribute('aria-current', 'page');
  await navigation.getByLabel('Halaman berikutnya', { exact: true }).click();
  await expect(cards).toHaveCount(5);
  await expect(cards.first()).toContainText('Produk 21');
  await expect(navigation.getByLabel('Halaman berikutnya', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Makanan', exact: true }).click();
  await expect(cards).toHaveCount(10);
  await expect(cards.first()).toContainText('Produk 01');
  await navigation.getByLabel('Halaman 2', { exact: true }).click();
  await expect(cards).toHaveCount(5);
  await expect(cards.first()).toContainText('Produk 11');
  await page.getByRole('combobox', { name: 'Urutkan' }).selectOption('price-desc');
  await expect(cards.first()).toContainText('Produk 15');
  await navigation.getByLabel('Halaman 2', { exact: true }).click();
  await expect(cards.first()).toContainText('Produk 05');
  await page.getByRole('textbox', { name: 'Cari produk atau nama toko' }).fill('Produk 01');
  await page.getByRole('button', { name: 'Cari', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Produk 01');
  await expect(navigation).toHaveCount(0);
  await page.getByRole('button', { name: 'Semua Produk' }).click();
  await page.getByRole('textbox', { name: 'Cari produk atau nama toko' }).fill('');
  await page.getByRole('button', { name: 'Cari', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cards).toHaveCount(10);
  await expect(navigation).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/catalog-pagination-mobile.png', fullPage: true });
});

test("a reload restores the session from the refresh cookie and logout removes it", async ({ page }) => {
  // The cookie is HttpOnly, so the page never sees it: the mock stands in for Auth reading it. Real cookie handling is in auth.test.ts.
  let cookie = false;
  let logouts = 0;
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5173", "access-control-allow-credentials": "true" };
  await page.route("http://127.0.0.1:3001/auth/refresh", async (route) => {
    if (!cookie) return route.fulfill({ status: 204, headers: cors });
    const access = await issueToken({ sub: "demo:seller-d", role: "seller", scope: "read:catalog write:catalog" }, env);
    await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 900 }) });
  });
  await page.route("http://127.0.0.1:3001/auth/logout", (route) => { logouts++; cookie = false; return route.fulfill({ status: 204, headers: cors }); });
  await login(page, "seller");
  cookie = true;
  await page.goto("/#/seller");
  await page.reload();
  await expect(page.getByLabel("Menu akun", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Masuk untuk mengelola toko" })).toHaveCount(0);
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("button", { name: "Keluar" }).click();
  await expect.poll(() => logouts).toBe(1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Masuk untuk mengelola toko" })).toBeVisible();
});

test("category buttons keep the choice in the URL, survive a reload and work with Back", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Pakaian", exact: true }).click();
  await expect(page).toHaveURL(/#\/kategori\/pakaian$/);
  await expect(page.locator(".product-card")).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Pakaian", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".product-card")).toHaveCount(1);
  await page.getByRole("button", { name: "Semua Produk" }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Pakaian", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".product-card")).toHaveCount(1);
});
test("a category change keeps the chosen sort order and the scroll position", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("combobox", { name: "Urutkan" }).selectOption("price-desc");
  await page.locator("#produk").scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await page.getByRole("button", { name: "Makanan", exact: true }).click();
  await expect(page).toHaveURL(/#\/kategori\/makanan$/);
  await expect(page.getByRole("combobox", { name: "Urutkan" })).toHaveValue("price-desc");
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 5);
});
test("demo photos are served as sized WebP and products without a photo say so honestly", async ({ page }) => {
  await page.goto("/");
  const kopi = page.locator(".product-card").filter({ hasText: "Kopi Rumpun Arabika" }).locator("img");
  await expect(kopi).toHaveAttribute("src", /\/products\/kopi-rumpun-arabika-960\.webp$/);
  await expect(kopi).toHaveAttribute("srcset", /kopi-rumpun-arabika-480\.webp 480w, .*kopi-rumpun-arabika-960\.webp 960w/);
  await expect.poll(() => kopi.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await login(page, "seller", false, "test:seller-without-photo");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("link", { name: "Toko Saya", exact: true }).first().click();
  await page.getByLabel("Nama toko", { exact: true }).fill("Toko Tanpa Foto");
  await page.getByRole("button", { name: "Buat toko", exact: true }).click();
  await page.getByRole("button", { name: "Tambah produk", exact: true }).click();
  await page.getByLabel("Nama produk baru").fill("Produk Tanpa Foto");
  await page.getByLabel("Harga (Rp)", { exact: true }).fill("5000");
  await page.getByLabel("Stok fisik", { exact: true }).fill("0");
  await page.getByLabel("Tanggal kedaluwarsa").fill("2027-12-31");
  await page.getByRole("button", { name: "Simpan produk", exact: true }).click();
  await expect(page.locator(".seller-table")).toContainText("Produk Tanpa Foto");
  await page.goto("/#/");
  const cards = page.locator(".product-card");
  await expect(cards.last()).toContainText("Produk Tanpa Foto");
  await expect(cards.last().locator(".image-empty-label")).toHaveText("Belum ada foto");
  await expect(cards.first()).not.toContainText("Stok habis");
  await cards.last().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Produk Tanpa Foto");
  await expect(page.getByRole("button", { name: "Perbesar gambar produk" })).toHaveCount(0);
  await expect(page.locator(".image-caption")).toHaveCount(0);
  await expect(page.locator(".detail-photo img")).toHaveAttribute("alt", "Belum ada foto Produk Tanpa Foto");
});
test("seller can upload a local photo file for a new product and view it in the catalog", async ({ page }) => {
  await login(page, "seller", false, "test:seller-upload-photo");
  await page.getByLabel("Menu akun", { exact: true }).click();
  await page.getByRole("link", { name: "Toko Saya", exact: true }).first().click();
  await page.getByLabel("Nama toko", { exact: true }).fill("Toko Unggah Foto");
  await page.getByRole("button", { name: "Buat toko", exact: true }).click();
  await page.getByRole("button", { name: "Tambah produk", exact: true }).click();
  await page.getByLabel("Nama produk baru").fill("Produk Foto Unggahan");
  await page.getByLabel("Harga (Rp)", { exact: true }).fill("21000");
  await page.getByLabel("Stok fisik", { exact: true }).fill("6");
  await page.getByLabel("Tanggal kedaluwarsa").fill("2027-12-31");
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  await page.getByLabel("Unggah foto katalog (opsional)").setInputFiles({
    name: "produk-unggah.png",
    mimeType: "image/png",
    buffer: pngBytes,
  });
  await expect(page.locator(".seller-photo-preview")).toContainText("produk-unggah.png");
  await expect(page.getByLabel("URL foto katalog (opsional)")).toBeDisabled();
  await page.getByRole("button", { name: "Simpan produk", exact: true }).click();
  await expect(page.locator(".seller-table")).toContainText("Produk Foto Unggahan");
  await page.goto("/#/");
  const card = page.locator(".product-card").filter({ hasText: "Produk Foto Unggahan" });
  await expect(card.locator("img")).toHaveAttribute("src", /\/api\/catalog\/images\/[0-9a-f-]{36}$/i);
  await expect.poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await card.click();
  await expect(page.locator(".detail-photo img")).toHaveAttribute("src", /\/api\/catalog\/images\/[0-9a-f-]{36}$/i);
  await expect.poll(() => page.locator(".detail-photo img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});
