# @sinosignal/mcp

MCP server (stdio, JSON-RPC 2.0) for [SinoSignal](https://sinosignal.dev). Gives AI agents such as Cursor, Claude Desktop, and Claude Code access to English release notes from Chinese AI labs.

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

Remote alternative (Pro/Team API key required): `https://sinosignal.dev/api/mcp` (Streamable HTTP). See the [repository README](../../README.md#remote-mcp-server-pro--team).

Tools: `list_companies`, `list_products`, `list_latest_releases`, `search_releases`, `get_release`.

Optional environment: `SINOSIGNAL_API_KEY`, `SINOSIGNAL_API_URL`. See the [repository README](../../README.md). MIT licensed.
