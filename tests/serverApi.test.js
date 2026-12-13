const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'payment-api-server-'));
const key = 'server-api-test-key';
process.env.DB_FILE = path.join(directory, 'test.sqlite');
process.env.API_KEY = key;
process.env.PAYMENT_WEBHOOK_SECRET = 'server-api-separate-secret';
process.env.CALLBACK_URL = '';
const { getDb } = require('../src/db');
const { createApp } = require('../src/app');
const { networkUrls, setupLink } = require('../src/services/serverInfo');
let server, base, db;
before(async () => {
  db = await getDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
async function call(url, { apiKey = key, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['X-Api-Key'] = apiKey;
  const response = await fetch(base + url, { method, headers, body });
  return { status: response.status, body: await response.json() };
}
test('health reports service identity without credentials', async () => {
  const result = await call('/health', { apiKey: null });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'OK');
  assert.equal(result.body.service, 'payment-api');
});
test('ping validates the API key and reports signing readiness', async () => {
  const ok = await call('/api/ping');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.merchant.id, 'M1');
  assert.equal(ok.body.data.callback_signing, true);
  assert.ok(!JSON.stringify(ok.body).includes(key));
  assert.equal((await call('/api/ping', { apiKey: 'wrong' })).status, 403);
  assert.equal((await call('/api/ping', { apiKey: null })).status, 401);
});
test('unknown routes and malformed JSON answer with JSON errors', async () => {
  const missing = await call('/nope');
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /tidak ditemukan/);
  const bad = await call('/api/transactions', { method: 'POST', body: '{bad' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.success, false);
});
test('history supports limit and status filters and marks expired bills', async () => {
  const now = Date.now();
  const rows = [
    ['h-paid', 'SUCCESS', new Date(now + 60_000)], ['h-open', 'PENDING', new Date(now + 60_000)], ['h-old', 'PENDING', new Date(now - 60_000)],
  ];
  for (const [id, status, expiry] of rows) {
    await db.run("INSERT INTO transactions (id, merchant_id, amount, method, status, customer_ref, expired_at) VALUES (?, 'M1', 1000, 'QRIS', ?, ?, ?)", [id, status, `REF-${id}`, expiry.toISOString()]);
  }
  const all = await call('/api/transactions?limit=2');
  assert.equal(all.body.data.length, 2);
  const expired = await call('/api/transactions?status=expired');
  assert.deepEqual(expired.body.data.map(row => [row.id, row.status]), [['h-old', 'EXPIRED']]);
  const pending = await call('/api/transactions?status=PENDING');
  assert.deepEqual(pending.body.data.map(row => row.id), ['h-open']);
  assert.equal(pending.body.data[0].customer_ref, 'REF-h-open');
  assert.equal((await call('/api/transactions?status=weird')).status, 400);
});
test('LAN helper skips loopback and virtual adapters; setup link is encoded', () => {
  const urls = networkUrls(3000, {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    docker0: [{ family: 'IPv4', address: '172.17.0.1', internal: false }],
    wlan0: [{ family: 'IPv4', address: '192.168.1.7', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
  });
  assert.deepEqual(urls, ['http://192.168.1.7:3000']);
  const link = new URL(setupLink({ name: 'Laptop (LAN)', url: urls[0], apiKey: 'a&b' }));
  assert.equal(link.protocol, 'smartpay:');
  assert.equal(link.searchParams.get('key'), 'a&b');
  assert.equal(link.searchParams.get('url'), 'http://192.168.1.7:3000');
});
