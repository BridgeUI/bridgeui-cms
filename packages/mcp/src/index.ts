/**
 * `cms-mcp` — stdio MCP server entry point.
 *
 * Reads configuration from environment variables (see config.ts), builds the
 * MCP server, and serves it over stdio. Everything logged must go to stderr:
 * stdout carries the JSON-RPC protocol.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { loadConfig } from './config'
import { buildServer } from './server'

async function main(): Promise<void> {
  const config = loadConfig()
  const server = buildServer(config)
  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error(
    `[cms-mcp] ready — space="${config.spaceUid}" app="${config.appUid}" ` +
      `mode=${config.write ? 'read/write' : 'read-only'}`
  )
}

main().catch((err) => {
  console.error('[cms-mcp] fatal:', err instanceof Error ? err.message : err)
  process.exit(1)
})
