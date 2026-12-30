'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMasterServer } = require('../src/index');

async function run() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contest-ui-test-'));
  const dbPath = path.join(tempDir, 'test.db');

  const master = createMasterServer({
    port: 0,
    host: '127.0.0.1',
    dbPath,
    dnsPort: 15354,
    discoveryPort: 13002,
    autoStartDns: false,
    enableDiscoveryBeacon: false,
  });

  const info = await master.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;

  try {
    const res = await fetch(`${baseUrl}/`);
    assert.strictEqual(res.status, 200, 'Expected GET / to return HTTP 200');
    const ct = res.headers.get('content-type') || '';
    assert.ok(ct.includes('text/html'), `Expected text/html, got ${ct}`);
    const html = await res.text();
    assert.ok(html.includes('<div id="app">'), 'Expected built Vue index.html to contain #app mount');

    const jsMatches = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    const cssMatches = [...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1]);
    assert.ok(jsMatches.length > 0, 'Expected at least one built JS asset reference');
    assert.ok(cssMatches.length > 0, 'Expected at least one built CSS asset reference');

    for (const assetPath of [...jsMatches, ...cssMatches]) {
      const assetRes = await fetch(`${baseUrl}${assetPath}`);
      assert.strictEqual(assetRes.status, 200, `Expected ${assetPath} to return HTTP 200`);
      const body = await assetRes.text();
      assert.ok(body.length > 0, `Expected ${assetPath} to be non-empty`);
    }

    // SPA fallback route check
    const spaRes = await fetch(`${baseUrl}/dashboard`);
    assert.strictEqual(spaRes.status, 200, 'Expected SPA fallback to return HTTP 200');
    const spaHtml = await spaRes.text();
    assert.ok(spaHtml.includes('<div id="app">'), 'Expected SPA fallback to serve index.html');

    console.log(
      `[PASS] Phase 2 UI static serving verified (${jsMatches.length} JS, ${cssMatches.length} CSS assets, SPA fallback OK)`
    );
  } finally {
    await master.stop();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('[FAIL] Phase 2 UI serving test failed:', err);
  process.exit(1);
});
