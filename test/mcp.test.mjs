import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, tempConfigDir } from './helpers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MCP = join(root, 'packages/mcp/src/index.js');

/** Spawn the MCP server and speak newline-delimited JSON-RPC over stdio. */
function startServer(env) {
  const child = spawn(process.execPath, [MCP], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, SINOSIGNAL_API_KEY: '', SINOSIGNAL_CONFIG_DIR: tempConfigDir(), ...env }
  });
  let buf = '';
  const queue = [];
  const waiters = [];
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      const w = waiters.shift();
      if (w) w(msg); else queue.push(msg);
    }
  });
  return {
    child,
    stderr: () => stderr,
    send(msg) { child.stdin.write(typeof msg === 'string' ? msg + String.fromCharCode(10) : `${JSON.stringify(msg)}\n`); },
    next(timeoutMs = 10000) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for MCP response; stderr=${stderr}`)), timeoutMs);
        waiters.push(m => { clearTimeout(t); resolve(m); });
      });
    },
    async close() {
      child.stdin.end();
      await new Promise(r => child.on('exit', r));
    }
  };
}

for (const mode of ['healthy', 'snapshot']) {
  test(`mcp stdio (${mode} mock): initialize, tools/list, tools/call`, async () => {
    const mock = await startMock({ mode });
    const srv = startServer({ SINOSIGNAL_API_URL: mock.url });
    try {
      srv.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
      const init = await srv.next();
      assert.equal(init.id, 1);
      assert.equal(init.result.protocolVersion, '2025-06-18');
      assert.equal(init.result.serverInfo.name, 'sinosignal-mcp');
      assert.ok(init.result.capabilities.tools);

      srv.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      srv.send({ jsonrpc: '2.0', id: 2, method: 'ping' });
      assert.deepEqual(await srv.next(), { jsonrpc: '2.0', id: 2, result: {} });

      srv.send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
      const list = await srv.next();
      const names = list.result.tools.map(t => t.name);
      assert.deepEqual(names, ['list_companies', 'list_products', 'list_latest_releases', 'search_releases', 'get_release']);
      for (const t of list.result.tools) assert.equal(t.inputSchema.type, 'object');

      const call = async (id, name, args) => {
        srv.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
        const res = await srv.next();
        assert.equal(res.id, id);
        return res;
      };

      const companies = await call(4, 'list_companies', {});
      assert.equal(companies.result.isError, undefined);
      assert.equal(JSON.parse(companies.result.content[0].text).count, 2);

      const products = await call(5, 'list_products', { company: 'deepseek' });
      assert.deepEqual(JSON.parse(products.result.content[0].text).products.map(p => p.slug), ['deepseek', 'deepseek-harness']);

      const latest = await call(6, 'list_latest_releases', { company: 'deepseek', limit: 5 });
      const latestData = JSON.parse(latest.result.content[0].text);
      assert.equal(latestData.source, mode === 'healthy' ? 'api' : 'snapshot');
      assert.ok(latestData.releases.length >= 1);
      assert.ok(latestData.releases.every(r => r.company.slug === 'deepseek'));

      const search = await call(7, 'search_releases', { query: 'reasoning' });
      assert.ok(JSON.parse(search.result.content[0].text).releases.some(r => r.id === 10));

      const detail = await call(8, 'get_release', { id: 10 });
      assert.equal(JSON.parse(detail.result.content[0].text).release.id, 10);

      const missingArg = await call(9, 'search_releases', {});
      assert.equal(missingArg.error.code, -32602);

      const badType = await call(10, 'list_latest_releases', { limit: 'five' });
      assert.equal(badType.error.code, -32602);

      const unknownTool = await call(11, 'does_not_exist', {});
      assert.equal(unknownTool.error.code, -32602);

      const toolErr = await call(12, 'get_release', { id: 999999 });
      assert.equal(toolErr.result.isError, true);

      srv.send({ jsonrpc: '2.0', id: 13, method: 'resources/list' });
      assert.equal((await srv.next()).error.code, -32601);

      srv.send('{not json');
      assert.equal((await srv.next()).error.code, -32700);
    } finally {
      await srv.close();
      await mock.close();
    }
    assert.equal(srv.child.exitCode, 0);
  });
}
