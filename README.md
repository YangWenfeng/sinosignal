# SinoSignal

Command-line and MCP access to [SinoSignal](https://sinosignal.dev), the English-language release tracker for Chinese AI labs and products (DeepSeek, Alibaba Qwen, Moonshot Kimi, Z.ai GLM, MiniMax, ByteDance Seed/Doubao, Tencent Hunyuan, Xiaomi MiMo, Kuaishou Kling). Read English release notes, changelogs, and model launches from your terminal, or give them to any AI agent as context.

This repository contains three packages:

| Package | What it is | Binary |
| ------- | ---------- | ------ |
| [`@sinosignal/cli`](packages/cli) | Command-line interface | `sinosignal` |
| [`@sinosignal/mcp`](packages/mcp) | MCP server (stdio) for Cursor, Claude Desktop, Claude Code, and other MCP clients | `sinosignal-mcp` |
| [`@sinosignal/lib`](packages/lib) | Shared API client, credential storage, and formatters (internal) | — |

The packages are plain Node.js ESM with **zero runtime dependencies** and require Node.js 20 or newer. They are not yet published to npm; run them from a clone of this repository.

## Install from source

```bash
git clone https://github.com/YangWenfeng/sinosignal.git
cd sinosignal
npm install
npm link --workspace @sinosignal/cli --workspace @sinosignal/mcp   # optional: puts sinosignal / sinosignal-mcp on PATH
```

Without linking, run the binaries directly:

```bash
node packages/cli/src/index.js latest
node packages/mcp/src/index.js
```

## API key (optional)

All endpoints used here are public and work anonymously. A SinoSignal Pro API key (created on your [account page](https://sinosignal.dev/account)) is sent as `Authorization: Bearer <key>` and unlocks higher limits once the API enforces them.

```bash
sinosignal auth set YOUR_SINOSIGNAL_API_KEY   # saved to ~/.sinosignal/credentials.json (mode 0600)
sinosignal auth status                        # shows a masked key and where it comes from
sinosignal auth clear
```

`SINOSIGNAL_API_KEY` in the environment takes precedence over the credentials file.

## CLI

```bash
sinosignal latest                              # latest releases across all labs
sinosignal latest --limit 10
sinosignal latest --company deepseek           # filter by lab slug
sinosignal latest --product kimi-code          # filter by product slug
sinosignal latest --timeframe 7d --category model_family
sinosignal latest --prereleases                # include canary/alpha/beta/nightly builds

sinosignal search "reasoning"                  # keyword search
sinosignal search "context window" --product qwen --json

sinosignal labs                                # list tracked labs (alias: companies)
sinosignal products                            # list tracked products
sinosignal products --company alibaba

sinosignal release 380                         # one release with its full Markdown body
sinosignal release https://sinosignal.dev/releases/380
```

Data commands print aligned tables by default and raw JSON with `--json`. Run `sinosignal --help` for all options.

Lab slugs: `deepseek`, `alibaba`, `moonshot`, `zhipu`, `minimax`, `bytedance`, `tencent`, `xiaomi`, `kuaishou`. Use `sinosignal products` to discover product slugs.

## MCP server

Add SinoSignal to any MCP client. Example for Claude Desktop (`claude_desktop_config.json`) or Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "sinosignal": {
      "command": "node",
      "args": ["/absolute/path/to/sinosignal/packages/mcp/src/index.js"]
    }
  }
}
```

Claude Code:

```bash
claude mcp add sinosignal -- node /absolute/path/to/sinosignal/packages/mcp/src/index.js
```

If you saved a key with `sinosignal auth set`, the server reads it from `~/.sinosignal/credentials.json`; otherwise you can pass `"env": { "SINOSIGNAL_API_KEY": "..." }`.

### Remote MCP server (Pro & Team)

SinoSignal also hosts a remote MCP server (Streamable HTTP, JSON-RPC 2.0) at `https://sinosignal.dev/api/mcp`. It requires a SinoSignal **Pro or Team** API key, sent as `Authorization: Bearer <key>` or `X-API-Key: <key>`; requests without a valid key get HTTP 401, and Free-plan keys get HTTP 403. Create a key on your [account page](https://sinosignal.dev/account).

Cursor, or any client with native remote MCP support (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "sinosignal": {
      "url": "https://sinosignal.dev/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_SINOSIGNAL_API_KEY" }
    }
  }
}
```

Claude Code:

```bash
claude mcp add --transport http sinosignal https://sinosignal.dev/api/mcp --header "Authorization: Bearer YOUR_SINOSIGNAL_API_KEY"
```

Claude Desktop (stdio-only clients) via the `mcp-remote` bridge (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "sinosignal": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://sinosignal.dev/api/mcp", "--header", "Authorization: Bearer ${SINOSIGNAL_API_KEY}"],
      "env": { "SINOSIGNAL_API_KEY": "YOUR_SINOSIGNAL_API_KEY" }
    }
  }
}
```

Quick check with curl:

```bash
curl -s -X POST https://sinosignal.dev/api/mcp \
  -H "Authorization: Bearer $SINOSIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_releases","arguments":{"company":"deepseek","limit":5}}}'
```

The remote server exposes `list_releases` (the stdio server's `list_latest_releases` is accepted as an alias), `get_release`, `search_releases` (argument `q`; `query` is also accepted), `list_companies`, and `list_products`. See [sinosignal.dev/docs/api](https://sinosignal.dev/docs/api).

### Tools

| Tool | Arguments | Description |
| ---- | --------- | ----------- |
| `list_companies` | — | List tracked Chinese AI labs with slug, name, website, and description. |
| `list_products` | `company?` | List tracked models, agents, and developer products, optionally filtered by lab slug. |
| `list_latest_releases` | `company?`, `product?`, `category?`, `timeframe?`, `include_prereleases?`, `limit?` | Latest published English release notes, newest first. |
| `search_releases` | `query`, `company?`, `product?`, `limit?` | Keyword search across release titles and summaries. |
| `get_release` | `id` | Full details for one release, including the Markdown body and original source link. |

## Endpoints used

All requests are `GET` requests to `https://sinosignal.dev`:

| Endpoint | Used by |
| -------- | ------- |
| `/api/v1/companies` | `labs`, `list_companies` |
| `/api/v1/products` | `products`, `list_products` (company filtering is applied client-side) |
| `/api/v1/releases` — filters `company`, `product`, `category`, `q`, `timeframe` (`24h`, `7d`, `30d`), `tag`, `prereleases`, `limit`, `offset` | `latest`, `list_latest_releases` |
| `/api/v1/releases/:id` | `release`, `get_release` |
| `/api/v1/search?q=...` — also accepts `company`, `product`, `category`, `timeframe`, `limit`, `offset` | `search`, `search_releases` |
| `/rss/latest.xml`, `/rss/company/:slug.xml`, `/rss/product/:slug.xml` | Snapshot fallback only |

### Snapshot fallback

When the filtered JSON API responds with a 5xx error (for example while sinosignal.dev is serving pre-rendered snapshots), the client transparently falls back to the unfiltered `/api/v1/releases` snapshot, the public RSS feeds, and the catalog endpoints, then applies filters, search, and limits locally. Results produced this way include `"source": "snapshot"` in JSON output, and the CLI prints a note on stderr. Fallback coverage is limited to the most recent items in those feeds (about 30 per lab or product feed), and RSS-derived items do not carry `version` or `source_url`. Disable the fallback with `SINOSIGNAL_SNAPSHOT_FALLBACK=0`.

## Configuration

| Variable | Purpose |
| -------- | ------- |
| `SINOSIGNAL_API_KEY` | API key, takes precedence over `~/.sinosignal/credentials.json`. |
| `SINOSIGNAL_API_URL` | API base URL (default `https://sinosignal.dev`). |
| `SINOSIGNAL_CONFIG_DIR` | Override the credentials directory (default `~/.sinosignal`). |
| `SINOSIGNAL_SNAPSHOT_FALLBACK` | Set to `0` to disable the snapshot/RSS fallback. |
| `NO_COLOR` | Disable colored terminal output. |

## Development

```bash
npm test        # unit tests (node:test) against local mock servers
npm run smoke   # live smoke test against https://sinosignal.dev
```

## Feedback

- Request a lab or product: [open a request](https://github.com/YangWenfeng/sinosignal/issues/new?template=request-lab.md)
- Report an incorrect or missing release: [report a correction](https://github.com/YangWenfeng/sinosignal/issues/new?template=report-correction.md)

## License

[MIT](LICENSE) © 2026 SinoSignal
