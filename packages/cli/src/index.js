#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SinoSignalClient,
  SinoSignalApiError,
  apiKeySource,
  saveApiKey,
  clearApiKey,
  resolveApiKey,
  maskApiKey,
  credentialsPath,
  formatReleaseTable,
  formatReleaseDetail,
  formatCompanies,
  formatProducts,
  dim
} from '@sinosignal/lib';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `sinosignal — English release notes from Chinese AI labs, in your terminal

Usage:
  sinosignal <command> [options]

Commands:
  latest                     Latest releases across all tracked labs
  search <query>             Keyword search across release titles and summaries
  labs                       List tracked AI labs (alias: companies)
  products                   List tracked models, agents, and developer tools
  release <id|url>           Show one release with its full Markdown body
  auth set <key>             Save an API key to ~/.sinosignal/credentials.json (mode 0600)
  auth status                Show whether an API key is configured and where it comes from
  auth clear                 Remove the saved API key

Filters (latest, search):
  -c, --company <slug>       Lab slug, e.g. deepseek, alibaba, moonshot, zhipu
  -p, --product <slug>       Product slug, e.g. qwen, kimi-code, minimax-code
      --category <name>      Product category: model_family, tool, agent, app
      --timeframe <range>    24h, 7d, or 30d
      --tag <tag>            Release tag (as supported by the API)
      --prereleases          Include canary/alpha/beta/nightly prereleases
  -l, --limit <n>            Maximum number of releases
      --offset <n>           Skip the first n releases
      --json                 Print raw JSON instead of a table

Global options:
  -h, --help                 Show help
  -v, --version              Show version

Environment:
  SINOSIGNAL_API_KEY         API key (takes precedence over the credentials file)
  SINOSIGNAL_API_URL         API base URL (default: https://sinosignal.dev)

Examples:
  sinosignal latest --limit 10
  sinosignal latest --company deepseek --json
  sinosignal search "context window" --product qwen
  sinosignal release 380
`;

const OPTIONS = {
  company: { type: 'string', short: 'c' },
  product: { type: 'string', short: 'p' },
  category: { type: 'string' },
  timeframe: { type: 'string' },
  tag: { type: 'string' },
  prereleases: { type: 'boolean' },
  limit: { type: 'string', short: 'l' },
  offset: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' }
};

function out(s) { process.stdout.write(`${s}\n`); }
function printJson(v) { out(JSON.stringify(v, null, 2)); }

function releaseListOutput(result, json) {
  if (json) return printJson(result);
  out(formatReleaseTable(result.releases));
  if (result.source === 'snapshot') process.stderr.write(`${dim('note: filtered API unavailable; results assembled from public snapshot feeds')}\n`);
}

async function cmdLatest(client, values) {
  const result = await client.listReleases({
    company: values.company,
    product: values.product,
    category: values.category,
    timeframe: values.timeframe,
    tag: values.tag,
    prereleases: values.prereleases,
    limit: values.limit,
    offset: values.offset
  });
  releaseListOutput(result, values.json);
}

async function cmdSearch(client, values, positional) {
  const query = positional.join(' ').trim();
  if (!query) throw new SinoSignalApiError(0, 'Usage: sinosignal search <query> [--limit N] [--json]');
  const result = await client.searchReleases(query, {
    company: values.company,
    product: values.product,
    category: values.category,
    timeframe: values.timeframe,
    limit: values.limit,
    offset: values.offset
  });
  releaseListOutput(result, values.json);
}

async function cmdLabs(client, values) {
  const result = await client.listCompanies();
  if (values.json) return printJson(result);
  out(formatCompanies(result.companies));
}

async function cmdProducts(client, values) {
  const result = await client.listProducts({ company: values.company });
  if (values.json) return printJson(result);
  out(formatProducts(result.products));
}

async function cmdRelease(client, values, positional) {
  if (!positional[0]) throw new SinoSignalApiError(0, 'Usage: sinosignal release <id|url> [--json]');
  const result = await client.getRelease(positional[0]);
  if (values.json) return printJson(result);
  out(formatReleaseDetail(result.release));
}

function cmdAuth(values, positional) {
  const sub = positional[0];
  if (sub === 'set') {
    const key = positional[1];
    if (!key) throw new SinoSignalApiError(0, 'Usage: sinosignal auth set <key>');
    const p = saveApiKey(key);
    if (values.json) return printJson({ ok: true, path: p });
    out(`Saved API key to ${p}`);
    return;
  }
  if (sub === 'status' || sub === undefined) {
    const source = apiKeySource();
    const key = resolveApiKey();
    const info = {
      configured: source !== 'none',
      source,
      key: key ? maskApiKey(key) : null,
      credentials_path: credentialsPath(),
      api_url: process.env.SINOSIGNAL_API_URL || 'https://sinosignal.dev'
    };
    if (values.json) return printJson(info);
    if (source === 'none') out('No API key configured. Public endpoints work anonymously; save a key with: sinosignal auth set <key>');
    else out(`API key ${info.key} (from ${source === 'env' ? 'SINOSIGNAL_API_KEY' : info.credentials_path})`);
    return;
  }
  if (sub === 'clear') {
    const removed = clearApiKey();
    if (values.json) return printJson({ ok: true, removed });
    out(removed ? 'Removed saved API key.' : 'No saved API key to remove.');
    if (process.env.SINOSIGNAL_API_KEY) out('Note: SINOSIGNAL_API_KEY is still set in the environment.');
    return;
  }
  throw new SinoSignalApiError(0, `Unknown auth subcommand "${sub}". Use: auth set <key> | auth status | auth clear`);
}

export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n\nRun "sinosignal --help" for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;

  if (values.version) { out(VERSION); return 0; }
  if (!command || command === 'help' || (values.help && !command)) { out(HELP); return 0; }
  if (values.help) { out(HELP); return 0; }

  try {
    if (command === 'auth') { cmdAuth(values, rest); return 0; }
    const client = new SinoSignalClient();
    switch (command) {
      case 'latest':
      case 'releases':
        await cmdLatest(client, values); return 0;
      case 'search':
        await cmdSearch(client, values, rest); return 0;
      case 'labs':
      case 'companies':
        await cmdLabs(client, values); return 0;
      case 'products':
        await cmdProducts(client, values); return 0;
      case 'release':
      case 'show':
        await cmdRelease(client, values, rest); return 0;
      default:
        process.stderr.write(`Error: Unknown command "${command}".\n\nRun "sinosignal --help" for usage.\n`);
        return 2;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (values.json) process.stderr.write(`${JSON.stringify({ ok: false, error: msg, status: err?.status ?? null })}\n`);
    else process.stderr.write(`Error: ${msg}\n`);
    return 1;
  }
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}
if (isDirectRun()) {
  process.exitCode = await main();
}
