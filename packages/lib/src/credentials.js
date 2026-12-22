import { homedir } from 'node:os';
import { join } from 'node:path';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/** Directory that stores SinoSignal CLI credentials. Honors SINOSIGNAL_CONFIG_DIR (useful in tests/CI). */
export function credentialsDir() {
  const override = process.env.SINOSIGNAL_CONFIG_DIR?.trim();
  return override || join(homedir(), '.sinosignal');
}

export function credentialsPath() {
  return join(credentialsDir(), 'credentials.json');
}

function readFile() {
  try {
    const p = credentialsPath();
    if (!existsSync(p)) return {};
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Resolve the API key. Precedence: SINOSIGNAL_API_KEY env var, then
 * ~/.sinosignal/credentials.json. Returns undefined when neither is set
 * (anonymous access to the free public API still works).
 * @returns {string | undefined}
 */
export function resolveApiKey() {
  const fromEnv = process.env.SINOSIGNAL_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const k = readFile().apiKey;
  return typeof k === 'string' && k.trim() ? k.trim() : undefined;
}

/** @returns {'env' | 'file' | 'none'} */
export function apiKeySource() {
  if (process.env.SINOSIGNAL_API_KEY?.trim()) return 'env';
  const k = readFile().apiKey;
  return typeof k === 'string' && k.trim() ? 'file' : 'none';
}

/** Mask a key for display, e.g. "sk_live_****abcd". */
export function maskApiKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '*'.repeat(key.length);
  return `${key.slice(0, 4)}${'*'.repeat(Math.max(4, key.length - 8))}${key.slice(-4)}`;
}

/** Persist an API key to ~/.sinosignal/credentials.json with mode 0600. */
export function saveApiKey(key) {
  const trimmed = String(key ?? '').trim();
  if (!trimmed) throw new Error('API key must not be empty.');
  if (/\s/.test(trimmed)) throw new Error('API key must not contain whitespace.');
  const dir = credentialsDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = credentialsPath();
  const next = { ...readFile(), apiKey: trimmed };
  writeFileSync(p, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  chmodSync(p, 0o600);
  return p;
}

/** Remove the stored API key. Returns true if a stored key was removed. */
export function clearApiKey() {
  const p = credentialsPath();
  const data = readFile();
  if (!('apiKey' in data)) return false;
  delete data.apiKey;
  if (Object.keys(data).length === 0) rmSync(p, { force: true });
  else writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  return true;
}
