// Prepares and resets the production test data for the tester group (Kelompok E).
//   node scripts/tester-data.mjs seed    # SELLER_TOKEN: ensure the test product exists with known stock
//   node scripts/tester-data.mjs reset   # BUYER_TOKEN: cancel the buyer's unpaid orders; with SELLER_TOKEN also restore stock
// Tokens are the testers' own Google-login access tokens, read from the environment and never printed.
// Requests are spaced out so the run stays under the gateway rate limit.
const gateway = (process.env.GATEWAY_URL ?? 'https://umkm-gateway.bambangh31-umkm-d.workers.dev').replace(/\/$/, '');
const productName = process.env.TEST_PRODUCT_NAME ?? 'Produk Uji Kelompok E';
const stock = Number(process.env.TEST_PRODUCT_STOCK ?? 10);
const pause = () => new Promise(resolve => setTimeout(resolve, 600));

async function call(path, token, init = {}) {
  await pause();
  const response = await fetch(`${gateway}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${response.status} ${body.error?.code ?? ''}`.trim());
  return body;
}

async function graphql(token, query, variables) {
  const body = await call('/graphql', token, { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (body.errors?.length) throw new Error(`GraphQL: ${body.errors.map(error => error.message).join('; ')}`);
  return body.data;
}

function need(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} belum diisi`);
  return value;
}

async function seed() {
  const token = need('SELLER_TOKEN');
  const { myShop } = await graphql(token, '{ myShop { id name } }');
  if (!myShop) throw new Error('Akun seller belum memiliki toko; buat toko lewat frontend lebih dulu');
  let product;
  let after = null;
  do {
    const { myProducts } = await graphql(token,
      'query($after: String) { myProducts(first: 50, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } }', { after });
    product = myProducts.nodes.find(node => node.name === productName);
    after = myProducts.pageInfo.hasNextPage ? myProducts.pageInfo.endCursor : null;
  } while (!product && after);
  const fields = 'id name price onHand reserved available';
  const saved = product
    ? (await graphql(token, `mutation($input: UpdateProductInput!) { updateProduct(input: $input) { ${fields} } }`,
      { input: { id: product.id, onHand: stock } })).updateProduct
    : (await graphql(token, `mutation($input: CreateProductInput!) { createProduct(input: $input) { ${fields} } }`,
      { input: { shopId: myShop.id, category: 'CLOTHING', name: productName, price: 15000, onHand: stock, size: 'M' } })).createProduct;
  console.log(`${product ? 'Diperbarui' : 'Dibuat'}: ${saved.name} (${saved.id}) di toko ${myShop.name}`);
  console.log(`Stok: onHand ${saved.onHand}, reserved ${saved.reserved}, available ${saved.available}`);
}

async function reset() {
  const token = need('BUYER_TOKEN');
  let cancelled = 0;
  // Each cancel removes the order from the PENDING_PAYMENT filter, so the first page is read again.
  for (;;) {
    const page = await call('/orders?status=PENDING_PAYMENT&limit=50', token);
    if (!page.nodes.length) break;
    for (const order of page.nodes) {
      await call(`/orders/${order.id}/cancel`, token, { method: 'POST' });
      cancelled++;
    }
  }
  console.log(`Order PENDING_PAYMENT milik buyer yang dibatalkan: ${cancelled}`);
  if (process.env.SELLER_TOKEN) await seed();
  else console.log('SELLER_TOKEN tidak diisi; stok produk uji tidak dikembalikan.');
}

const command = process.argv[2];
const run = { seed, reset }[command];
if (!run) {
  console.error('Pemakaian: node scripts/tester-data.mjs seed|reset');
  process.exitCode = 1;
} else {
  await run().catch(error => { console.error(`Gagal: ${error.message}`); process.exitCode = 1; });
}
