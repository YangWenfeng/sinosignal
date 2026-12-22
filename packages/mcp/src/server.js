import { SinoSignalClient } from '@sinosignal/lib';

export const SERVER_NAME = 'sinosignal-mcp';
export const SERVER_VERSION = '0.1.0';
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

const INSTRUCTIONS = [
  'SinoSignal tracks English release notes from Chinese AI labs (DeepSeek, Alibaba/Qwen, Moonshot/Kimi, Z.ai/GLM, MiniMax, ByteDance/Seed, Tencent/Hunyuan, Xiaomi/MiMo, Kuaishou/Kling).',
  '',
  'Workflow:',
  '1. Call list_companies or list_products to discover lab and product slugs.',
  '2. Call list_latest_releases (optionally filtered by company/product) for recent releases.',
  '3. Call search_releases for keyword search, and get_release with a numeric id for the full Markdown body.',
  '',
  'Slugs are lowercase kebab-case (e.g. "deepseek", "kimi-code", "qwen").'
].join('\n');

const slugProp = (desc) => ({ type: 'string', description: desc });
const limitProp = (desc) => ({ type: 'integer', minimum: 1, maximum: 100, description: desc });

export const TOOLS = [
  {
    name: 'list_companies',
    description: 'List all Chinese AI labs tracked by SinoSignal, with slug, name, website, and description.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'list_products',
    description: 'List tracked AI models, coding agents, and developer products on SinoSignal, optionally filtered by lab slug.',
    inputSchema: {
      type: 'object',
      properties: {
        company: slugProp('Optional lab slug filter (e.g. "deepseek", "alibaba", "moonshot", "zhipu", "minimax", "bytedance", "tencent", "xiaomi", "kuaishou").')
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'list_latest_releases',
    description: 'Fetch the latest published English release notes from SinoSignal, newest first, with optional lab, product, category, timeframe, and limit filters.',
    inputSchema: {
      type: 'object',
      properties: {
        company: slugProp('Optional lab slug (e.g. "deepseek", "alibaba", "moonshot").'),
        product: slugProp('Optional product slug (e.g. "qwen", "kimi-code", "minimax-code").'),
        category: slugProp('Optional product category: "model_family", "tool", "agent", or "app".'),
        timeframe: { type: 'string', enum: ['24h', '7d', '30d'], description: 'Only releases published within this window.' },
        include_prereleases: { type: 'boolean', description: 'Include canary/alpha/beta/nightly prereleases (default: false).' },
        limit: limitProp('Maximum number of releases to return (default: 20, max: 100).')
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'search_releases',
    description: 'Keyword search across SinoSignal English release titles and summaries, optionally scoped to a lab or product.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (e.g. "reasoning", "context window", "MCP", "agent").' },
        company: slugProp('Optional lab slug filter.'),
        product: slugProp('Optional product slug filter.'),
        limit: limitProp('Maximum number of matching releases to return (default: 15, max: 100).')
      },
      required: ['query'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'get_release',
    description: 'Retrieve full details, including the Markdown body and original source link, for one SinoSignal release by numeric id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: ['integer', 'string'], description: 'Numeric SinoSignal release id (e.g. 380), or a release URL such as https://sinosignal.dev/releases/380.' }
      },
      required: ['id'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  }
];

function textResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) };
}

function validateArgs(tool, args) {
  const schema = tool.inputSchema;
  const a = args ?? {};
  if (typeof a !== 'object' || Array.isArray(a)) return 'arguments must be an object';
  for (const req of schema.required ?? []) {
    if (a[req] === undefined || a[req] === null || a[req] === '') return `missing required argument "${req}"`;
  }
  for (const [k, v] of Object.entries(a)) {
    const p = schema.properties[k];
    if (!p) {
      if (schema.additionalProperties === false) return `unknown argument "${k}"`;
      continue;
    }
    if (v === undefined || v === null) continue;
    const types = Array.isArray(p.type) ? p.type : [p.type];
    const ok = types.some(t => (t === 'integer' ? Number.isInteger(Number(v)) && String(v).trim() !== '' : typeof v === t));
    if (!ok) return `argument "${k}" must be of type ${types.join(' or ')}`;
    if (p.enum && !p.enum.includes(v)) return `argument "${k}" must be one of ${p.enum.join(', ')}`;
  }
  return null;
}

export async function callTool(client, name, args = {}) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) return { error: { code: -32602, message: `Unknown tool: ${name}` } };
  const problem = validateArgs(tool, args);
  if (problem) return { error: { code: -32602, message: `Invalid params for ${name}: ${problem}` } };
  try {
    switch (name) {
      case 'list_companies':
        return { result: textResult(await client.listCompanies()) };
      case 'list_products':
        return { result: textResult(await client.listProducts({ company: args.company })) };
      case 'list_latest_releases':
        return { result: textResult(await client.listReleases({
          company: args.company,
          product: args.product,
          category: args.category,
          timeframe: args.timeframe,
          prereleases: args.include_prereleases,
          limit: args.limit
        })) };
      case 'search_releases':
        return { result: textResult(await client.searchReleases(args.query, {
          company: args.company,
          product: args.product,
          limit: args.limit
        })) };
      case 'get_release':
        return { result: textResult(await client.getRelease(args.id)) };
      default:
        return { error: { code: -32602, message: `Unknown tool: ${name}` } };
    }
  } catch (err) {
    return { result: textResult({ ok: false, error: err?.message ?? String(err), status: err?.status ?? null }, true) };
  }
}

/**
 * Handle one JSON-RPC message. Returns a response object, or null for notifications.
 * @param {any} msg
 * @param {SinoSignalClient} client
 */
export async function handleMessage(msg, client) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: (msg && !Array.isArray(msg) && msg.id !== undefined) ? msg.id : null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const isNotification = msg.id === undefined;
  const id = msg.id ?? null;
  const ok = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
  const fail = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

  switch (msg.method) {
    case 'initialize': {
      const requested = msg.params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
      return ok({
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/roots/list_changed':
      return null;
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = msg.params?.name;
      if (typeof name !== 'string' || !name) return fail(-32602, 'Invalid params: missing tool name');
      const r = await callTool(client, name, msg.params?.arguments ?? {});
      if (r.error) return fail(r.error.code, r.error.message);
      return ok(r.result);
    }
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/**
 * Run the stdio transport: newline-delimited JSON-RPC 2.0 on stdin/stdout.
 * Logs go to stderr only, so stdout stays a clean protocol channel.
 */
export function runStdioServer({ input = process.stdin, output = process.stdout, client = new SinoSignalClient() } = {}) {
  input.setEncoding('utf8');
  let buffer = '';
  let pending = 0;
  let ended = false;

  const send = (obj) => output.write(`${JSON.stringify(obj)}\n`);
  const maybeExit = () => { if (ended && pending === 0) process.exit(0); };

  const processLine = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    if (Array.isArray(msg)) {
      if (msg.length === 0) { send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }); return; }
      const responses = (await Promise.all(msg.map(m => handleMessage(m, client)))).filter(Boolean);
      if (responses.length) send(responses);
      return;
    }
    const res = await handleMessage(msg, client);
    if (res) send(res);
  };

  input.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      pending++;
      processLine(line).catch(err => {
        process.stderr.write(`sinosignal-mcp error: ${err?.message ?? err}\n`);
      }).finally(() => { pending--; maybeExit(); });
    }
  });
  input.on('end', () => {
    if (buffer.trim()) {
      pending++;
      processLine(buffer).finally(() => { pending--; buffer = ''; ended = true; maybeExit(); });
    } else {
      ended = true;
      maybeExit();
    }
  });
}
