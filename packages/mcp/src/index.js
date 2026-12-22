#!/usr/bin/env node
import { runStdioServer, SERVER_VERSION } from './server.js';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(`sinosignal-mcp — MCP server (stdio) for SinoSignal

Usage: sinosignal-mcp

Speaks JSON-RPC 2.0 over stdin/stdout. Configure it in your MCP client, e.g.:
  { "mcpServers": { "sinosignal": { "command": "npx", "args": ["-y", "@sinosignal/mcp"] } } }

Environment:
  SINOSIGNAL_API_KEY   Optional API key (or save one with: sinosignal auth set <key>)
  SINOSIGNAL_API_URL   API base URL (default: https://sinosignal.dev)
`);
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${SERVER_VERSION}\n`);
  process.exit(0);
}

runStdioServer();
