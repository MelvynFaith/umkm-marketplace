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
  await pg.exec(await readFile('services/auth/migrations/002_reactivation_requests.sql', 'utf8'));
  await pg.exec(await readFile('services/auth/migrations/003_admin_audit_log.sql', 'utf8'));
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
  await page.context().route(/^http:\/\/127\.0\.0\.1:3001\/(auth\/me|seller-applications|admin)/, async route => {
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
  await expect(page.getByLabel('Menu akun', { exact: true })).toBeVisible();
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
    await expect(page.getByText('Akun seller Anda sudah aktif. Kelola toko dan produk Anda melalui halaman Toko Saya.', { exact: false })).toBeVisible();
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
  await page.getByText('Kelola melalui ID pengguna', { exact: true }).click();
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


test('admin directory searches, filters and paginates; confirms status changes on the selected account', async ({ page }) => {
  await pg.query("UPDATE auth_users SET display_name='Bambang Admin' WHERE id='ui-admin'");
  await pg.query("UPDATE auth_users SET display_name='Pembeli Utama' WHERE id='ui-buyer'");
  for (let index = 0; index < 21; index++) {
    const id = `directory-${String(index).padStart(2, '0')}`;
    await pg.query("INSERT INTO auth_users(id,google_sub,email,display_name,role) VALUES($1,$1,$2,$3,'seller')", [id, `${id}@example.test`, `Toko ${index}`]);
  }
  await connect(page, 'ui-admin'); await page.goto('/#/admin');
  const directory = page.getByRole('region', { name: 'Daftar pengguna', exact: true });
  await expect(directory.getByRole('article')).toHaveCount(20);
  await directory.getByRole('button', { name: 'Pengguna berikutnya', exact: true }).click();
  await expect(directory.getByText('Halaman 2', { exact: true })).toBeVisible();
  await expect(directory.getByRole('article')).toHaveCount(3);
  await expect(directory.getByRole('button', { name: 'Tangguhkan Bambang Admin' })).toBeDisabled();
  await directory.getByRole('button', { name: 'Pengguna sebelumnya', exact: true }).click();
  await expect(directory.getByRole('article')).toHaveCount(20);
  await directory.getByLabel('Cari nama atau email').fill('PEMBELI UTAMA');
  await directory.getByLabel('Peran pengguna').selectOption('buyer');
  await directory.getByLabel('Status pengguna').selectOption('ACTIVE');
  await directory.getByRole('button', { name: 'Terapkan pencarian' }).click();
  await expect(directory.getByRole('article')).toHaveCount(1);
  await expect(directory.getByText('Halaman 1', { exact: true })).toBeVisible();
  await directory.getByRole('button', { name: 'Tangguhkan Pembeli Utama', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tangguhkan pengguna?' });
  await expect(dialog.getByText('Pembeli Utama (ui-buyer@example.test)', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Batal', exact: true }).click();
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('ACTIVE');
  await directory.getByRole('button', { name: 'Tangguhkan Pembeli Utama', exact: true }).click();
  await dialog.getByRole('button', { name: 'Ya, tangguhkan', exact: true }).click();
  await expect(directory.getByText('Tidak ada pengguna sesuai pencarian.')).toBeVisible();
  await expect(directory.getByRole('status')).toContainText('Pengguna berhasil ditangguhkan.');
  await directory.getByLabel('Status pengguna').selectOption('SUSPENDED');
  await directory.getByRole('button', { name: 'Terapkan pencarian' }).click();
  await expect(directory.getByRole('button', { name: 'Aktifkan Pembeli Utama', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/admin-directory-mobile.png', fullPage: true });
  await directory.getByRole('button', { name: 'Aktifkan Pembeli Utama', exact: true }).click();
  await page.getByRole('dialog', { name: 'Aktifkan kembali pengguna?' }).getByRole('button', { name: 'Ya, aktifkan kembali', exact: true }).click();
  await expect(directory.getByText('Tidak ada pengguna sesuai pencarian.')).toBeVisible();
  expect((await pg.query<any>("SELECT role,status FROM auth_users WHERE id='ui-buyer'")).rows[0]).toMatchObject({ role: 'buyer', status: 'ACTIVE' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await directory.getByLabel('Cari nama atau email').fill('');
  await directory.getByLabel('Peran pengguna').selectOption('');
  await directory.getByLabel('Status pengguna').selectOption('');
  await directory.getByRole('button', { name: 'Terapkan pencarian' }).click();
  await expect(directory.getByRole('article')).toHaveCount(20);
  await page.screenshot({ path: '.local/admin-directory-desktop.png', fullPage: true });
});

test('admin directory error is recoverable and does not imply an empty successful result', async ({ page }) => {
  await connect(page, 'ui-admin');
  await page.route('http://127.0.0.1:3001/admin/users?**', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Daftar sementara tidak tersedia' } }) }));
  await page.goto('/#/admin');
  const directory = page.getByRole('region', { name: 'Daftar pengguna', exact: true });
  await expect(directory.getByRole('alert')).toContainText('Daftar pengguna belum dapat dimuat');
  await expect(directory.getByText('Tidak ada pengguna sesuai pencarian.')).toHaveCount(0);
  await page.unroute('http://127.0.0.1:3001/admin/users?**');
  await directory.getByRole('button', { name: 'Muat ulang pengguna', exact: true }).click();
  await expect(directory.getByRole('article')).toHaveCount(2);
  await expect(directory.getByRole('alert')).toHaveCount(0);
});

test('FR-PTR-03 FR-UI-05: admin issues, rotates, and revokes partner keys without persisting the raw key', async ({ page }) => {
  await connect(page, 'ui-admin');
  const rawKeys = ['partner-key-once-1', 'partner-key-once-2'];
  const keyIds = ['partner-key-id-1', 'partner-key-id-2'];
  const requests: Array<{ query: string; variables: Record<string, unknown>; authorization?: string }> = [];
  await page.route('**/api/catalog/graphql', async route => {
    const request = route.request();
    const body = request.postDataJSON() as { query: string; variables: Record<string, unknown> };
    requests.push({ ...body, authorization: request.headers().authorization });
    const index = requests.length;
    const result = body.query.includes('issuePartnerKey')
      ? { issuePartnerKey: { id: keyIds[0], key: rawKeys[0], shopId: 'shop-1', scope: 'write:stock', expiresAt: '2026-12-01T00:00:00.000Z' } }
      : body.query.includes('rotatePartnerKey')
        ? { rotatePartnerKey: { id: keyIds[1], key: rawKeys[1], shopId: 'shop-1', scope: 'write:stock', expiresAt: '2026-12-01T00:00:00.000Z' } }
        : { revokePartnerKey: true };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: result }) });
    expect(index).toBeLessThanOrEqual(3);
  });
  await page.goto(frontendOrigin + '/#/admin');

  const panel = page.getByRole('region', { name: 'API key partner' });
  await panel.getByLabel('ID toko').fill('shop-1');
  await panel.getByRole('button', { name: 'Terbitkan API key' }).click();
  await expect(panel.getByLabel('Key mentah (tampil sekali)')).toHaveValue(rawKeys[0]);
  await expect(panel.getByLabel('ID API key')).toHaveValue(keyIds[0]);
  const storedValues = await page.evaluate(() => [
    ...Object.values(localStorage),
    ...Object.values(sessionStorage),
  ]);
  expect(storedValues.join(' ')).not.toContain(rawKeys[0]);

  await panel.getByRole('button', { name: 'Saya sudah menyimpan key' }).click();
  await expect(panel.getByLabel('Key mentah (tampil sekali)')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Rotasi API key' }).click();
  await expect(panel.getByLabel('Key mentah (tampil sekali)')).toHaveValue(rawKeys[1]);
  await expect(panel.getByLabel('ID API key')).toHaveValue(keyIds[1]);
  await panel.getByRole('button', { name: 'Saya sudah menyimpan key' }).click();
  await panel.getByRole('button', { name: 'Cabut API key' }).click();
  await expect(panel.getByLabel('ID API key')).toHaveValue('');
  await expect(panel.getByRole('status')).toContainText('API key berhasil dicabut.');

  expect(requests).toHaveLength(3);
  expect(requests.map(request => request.query)).toEqual([
    expect.stringContaining('issuePartnerKey'),
    expect.stringContaining('rotatePartnerKey'),
    expect.stringContaining('revokePartnerKey'),
  ]);
  expect(requests.every(request => request.authorization?.startsWith('Bearer '))).toBe(true);
  expect(requests[0].variables.input).toMatchObject({ shopId: 'shop-1', scope: 'write:stock' });
  expect(requests[1].variables).toMatchObject({ id: keyIds[0] });
  expect(requests[2].variables).toMatchObject({ id: keyIds[1] });
});

test('suspended login shows an account message while other login failures stay generic', async ({ page }) => {
  let error = 'ACCOUNT_SUSPENDED';
  await page.context().route('http://127.0.0.1:3001/auth/login?ui=1', route => route.fulfill({
    contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify({ type: 'umkm:login', error, reactivation_token: 'test-ticket' })},${JSON.stringify(frontendOrigin)});</script>`,
  }));
  await page.goto('/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('dialog')).toContainText('Akun ditangguhkan');
  await expect(page.getByRole('dialog')).toContainText('Ajukan aktivasi kembali');
  await page.route('http://127.0.0.1:3001/auth/reactivation-requests', async route => {
    expect(route.request().postDataJSON()).toEqual({ ticket:'test-ticket', reason:'Mohon tinjau kembali akun saya.' });
    await route.fulfill({contentType:'application/json',body:JSON.stringify({id:'request',status:'PENDING'})});
  });
  await page.getByRole('button',{name:'Ajukan Aktivasi',exact:true}).click();
  await page.getByLabel('Alasan permohonan',{exact:true}).fill('Mohon tinjau kembali akun saya.');
  await page.screenshot({ path: '.local/reactivation-request-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/reactivation-request-mobile.png', fullPage: true });
  await page.getByRole('button',{name:'Kirim permohonan',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('Permohonan terkirim.');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.main-content > .auth-error')).toHaveCount(0);
  await expect(page.locator('dialog:modal')).toHaveCount(1);
  await expect(page.locator('.login-notification-symbol')).toHaveCSS('color', 'rgb(218, 30, 40)');
  await expect(page.locator('.login-notification-symbol')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.screenshot({ path: '.local/login-feedback-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/login-feedback-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toHaveCount(0);
  error = 'Unexpected provider details';
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await expect(page.getByRole('dialog')).toContainText('Login Google belum berhasil. Silakan coba lagi.');
  await expect(page.getByRole('dialog')).not.toContainText('Unexpected provider details');
  await expect(page.getByRole('link', { name: 'Buka Gmail', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

});


test('admin reviews in-app reactivation request and restores account only after confirmation', async ({page}) => {
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='ui-buyer'");
  await pg.query('INSERT INTO auth_reactivation_requests(user_id,ticket_id,reason) VALUES($1,$2,$3)', ['ui-buyer',crypto.randomUUID(),'Sudah memperbaiki data toko.']);
  await connect(page,'ui-admin'); await page.goto('/#/admin');
  const queue=page.getByRole('region',{name:'Permohonan aktivasi akun',exact:true});
  await expect(queue.getByText('Sudah memperbaiki data toko.')).toBeVisible();
  await queue.getByRole('button',{name:/Aktifkan akun/}).click();
  const dialog=page.getByRole('dialog',{name:'Aktifkan kembali akun?',exact:true});
  await expect(dialog).toBeVisible();
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('SUSPENDED');
  await dialog.getByRole('button',{name:'Ya, aktifkan',exact:true}).click();
  await expect(queue.getByRole('status')).toContainText('Akun diaktifkan.');
  await expect(queue.getByText('Tidak ada permohonan aktivasi menunggu.')).toBeVisible();
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('ACTIVE');
});


test('admin can cancel and reject an appeal while direct activation refreshes the pending queue', async ({ page }) => {
  await pg.query("UPDATE auth_users SET status='SUSPENDED' WHERE id='ui-buyer'");
  await pg.query('INSERT INTO auth_reactivation_requests(user_id,ticket_id,reason) VALUES($1,$2,$3)', ['ui-buyer', crypto.randomUUID(), 'Tolong tinjau ulang akun.']);
  await connect(page, 'ui-admin'); await page.goto('/#/admin');
  const queue = page.getByRole('region', { name: 'Permohonan aktivasi akun', exact: true });
  await expect(queue.getByText('Tolong tinjau ulang akun.')).toBeVisible();
  await page.screenshot({ path: '.local/reactivation-admin-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/reactivation-admin-mobile.png', fullPage: true });
  await queue.getByLabel('Alasan penolakan aktivasi ui-buyer', { exact: true }).fill('Informasi belum lengkap.');
  await queue.getByRole('button', { name: 'Tolak aktivasi ui-buyer', exact: true }).click();
  const reject = page.getByRole('dialog', { name: 'Tolak permohonan aktivasi?', exact: true });
  await reject.getByRole('button', { name: 'Batal', exact: true }).click();
  expect((await pg.query<any>('SELECT status FROM auth_reactivation_requests')).rows[0].status).toBe('PENDING');
  await queue.getByRole('button', { name: 'Tolak aktivasi ui-buyer', exact: true }).click();
  await reject.getByRole('button', { name: 'Ya, tolak', exact: true }).click();
  await expect(queue.getByRole('status')).toContainText('Permohonan aktivasi ditolak.');
  expect((await pg.query<any>("SELECT status FROM auth_users WHERE id='ui-buyer'")).rows[0].status).toBe('SUSPENDED');
  expect((await pg.query<any>('SELECT review_reason FROM auth_reactivation_requests')).rows[0].review_reason).toBe('Informasi belum lengkap.');
  await pg.query('INSERT INTO auth_reactivation_requests(user_id,ticket_id,reason) VALUES($1,$2,$3)', ['ui-buyer', crypto.randomUUID(), 'Permohonan berikutnya.']);
  await queue.getByRole('button', { name: 'Muat ulang permohonan', exact: true }).click();
  await expect(queue.getByText('Permohonan berikutnya.')).toBeVisible();
  const directory = page.getByRole('region', { name: 'Daftar pengguna', exact: true });
  await directory.getByRole('button', { name: 'Aktifkan ui-buyer', exact: true }).click();
  await page.getByRole('dialog', { name: 'Aktifkan kembali pengguna?', exact: true }).getByRole('button', { name: 'Ya, aktifkan kembali', exact: true }).click();
  await expect(queue.getByText('Tidak ada permohonan aktivasi menunggu.')).toBeVisible();
});

test('expired appeal ticket keeps the user logged out and explains how to retry', async ({ page }) => {
  await page.context().route('http://127.0.0.1:3001/auth/login?ui=1', route => route.fulfill({
    contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify({ type: 'umkm:login', error: 'ACCOUNT_SUSPENDED', reactivation_token: 'expired-test-ticket' })},${JSON.stringify(frontendOrigin)});</script>`,
  }));
  await page.route('http://127.0.0.1:3001/auth/reactivation-requests', route => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INVALID_TICKET', message: 'Sesi pengajuan berakhir. Masuk ulang dengan Google untuk mengajukan aktivasi.' } }),
  }));
  await page.goto('/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await page.getByRole('button', { name: 'Ajukan Aktivasi', exact: true }).click();
  await page.getByLabel('Alasan permohonan', { exact: true }).fill('Tolong tinjau akun.');
  await page.getByRole('button', { name: 'Kirim permohonan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Masuk ulang dengan Google');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => Object.values(localStorage).join(''))).not.toContain('expired-test-ticket');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});


test('reviewed appeal disables resubmission while transient failures remain retryable', async ({ page }) => {
  await page.context().route('http://127.0.0.1:3001/auth/login?ui=1', route => route.fulfill({
    contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify({ type: 'umkm:login', error: 'ACCOUNT_SUSPENDED', reactivation_token: 'cooldown-test-ticket' })},${JSON.stringify(frontendOrigin)});</script>`,
  }));
  let requests = 0;
  await page.route('http://127.0.0.1:3001/auth/reactivation-requests', route => {
    requests++;
    return route.fulfill({ status: requests === 1 ? 503 : 409, contentType: 'application/json', body: JSON.stringify({ error: {
      code: requests === 1 ? 'SERVICE_UNAVAILABLE' : 'REQUEST_REVIEWED',
      message: requests === 1 ? 'Layanan belum tersedia. Coba lagi.' : 'Permohonan sudah ditinjau. Pengajuan baru dapat dibuat 24 jam setelah peninjauan.',
    } }) });
  });
  await page.goto('/#/masuk');
  await page.getByRole('button', { name: 'Lanjutkan dengan Google' }).click();
  await page.getByRole('button', { name: 'Ajukan Aktivasi', exact: true }).click();
  const reason = page.getByLabel('Alasan permohonan', { exact: true });
  const submit = page.getByRole('button', { name: 'Kirim permohonan', exact: true });
  await reason.fill('Mohon tinjau akun.');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('Layanan belum tersedia');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('24 jam setelah peninjauan');
  await expect(submit).toBeDisabled();
  await page.locator('.reactivation-form textarea').fill('Mengganti alasan tidak melewati jeda.');
  await expect(submit).toBeDisabled();
  await page.locator('.reactivation-form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  expect(requests).toBe(2);
  await page.screenshot({ path: '.local/reactivation-cooldown-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(submit).toBeDisabled();
  await page.screenshot({ path: '.local/reactivation-cooldown-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});
