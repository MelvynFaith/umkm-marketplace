const origin = 'http://127.0.0.1:3002';
const endpoint = `${origin}/graphql`;
const warmupRequests = 10;
const sampleCount = 100;
const queries = {
  products: 'query { products(first: 50) { nodes { id } pageInfo { hasNextPage } } }',
  product: 'query { product(id: "p-1") { id } }',
};

async function request(query) {
  const start = performance.now();
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
  } catch (cause) {
    throw new Error(`Local Catalog is unavailable at ${endpoint}; start it with npm run dev:catalog.`, { cause });
  }
  const text = await response.text();
  const elapsedMs = performance.now() - start;
  if (!response.ok) throw new Error(`Catalog returned HTTP ${response.status}: ${text}`);
  const body = JSON.parse(text);
  if (body.errors?.length || !body.data) throw new Error(`Catalog returned a GraphQL error: ${JSON.stringify(body.errors)}`);
  return { body, elapsedMs };
}

let healthResponse;
try {
  healthResponse = await fetch(`${origin}/health`);
} catch (cause) {
  throw new Error(`Local Catalog is unavailable at ${origin}; start it with npm run dev:catalog.`, { cause });
}
if (!healthResponse.ok) throw new Error(`Catalog health check returned HTTP ${healthResponse.status}`);
const health = await healthResponse.json();
if (health.service !== 'catalog' || health.storage !== 'memory') {
  throw new Error(`Refusing to measure non-demo storage; expected local Catalog memory storage, received ${JSON.stringify(health)}`);
}

const productsData = (await request(queries.products)).body;
const productCount = productsData.data.products.nodes.length;
if (!Number.isInteger(productCount) || productCount < 1) throw new Error('The local demo products query returned no products.');
const productData = (await request(queries.product)).body;
if (productData.data.product?.id !== 'p-1') throw new Error('The local demo product query did not return p-1.');

async function measure(query) {
  for (let index = 0; index < warmupRequests; index++) await request(query);
  const samples = [];
  for (let index = 0; index < sampleCount; index++) {
    samples.push((await request(query)).elapsedMs);
  }
  const ordered = samples.sort((left, right) => left - right);
  return Number(ordered[Math.ceil(0.95 * ordered.length) - 1].toFixed(3));
}

const results = {
  products: await measure(queries.products),
  product: await measure(queries.product),
};
console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  endpoint,
  storage: health.storage,
  runtime: process.version,
  dataset: { returnedProducts: productCount, representativeProductId: 'p-1' },
  method: { warmupRequests, measuredRequestsPerQuery: sampleCount, percentile: 'nearest-rank p95', sequence: 'sequential' },
  p95Milliseconds: results,
}, null, 2));
