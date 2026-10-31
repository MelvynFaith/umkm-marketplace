import { test, expect, type Page } from '@playwright/test';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { generateKeyPair, exportJWK } from 'jose';
import { createAuthApp } from '../../services/auth/src/index.js';
import type { AuthEnv } from '../../services/auth/src/types.js';
import type { Database } from '../../services/auth/src/accounts.js';
import { issueToken } from '../../packages/security/src/index.js';

const frontendOrigin = process.env.ONBOARDING_TEST_URL || 'http://127.0.0.1:5173';
let pg: PGlite, env: AuthEnv, db: Database;
test.beforeAll(async () => {
  pg = new PGlite(); await pg.exec(await readFile('services/auth/migrations/001_users_and_seller_applications.sql', 'utf8'));
  db = { query: (sql, values) => pg.query<any>(sql, values), close: async () => {},
    transaction: work => pg.transaction(tx => work({ query: (sql, values) => tx.query<any>(sql, values) })) };
  const keys = await generateKeyPair('RS256', { extractable: true });
  env = { APP_ENV: 'test', AUTH_STORAGE: 'postgres', JWT_ISSUER: 'http://auth.test', JWT_AUDIENCE: 'umkm-api',
    JWT_PRIVATE_JWK: JSON.stringify({ ...await exportJWK(keys.privateKey), kid: 'onboarding-ui' }),
    JWT_PUBLIC_JWK: JSON.stringify({ ...await exportJWK(keys.publicKey), kid: 'onboarding-ui' }),
    SESSION_SECRET: 'ui-tests-only-session-key-with-at-least-32-characters', OAUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback',
    ALLOWED_ORIGINS: frontendOrigin };
});
test.beforeEach(async () => {
  await pg.exec('TRUNCATE auth_seller_applications,auth_users CASCADE');
  for (const [id, role] of [['ui-buyer', 'buyer'], ['ui-admin', 'admin']]) await pg.query('INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,$1,$3)', [id, `${id}@example.test`, role]);
});
test.afterAll(() => pg.close());
async function connect(page: Page, id: string, storage: 'postgres' | 'registry' = 'postgres') {
  const app = createAuthApp({ database: db });
  await page.context().route(/^http:\/\/127\.0\.0\.1:3001\/(seller-applications|admin)/, async route => {
    const response = await app.request(route.request().url(), { method: route.request().method(), headers: route.request().headers(), body: route.request().postData() }, { ...env, AUTH_STORAGE: storage });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  // UI-only simulated OAuth delivery; real OIDC-to-Postgres callback is covered in auth.test.ts.
  await page.context().route('http://127.0.0.1:3001/auth/login?ui=1', async route => {
    const user = (await pg.query<any>('SELECT role FROM auth_users WHERE id=$1', [id])).rows[0];
    const token = await issueToken({ sub: id, role: user.role, scope: user.role === 'admin' ? 'read:catalog manage:accounts' : user.role === 'seller' ? 'read:catalog write:catalog' : 'read:catalog' }, env);
    await route.fulfill({ contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify({ type: 'umkm:login', access_token: token })},${JSON.stringify(frontendOrigin)});</script>` });
  });
  await page.goto(frontendOrigin + '/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

test('FR-AUTH-07/08 FR-UI-05: buyer submits, admin approves in SQL, and next login exposes saved shop proposal to seller', async ({ page, browser }) => {
  await connect(page, 'ui-buyer'); await page.goto('/#/pengajuan-seller');
  await page.getByLabel('Nama toko', { exact: true }).fill('Kopi Tetangga');
  await page.getByLabel('Deskripsi toko', { exact: true }).fill('Kopi lokal dari petani.');
  await page.getByRole('button', { name: 'Kirim pengajuan' }).click();
  await expect(page.getByRole('heading', { name: 'Menunggu persetujuan admin' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/onboarding-buyer-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  const admin = await browser.newPage();
  try {
    await connect(admin, 'ui-admin'); await admin.goto(frontendOrigin + '/#/admin');
    await expect(admin.getByRole('heading', { name: 'Kopi Tetangga' })).toBeVisible();
    await admin.screenshot({ path: '.local/onboarding-admin.png', fullPage: true });
    const approve = admin.getByRole('button', { name: 'Setujui', exact: true });
    await approve.click();
    const dialog = admin.getByRole('dialog', { name: 'Setujui pengajuan seller?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Batal', exact: true })).toBeFocused();
    await admin.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(approve).toBeFocused();
    expect((await pg.query<any>('SELECT status FROM auth_seller_applications')).rows[0].status).toBe('PENDING');
    await approve.click();
    await admin.screenshot({ path: '.local/admin-confirm-desktop.png' });
    await admin.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => dialog.evaluate(element => element.getBoundingClientRect().right <= innerWidth && element.getBoundingClientRect().left >= 0)).toBe(true);
    await admin.screenshot({ path: '.local/admin-confirm-mobile.png' });
    await dialog.getByRole('button', { name: 'Batal', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await approve.click();
    await dialog.getByRole('button', { name: 'Ya, setujui', exact: true }).click();
    await expect(admin.getByText('Tidak ada pengajuan menunggu.')).toBeVisible();
    await page.goto('/#/masuk'); await page.goto('/#/pengajuan-seller');
    await expect(page.getByRole('heading', { name: 'Pengajuan disetujui' })).toBeVisible();
    await page.getByRole('button', { name: 'Masuk ulang dengan Google' }).click();
    await expect(page.getByText('Akun seller', { exact: true })).toBeVisible();
    await expect(page.getByText('Kopi lokal dari petani.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kirim pengajuan' })).toHaveCount(0);
    await expect(page.getByText('Pembukaan toko baru belum tersedia.', { exact: false })).toBeVisible();
  } finally { await admin.close(); }
});

test('NFR-SEC-03 FR-UI-05: anonymous and buyer cannot open admin actions; disabled database shows recoverable error', async ({ page }) => {
  await page.goto('/#/admin'); await expect(page.getByRole('heading', { name: 'Masuk untuk melanjutkan' })).toBeVisible();
  await connect(page, 'ui-buyer', 'registry'); await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Akses admin diperlukan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Setujui', exact: true })).toHaveCount(0);
  await page.goto('/#/pengajuan-seller');
  await expect(page.getByRole('alert')).toContainText('Layanan pengajuan belum tersedia. Silakan coba lagi nanti.');
  await expect(page.getByRole('button', { name: 'Kirim pengajuan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Muat ulang pengajuan' })).toBeVisible();
});


test('admin custom dialogs preview rejection reasons and require confirmation before suspension', async ({ page }) => {
  await pg.query("INSERT INTO auth_seller_applications(user_id,shop_name,shop_description) VALUES('ui-buyer','Buku UMKM','Buku bacaan lokal.')");
  await connect(page, 'ui-admin'); await page.goto('/#/admin');
  await page.getByLabel('Alasan penolakan untuk Buku UMKM').fill('Lengkapi informasi usaha terlebih dahulu.');
  await page.getByRole('button', { name: 'Tolak pengajuan', exact: true }).click();
  const rejection = page.getByRole('dialog', { name: 'Tolak pengajuan seller?' });
  await expect(rejection.getByText('Lengkapi informasi usaha terlebih dahulu.')).toBeVisible();
  await rejection.getByRole('button', { name: 'Ya, tolak pengajuan' }).click();
  await expect(page.getByText('Tidak ada pengajuan menunggu.')).toBeVisible();
  expect((await pg.query<any>('SELECT status FROM auth_seller_applications')).rows[0].status).toBe('REJECTED');
  await page.getByLabel('ID pengguna', { exact: true }).fill('unknown-user');
  await page.getByRole('button', { name: 'Tangguhkan pengguna', exact: true }).click();
  await page.getByRole('dialog', { name: 'Tangguhkan pengguna?' }).getByRole('button', { name: 'Ya, tangguhkan', exact: true }).click();
  const suspendForm = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Kelola status pengguna', exact: true }) });
  await expect(suspendForm.getByRole('alert')).toContainText('Pastikan ID lengkap');
  await expect(suspendForm.getByRole('status')).toHaveCount(0);
  await page.getByLabel('ID pengguna', { exact: true }).fill('ui-buyer');
  await page.getByRole('button', { name: 'Tangguhkan pengguna', exact: true }).click();
  const suspension = page.getByRole('dialog', { name: 'Tangguhkan pengguna?' });
  await expect(suspension.getByText('ui-buyer', { exact: true })).toBeVisible();
  await suspension.getByRole('button', { name: 'Batal', exact: true }).click();
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('ACTIVE');
  await page.getByRole('button', { name: 'Tangguhkan pengguna', exact: true }).click();
  await suspension.getByRole('button', { name: 'Ya, tangguhkan', exact: true }).click();
  await expect(suspension).toHaveCount(0);
  await expect.poll(async () => (await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('SUSPENDED');
  await expect(suspendForm.getByRole('status')).toContainText('Pengguna berhasil ditangguhkan.');
  await expect(suspendForm.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('ID pengguna', { exact: true })).toHaveValue('');
  await page.screenshot({ path: '.local/admin-suspend-success.png', fullPage: true });
  await page.getByLabel('ID pengguna', { exact: true }).fill('ui-buyer');
  await page.getByRole('button', { name: 'Aktifkan kembali', exact: true }).click();
  const activation = page.getByRole('dialog', { name: 'Aktifkan kembali pengguna?' });
  await activation.getByRole('button', { name: 'Batal', exact: true }).click();
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('SUSPENDED');
  await page.getByRole('button', { name: 'Aktifkan kembali', exact: true }).click();
  await activation.getByRole('button', { name: 'Ya, aktifkan kembali', exact: true }).click();
  await expect(suspendForm.getByRole('status')).toContainText('Pengguna berhasil diaktifkan kembali.');
  expect((await pg.query<any>("SELECT role,status FROM auth_users WHERE id='ui-buyer'")).rows[0]).toMatchObject({ role: 'buyer', status: 'ACTIVE' });
  await page.screenshot({ path: '.local/admin-reactivate-success.png', fullPage: true });
});


test('suspended login shows an account message while other login failures stay generic', async ({ page }) => {
  let error = 'ACCOUNT_SUSPENDED';
  await page.context().route('http://127.0.0.1:3001/auth/login?ui=1', route => route.fulfill({
    contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify({ type: 'umkm:login', error })},${JSON.stringify(frontendOrigin)});</script>`,
  }));
  await page.goto('/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('alert')).toContainText('Akun Anda sedang ditangguhkan. Hubungi admin.');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toHaveCount(0);
  error = 'Unexpected provider details';
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('alert')).toContainText('Login Google belum berhasil. Silakan coba lagi.');
  await expect(page.getByRole('alert')).not.toContainText('Unexpected provider details');
});
