import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const COMPANIES = {
  ok: true,
  count: 2,
  companies: [
    { slug: 'deepseek', name: 'DeepSeek', website_url: 'https://www.deepseek.com', description: 'Open-weight models.' },
    { slug: 'alibaba', name: 'Alibaba', website_url: 'https://qwen.ai', description: 'Qwen.' }
  ]
};

export const PRODUCTS = {
  ok: true,
  count: 3,
  products: [
    { slug: 'deepseek', name: 'DeepSeek', company_slug: 'deepseek', category: 'model_family', release_count: 9, latest_release_at: '2026-12-14T00:00:00.000Z' },
    { slug: 'deepseek-harness', name: 'DeepSeek Harness', company_slug: 'deepseek', category: 'tool', release_count: 18, latest_release_at: '2026-12-17T11:51:53Z' },
    { slug: 'qwen', name: 'Qwen', company_slug: 'alibaba', category: 'model_family', release_count: 68, latest_release_at: '2026-12-09T16:00:00.000Z' }
  ]
};

const rel = (id, company, product, title, published_at, summary = `Summary for ${title}`) => ({
  id,
  company: { slug: company[0], name: company[1] },
  product: { slug: product[0], name: product[1], category: product[2] },
  version: null,
  title,
  summary,
  published_at,
  source_url: `https://example.com/${id}`,
  url: `https://sinosignal.dev/releases/${id}`
});

const DS = ['deepseek', 'DeepSeek'];
const ALI = ['alibaba', 'Alibaba'];
export const LATEST = {
  ok: true, plan: 'free', total: 100, limit: 20, offset: 0,
  releases: [
    rel(10, DS, ['deepseek', 'DeepSeek', 'model_family'], 'DeepSeek V5 released', '2026-12-14T00:00:00Z', 'A reasoning model.'),
    rel(11, ALI, ['qwen', 'Qwen', 'model_family'], 'Qwen4-Max', '2026-11-16T02:00:00Z'),
    rel(12, DS, ['deepseek-harness', 'DeepSeek Harness', 'tool'], 'v0.3.0', '2026-12-10T00:00:00Z')
  ]
};

const rssItem = (id, product, title, date, desc) => `  <item>
    <title>${product}: ${title}</title>
    <link>https://sinosignal.dev/releases/${id}</link>
    <guid isPermaLink="true">https://sinosignal.dev/releases/${id}</guid>
    <pubDate>${date}</pubDate>
    <description>${desc}</description>
  </item>`;

const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n<title>feed</title>\n${items.join('\n')}\n</channel></rss>`;

export const FEEDS = {
  '/rss/latest.xml': rss([
    rssItem(10, 'DeepSeek', 'DeepSeek V5 released', 'Mon, 14 Dec 2026 00:00:00 GMT', 'A reasoning model.'),
    rssItem(11, 'Qwen', 'Qwen4-Max', 'Mon, 16 Nov 2026 02:00:00 GMT', 'Summary for Qwen4-Max')
  ]),
  '/rss/company/deepseek.xml': rss([
    rssItem(13, 'DeepSeek Harness', 'v0.3.0-rc.4', 'Thu, 17 Dec 2026 11:51:53 GMT', 'V0.3.0-rc.4.'),
    rssItem(10, 'DeepSeek', 'DeepSeek V5 released', 'Mon, 14 Dec 2026 00:00:00 GMT', 'A reasoning model.'),
    rssItem(12, 'DeepSeek Harness', 'v0.3.0', 'Thu, 10 Dec 2026 00:00:00 GMT', 'Harness &amp; tools update')
  ]),
  '/rss/product/qwen.xml': rss([
    rssItem(11, 'Qwen', 'Qwen4-Max', 'Mon, 16 Nov 2026 02:00:00 GMT', 'Summary for Qwen4-Max'),
    rssItem(14, 'Qwen', 'Qwen reasoning upgrade', 'Mon, 01 Jun 2026 02:00:00 GMT', 'Better reasoning &lt;fast&gt;')
  ]),
  '/rss/product/deepseek.xml': rss([
    rssItem(10, 'DeepSeek', 'DeepSeek V5 released', 'Mon, 14 Dec 2026 00:00:00 GMT', 'A reasoning model.')
  ]),
  '/rss/product/deepseek-harness.xml': rss([
    rssItem(12, 'DeepSeek Harness', 'v0.3.0', 'Thu, 10 Dec 2026 00:00:00 GMT', 'Harness &amp; tools update')
  ])
};

/**
 * Mock SinoSignal. mode 'healthy' serves filtered JSON; mode 'snapshot' mimics the
 * D1 snapshot fallback: any query string on JSON endpoints returns HTTP 500 HTML.
 */
export async function startMock({ mode = 'healthy' } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization || null });
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    const html500 = () => { res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Server Error</title>'); };
    const degraded = mode === 'snapshot' && url.search !== '';

    if (url.pathname === '/api/v1/companies' || url.pathname === '/api/v1/products') {
      if (degraded) return html500();
      return json(200, url.pathname.endsWith('companies') ? COMPANIES : PRODUCTS);
    }
    if (url.pathname === '/api/v1/releases') {
      if (degraded) return html500();
      let list = LATEST.releases;
      const c = url.searchParams.get('company');
      const p = url.searchParams.get('product');
      if (c) list = list.filter(r => r.company.slug === c);
      if (p) list = list.filter(r => r.product.slug === p);
      const limit = Number(url.searchParams.get('limit') || 20);
      list = list.slice(0, limit);
      return json(200, { ...LATEST, limit, count: list.length, releases: list });
    }
    const m = /^\/api\/v1\/releases\/(\d+)$/.exec(url.pathname);
    if (m) {
      if (degraded) return html500();
      const id = Number(m[1]);
      if (id === 999999) {
        if (mode === 'snapshot') return html500();
        return json(404, { ok: false, error: 'Release not found' });
      }
      const found = LATEST.releases.find(r => r.id === id) || rel(id, DS, ['deepseek', 'DeepSeek', 'model_family'], `Release ${id}`, '2026-01-01T00:00:00Z');
      return json(200, { ok: true, release: { ...found, body_markdown: '## Details\\n* item' } });
    }
    if (url.pathname === '/api/v1/search') {
      const q = url.searchParams.get('q');
      if (!q) return json(400, { ok: false, error: 'Missing query parameter q' });
      if (mode === 'snapshot') return html500();
      const list = LATEST.releases.filter(r => `${r.title} ${r.summary}`.toLowerCase().includes(q.toLowerCase()));
      return json(200, { ok: true, q, count: list.length, releases: list });
    }
    if (FEEDS[url.pathname]) {
      res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
      return res.end(FEEDS[url.pathname]);
    }
    if (url.pathname.startsWith('/rss/')) return html500();
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('not found');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise(r => server.close(r))
  };
}

export function tempConfigDir() {
  return mkdtempSync(join(tmpdir(), 'sinosignal-test-'));
}
