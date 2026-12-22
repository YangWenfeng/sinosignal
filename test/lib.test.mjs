import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  SinoSignalClient,
  SinoSignalApiError,
  parseReleaseId,
  looksLikePrerelease,
  parseRss,
  saveApiKey,
  clearApiKey,
  resolveApiKey,
  apiKeySource,
  maskApiKey,
  formatReleaseTable
} from '@sinosignal/lib';
import { startMock, tempConfigDir } from './helpers.mjs';

test('credentials: save with mode 0600, env precedence, clear', () => {
  const dir = tempConfigDir();
  process.env.SINOSIGNAL_CONFIG_DIR = dir;
  delete process.env.SINOSIGNAL_API_KEY;
  assert.equal(apiKeySource(), 'none');
  const p = saveApiKey('  secret-key-1234  ');
  assert.equal(p, join(dir, 'credentials.json'));
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).apiKey, 'secret-key-1234');
  assert.equal(resolveApiKey(), 'secret-key-1234');
  assert.equal(apiKeySource(), 'file');
  process.env.SINOSIGNAL_API_KEY = 'env-key';
  assert.equal(resolveApiKey(), 'env-key');
  assert.equal(apiKeySource(), 'env');
  delete process.env.SINOSIGNAL_API_KEY;
  assert.throws(() => saveApiKey('bad key'), /whitespace/);
  assert.equal(clearApiKey(), true);
  assert.equal(existsSync(p), false);
  assert.equal(clearApiKey(), false);
  assert.equal(maskApiKey('abcdefghijkl'), 'abcd****ijkl');
});

test('parseReleaseId accepts ids and URLs only', () => {
  assert.equal(parseReleaseId('380'), 380);
  assert.equal(parseReleaseId('https://sinosignal.dev/releases/380'), 380);
  assert.equal(parseReleaseId('/releases/12/'), 12);
  assert.equal(parseReleaseId('kimi-code'), null);
  assert.equal(parseReleaseId('0'), null);
});

test('parseRss decodes entities and splits "Product: Title"', () => {
  const items = parseRss('<rss><channel><item><title>Qwen: A &amp; B</title><link>https://sinosignal.dev/releases/14</link><pubDate>Mon, 01 Jun 2026 02:00:00 GMT</pubDate><description>x &lt;y&gt; &#39;z&#39;</description></item></channel></rss>');
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    id: 14,
    title: 'A & B',
    productName: 'Qwen',
    url: 'https://sinosignal.dev/releases/14',
    published_at: '2026-06-01T02:00:00Z',
    summary: "x <y> 'z'"
  });
});

test('looksLikePrerelease flags rc/canary builds', () => {
  assert.equal(looksLikePrerelease({ title: 'v0.3.0-rc.4' }), true);
  assert.equal(looksLikePrerelease({ version: '2.7.0-canary.1', title: 'x' }), true);
  assert.equal(looksLikePrerelease({ title: 'Qwen4-Max' }), false);
});

test('healthy API: query params are forwarded and Bearer key is sent', async () => {
  const mock = await startMock({ mode: 'healthy' });
  try {
    const client = new SinoSignalClient({ baseUrl: mock.url, apiKey: 'k123' });
    const r = await client.listReleases({ company: 'DeepSeek', limit: 2, prereleases: true });
    assert.equal(r.source, 'api');
    assert.ok(r.releases.every(x => x.company.slug === 'deepseek'));
    const req = mock.requests.find(x => x.path === '/api/v1/releases');
    assert.deepEqual(req.query, { company: 'deepseek', prereleases: '1', limit: '2' });
    assert.equal(req.auth, 'Bearer k123');

    const s = await client.searchReleases('reasoning');
    assert.equal(s.source, 'api');
    assert.equal(s.releases.length, 1);
    assert.deepEqual(mock.requests.find(x => x.path === '/api/v1/search').query, { q: 'reasoning', limit: '15' });

    const d = await client.getRelease('https://sinosignal.dev/releases/10');
    assert.equal(d.release.id, 10);
    assert.match(d.release.body_markdown, /Details/);

    await assert.rejects(client.getRelease(999999), (e) => e instanceof SinoSignalApiError && e.status === 404);
    await assert.rejects(client.getRelease('abc'), /Invalid release id/);
    await assert.rejects(client.listReleases({ timeframe: '1y' }), /Invalid timeframe/);
    await assert.rejects(client.listReleases({ company: 'bad slug!' }), /Invalid company slug/);
    await assert.rejects(client.searchReleases('  '), /must not be empty/);
  } finally {
    await mock.close();
  }
});

test('products are filtered by company locally (endpoint takes no query)', async () => {
  const mock = await startMock({ mode: 'snapshot' });
  try {
    const client = new SinoSignalClient({ baseUrl: mock.url, apiKey: null });
    const all = await client.listProducts();
    assert.equal(all.count, 3);
    const ds = await client.listProducts({ company: 'deepseek' });
    assert.deepEqual(ds.products.map(p => p.slug), ['deepseek', 'deepseek-harness']);
    assert.ok(mock.requests.every(r => Object.keys(r.query).length === 0));
    const c = await client.listCompanies();
    assert.equal(c.count, 2);
  } finally {
    await mock.close();
  }
});

test('snapshot mode: filtered latest falls back to RSS feeds', async () => {
  const mock = await startMock({ mode: 'snapshot' });
  try {
    const client = new SinoSignalClient({ baseUrl: mock.url, apiKey: null });
    const plain = await client.listReleases();
    assert.equal(plain.source, 'api');
    assert.equal(plain.releases.length, 3);

    const limited = await client.listReleases({ limit: 2 });
    assert.equal(limited.source, 'snapshot');
    assert.equal(limited.count, 2);
    assert.equal(limited.releases[0].id, 10);

    const ds = await client.listReleases({ company: 'deepseek' });
    assert.equal(ds.source, 'snapshot');
    assert.deepEqual(ds.releases.map(r => r.id), [10, 12]); // rc.4 hidden by default
    assert.ok(ds.releases.every(r => r.company.slug === 'deepseek'));
    const harness = ds.releases.find(r => r.id === 12);
    assert.equal(harness.product.slug, 'deepseek-harness');
    assert.equal(harness.summary, 'Summary for v0.3.0'); // JSON snapshot fields win over RSS

    const dsPre = await client.listReleases({ company: 'deepseek', prereleases: true });
    assert.deepEqual(dsPre.releases.map(r => r.id), [13, 10, 12]);

    const qwen = await client.listReleases({ product: 'qwen', company: 'alibaba' });
    assert.deepEqual(qwen.releases.map(r => r.id), [11, 14]);
    assert.equal(qwen.releases[0].company.slug, 'alibaba');

    await assert.rejects(client.listReleases({ company: 'nosuch' }), /Unknown company slug/);
    await assert.rejects(client.listReleases({ product: 'nosuch' }), /Unknown product slug/);
  } finally {
    await mock.close();
  }
});

test('snapshot mode: search falls back to union of product feeds', async () => {
  const mock = await startMock({ mode: 'snapshot' });
  try {
    const client = new SinoSignalClient({ baseUrl: mock.url, apiKey: null });
    const s = await client.searchReleases('reasoning');
    assert.equal(s.source, 'snapshot');
    assert.equal(s.query, 'reasoning');
    assert.deepEqual(s.releases.map(r => r.id).sort(), [10, 14]);
    const scoped = await client.searchReleases('reasoning', { product: 'qwen' });
    assert.deepEqual(scoped.releases.map(r => r.id), [14]);
  } finally {
    await mock.close();
  }
});

test('snapshot fallback can be disabled', async () => {
  const mock = await startMock({ mode: 'snapshot' });
  try {
    const client = new SinoSignalClient({ baseUrl: mock.url, apiKey: null, snapshotFallback: false });
    await assert.rejects(client.listReleases({ limit: 2 }), (e) => e.status === 500);
  } finally {
    await mock.close();
  }
});

test('formatReleaseTable renders header and rows', () => {
  const t = formatReleaseTable([{ id: 1, published_at: '2026-12-01T00:00:00Z', company: { name: 'DeepSeek' }, product: { name: 'DeepSeek' }, title: 'Hello' }], { width: 100 });
  assert.match(t, /DATE\s+ID\s+LAB/);
  assert.match(t, /2026-12-01\s+1\s+DeepSeek/);
  assert.equal(formatReleaseTable([]), 'No releases found.');
});
