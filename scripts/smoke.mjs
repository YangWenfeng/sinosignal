#!/usr/bin/env node
// Live smoke test against https://sinosignal.dev (or SINOSIGNAL_API_URL).
// Exercises the shared client, the CLI binary, and the MCP stdio server.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SinoSignalClient } from '@sinosignal/lib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(root, 'packages/cli/src/index.js');
const MCP = join(root, 'packages/mcp/src/index.js');
const base = process.env.SINOSIGNAL_API_URL || 'https://sinosignal.dev';
const env = { ...process.env, NO_COLOR: '1', SINOSIGNAL_API_KEY: '', SINOSIGNAL_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'sinosignal-smoke-')) };

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures++;
}

console.log(`SinoSignal live smoke test against ${base}\n`);

// Raw endpoint probe
for (const path of ['/api/v1/companies', '/api/v1/products', '/api/v1/releases', '/api/v1/releases?limit=3', '/api/v1/search?q=reasoning', '/api/v1/releases/380', '/rss/latest.xml', '/rss/company/deepseek.xml', '/rss/product/qwen.xml']) {
  try {
    const res = await fetch(base + path, { headers: { 'user-agent': 'sinosignal-smoke' } });
    console.log(`  probe GET ${path} -> HTTP ${res.status} ${res.headers.get('content-type') || ''}${res.headers.get('x-edge-cache') ? ` (X-Edge-Cache: ${res.headers.get('x-edge-cache')})` : ''}`);
  } catch (err) {
    console.log(`  probe GET ${path} -> network error ${err.message}`);
  }
}
console.log('');

const client = new SinoSignalClient({ baseUrl: base, apiKey: null });

async function attempt(name, fn, validate) {
  try {
    const v = await fn();
    const problem = validate(v);
    check(name, !problem, problem || summarize(v));
    return v;
  } catch (err) {
    check(name, false, err.message);
    return null;
  }
}
function summarize(v) {
  if (Array.isArray(v?.releases)) return `${v.releases.length} releases${v.source ? `, source=${v.source}` : ''}`;
  if (Array.isArray(v?.companies)) return `${v.companies.length} labs`;
  if (Array.isArray(v?.products)) return `${v.products.length} products`;
  if (v?.release) return `release ${v.release.id}: ${v.release.title}`;
  return '';
}

await attempt('client.listCompanies', () => client.listCompanies(), v => (v.companies.length > 0 ? null : 'no labs'));
await attempt('client.listProducts', () => client.listProducts(), v => (v.products.length > 0 ? null : 'no products'));
await attempt('client.listProducts({company: alibaba})', () => client.listProducts({ company: 'alibaba' }), v => (v.products.length > 0 && v.products.every(p => p.company_slug === 'alibaba') ? null : 'company filter failed'));
await attempt('client.listReleases()', () => client.listReleases(), v => (v.releases.length > 0 ? null : 'no releases'));
await attempt('client.listReleases({limit: 5})', () => client.listReleases({ limit: 5 }), v => (v.releases.length > 0 && v.releases.length <= 5 ? null : 'bad count'));
await attempt('client.listReleases({company: deepseek})', () => client.listReleases({ company: 'deepseek' }), v => (v.releases.length > 0 && v.releases.every(r => r.company?.slug === 'deepseek') ? null : 'company filter failed'));
await attempt('client.listReleases({product: qwen})', () => client.listReleases({ product: 'qwen' }), v => (v.releases.length > 0 && v.releases.every(r => r.product?.slug === 'qwen') ? null : 'product filter failed'));
const search = await attempt('client.searchReleases("reasoning")', () => client.searchReleases('reasoning'), v => (v.releases.length > 0 ? null : 'no matches'));
const latest = await client.listReleases().catch(() => null);
const detailId = latest?.releases?.[0]?.id ?? 380;
await attempt(`client.getRelease(${detailId})`, () => client.getRelease(detailId), v => (v.release?.id === detailId && typeof v.release.body_markdown === 'string' ? null : 'missing body'));

// CLI
function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
for (const [args, validate] of [
  [['latest'], o => /DATE\s+ID/.test(o)],
  [['latest', '--limit', '3', '--json'], o => JSON.parse(o).releases.length <= 3],
  [['latest', '--company', 'deepseek', '--json'], o => JSON.parse(o).releases.every(r => r.company.slug === 'deepseek')],
  [['search', 'reasoning', '--json'], o => Array.isArray(JSON.parse(o).releases)],
  [['labs'], o => /deepseek/.test(o)],
  [['products', '--company', 'alibaba'], o => /qwen/.test(o)],
  [['release', String(detailId)], o => /SinoSignal: /.test(o)],
  [['auth', 'status'], o => /API key/.test(o)]
]) {
  const r = cli(args);
  check(`cli: sinosignal ${args.join(' ')}`, r.code === 0 && validate(r.stdout), r.code === 0 ? r.stdout.split('\n')[0].slice(0, 80) : r.stderr.trim());
}

// MCP over stdio
await new Promise((resolve) => {
  const child = spawn(process.execPath, [MCP], { stdio: ['pipe', 'pipe', 'pipe'], env });
  let buf = '';
  const pending = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      pending.get(msg.id)?.(msg);
    }
  });
  const rpc = (id, method, params) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout on ${method}`)), 30000);
    pending.set(id, m => { clearTimeout(t); res(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  (async () => {
    try {
      const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } });
      check('mcp: initialize', init.result?.serverInfo?.name === 'sinosignal-mcp', `protocol ${init.result?.protocolVersion}`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      const list = await rpc(2, 'tools/list', {});
      check('mcp: tools/list', list.result?.tools?.length === 5, list.result?.tools?.map(t => t.name).join(', '));
      const calls = [
        [3, 'list_companies', {}, d => d.companies?.length > 0],
        [4, 'list_products', { company: 'alibaba' }, d => d.products?.length > 0],
        [5, 'list_latest_releases', { limit: 5 }, d => d.releases?.length > 0],
        [6, 'list_latest_releases', { company: 'deepseek', limit: 5 }, d => d.releases?.length > 0 && d.releases.every(r => r.company?.slug === 'deepseek')],
        [7, 'search_releases', { query: 'reasoning' }, d => Array.isArray(d.releases)],
        [8, 'get_release', { id: detailId }, d => d.release?.id === detailId]
      ];
      for (const [id, name, args, validate] of calls) {
        const res = await rpc(id, 'tools/call', { name, arguments: args });
        let data = null;
        try { data = JSON.parse(res.result?.content?.[0]?.text ?? 'null'); } catch {}
        check(`mcp: tools/call ${name} ${JSON.stringify(args)}`, Boolean(res.result && !res.result.isError && data && validate(data)), data ? summarize(data) : JSON.stringify(res.error ?? res.result));
      }
    } catch (err) {
      check('mcp: stdio session', false, err.message);
    } finally {
      child.stdin.end();
      child.on('exit', resolve);
    }
  })();
});

console.log(`\n${failures === 0 ? 'All smoke checks passed.' : `${failures} smoke check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
