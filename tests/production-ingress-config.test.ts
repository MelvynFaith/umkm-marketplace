import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// C-02: the gateway is the only public entry. Backend Worker templates must not open workers.dev or preview URLs,
// so a direct `wrangler deploy` of a template cannot bypass the gateway.
for (const service of ['auth', 'catalog', 'order', 'payment']) {
  test(`C-02: the ${service} production template keeps workers.dev and preview URLs closed`, async () => {
    const config = JSON.parse((await readFile(`services/${service}/wrangler.production.jsonc`, 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.equal(config.routes, undefined);
  });
}
