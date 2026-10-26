import { test, expect, type Page } from "@playwright/test";
import { exportJWK, generateKeyPair } from "jose";
import { createCatalogApp } from "../../services/catalog/src/index.js";
import { createMemoryStore } from "../../services/catalog/src/store.js";
import { issueToken } from "../../packages/security/src/index.js";
import type { CatalogEnv } from "../../services/catalog/src/types.js";

let env: CatalogEnv & { JWT_PRIVATE_JWK: string };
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
  const app = createCatalogApp({ store: createMemoryStore() });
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
});
async function login(page: Page, role: "buyer" | "seller") {
  const token = await issueToken(
    {
      sub: role === "seller" ? "demo:seller-d" : "demo:buyer",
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
        body: `<script>window.opener.postMessage(${JSON.stringify({ type: "umkm:login", access_token: token })},'http://127.0.0.1:5173');window.close();</script>`,
      }),
    );
  await page.goto("/#/masuk");
  await page.getByRole("button", { name: "Lanjutkan dengan Google" }).click();
  await expect(page.getByRole("button", { name: "Keluar" })).toBeVisible();
}
test("public catalog filters, searches and opens real product details without login", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Fashion", exact: true }).click();
  await expect(page.locator(".product-card")).toHaveCount(1);
  await expect(page.locator(".product-card")).toContainText("Kaos UMKM");
  await page.getByRole("button", { name: "Semua Produk" }).click();
  await page
    .getByRole("textbox", { name: "Cari produk atau nama toko" })
    .fill("kopi");
  await page.getByRole("button", { name: "Cari", exact: true }).click();
  await expect(page.locator(".product-card")).toHaveCount(1);
  await page.locator(".product-card").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kopi UMKM");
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
    "Kaos UMKM",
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
  await page
    .getByRole("link", { name: "Toko Saya", exact: true })
    .first()
    .click();
  await expect(page.locator(".seller-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".seller-table")).toContainText("Kopi UMKM");
  await expect(page.locator(".seller-table")).not.toContainText("Kaos UMKM");
  await page.getByRole("button", { name: "Edit Kopi UMKM" }).click();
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
test("buyer cannot access seller screens and logout removes access", async ({
  page,
}) => {
  await login(page, "buyer");
  await page.goto("/#/seller");
  await expect(
    page.getByRole("heading", { name: "Akses seller diperlukan" }),
  ).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "Kopi UMKM" })).toBeVisible();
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
  await expect(page.getByRole('alert')).toContainText('Izinkan pop-up');
  await expect(page.getByRole('button', { name: 'Keluar' })).toHaveCount(0);
});

test('seller form rejects negative prices and confirms discarding changes', async ({ page }) => {
  await login(page, 'seller');
  await page.getByRole('link', { name: 'Toko Saya', exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit Kopi UMKM' }).click();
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
