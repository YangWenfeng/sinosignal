import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, tempConfigDir } from './helpers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(root, 'packages/cli/src/index.js');

async function run(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, NO_COLOR: '1', SINOSIGNAL_API_KEY: '', SINOSIGNAL_CONFIG_DIR: tempConfigDir(), ...env }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

test('cli: help and version', async () => {
  const h = await run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.stdout, /sinosignal latest/);
  assert.match((await run(['--version'])).stdout.trim(), /^\d+\.\d+\.\d+$/);
  const unknown = await run(['frobnicate']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command/);
});

test('cli: latest/search/labs/products/release against healthy mock', async () => {
  const mock = await startMock({ mode: 'healthy' });
  try {
    const env = { SINOSIGNAL_API_URL: mock.url };
    const latest = await run(['latest', '--limit', '2'], env);
    assert.equal(latest.code, 0, latest.stderr);
    assert.match(latest.stdout, /DeepSeek V5 released/);

    const j = await run(['latest', '--company', 'alibaba', '--json'], env);
    const parsed = JSON.parse(j.stdout);
    assert.equal(parsed.source, 'api');
    assert.deepEqual(parsed.releases.map(r => r.id), [11]);

    const s = await run(['search', 'reasoning', '--json'], env);
    assert.equal(JSON.parse(s.stdout).count, 1);

    assert.match((await run(['labs'], env)).stdout, /deepseek\s+DeepSeek/);
    assert.equal(JSON.parse((await run(['companies', '--json'], env)).stdout).count, 2);
    assert.deepEqual(JSON.parse((await run(['products', '--company', 'alibaba', '--json'], env)).stdout).products.map(p => p.slug), ['qwen']);

    const d = await run(['release', '10'], env);
    assert.match(d.stdout, /DeepSeek V5 released/);
    assert.match(d.stdout, /## Details/);

    const missing = await run(['search'], env);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /Usage: sinosignal search/);
  } finally {
    await mock.close();
  }
});

test('cli: snapshot fallback prints note on stderr, JSON carries source', async () => {
  const mock = await startMock({ mode: 'snapshot' });
  try {
    const env = { SINOSIGNAL_API_URL: mock.url };
    const t = await run(['latest', '--company', 'deepseek'], env);
    assert.equal(t.code, 0, t.stderr);
    assert.match(t.stdout, /DeepSeek V5 released/);
    assert.match(t.stderr, /snapshot feeds/);
    const j = JSON.parse((await run(['search', 'reasoning', '--json'], env)).stdout);
    assert.equal(j.source, 'snapshot');
    const bad = await run(['latest', '--company', 'nosuch'], env);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /Unknown company slug/);
    const badJson = await run(['latest', '--company', 'nosuch', '--json'], env);
    assert.equal(JSON.parse(badJson.stderr).ok, false);
  } finally {
    await mock.close();
  }
});

test('cli: auth set/status/clear', async () => {
  const dir = tempConfigDir();
  const env = { SINOSIGNAL_CONFIG_DIR: dir };
  assert.match((await run(['auth', 'status'], env)).stdout, /No API key configured/);
  assert.equal((await run(['auth', 'set', 'abcd1234efgh5678'], env)).code, 0);
  assert.equal(statSync(join(dir, 'credentials.json')).mode & 0o777, 0o600);
  const st = (await run(['auth', 'status'], env)).stdout;
  assert.match(st, /abcd\*+5678/);
  assert.doesNotMatch(st, /abcd1234efgh5678/);
  assert.equal(JSON.parse((await run(['auth', 'status', '--json'], env)).stdout).source, 'file');
  assert.match((await run(['auth', 'clear'], env)).stdout, /Removed/);
  assert.match((await run(['auth', 'status'], env)).stdout, /No API key configured/);
  assert.equal((await run(['auth', 'bogus'], env)).code, 1);
});
