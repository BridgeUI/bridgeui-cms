/**
 * Remote MCP endpoint for the BridgeUI CMS (DESIGN.md §10 Phase 3, partial
 * early implementation): a Streamable-HTTP MCP server on Cloud Functions v2,
 * connectable from claude.ai custom connectors (Settings > Connectors).
 *
 * Routing (function name: `mcp`, region asia-northeast1):
 *   POST /mcp              read-only tools; no auth (content reads are public
 *                          anyway). spaceUid/appUid are TOOL ARGUMENTS — this
 *                          endpoint is multi-tenant.
 *   POST /mcp/t/{token}    read/write tools scoped to the space that issued
 *                          the token (spaces/{spaceId}/apiKeys, sha256 hash).
 *                          The token travels in the URL path because claude.ai
 *                          custom connectors cannot set custom headers.
 *
 * Statelessness: a fresh McpServer + StreamableHTTPServerTransport pair is
 * created per request (sessionIdGenerator: undefined), so any instance can
 * serve any request. Cold starts are acceptable for this use case.
 *
 * Security model: the Admin SDK bypasses firestore.rules, so write scoping is
 * enforced here in code — the AdminContentStore is constructed only from a
 * verified token and only ever touches paths under that token's spaceId.
 * Content validation (validateContent) is the same shared core the stdio
 * server uses.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  registerReadTools,
  registerWriteTools,
  RestContentStore
} from '@bridgeuidev/cms-mcp/core'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { onRequest } from 'firebase-functions/v2/https'
import { z } from 'zod'
import { AdminContentStore, clientTransport, verifyToken, type TokenInfo } from './store'

initializeApp()
const db = getFirestore()

const WRITE_ROLES = ['owner', 'editor']

function projectId(): string {
  const id = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT
  if (!id) throw new Error('Project id not available in the runtime environment')
  return id
}

/** Read-only multi-tenant server: spaceUid/appUid arrive as tool arguments. */
function buildReadOnlyServer(): McpServer {
  const server = new McpServer(
    { name: 'bridgeui-cms-mcp-remote', version: '0.1.0' },
    {
      instructions:
        'Read-only access to a BridgeUI CMS instance. Every tool takes ' +
        '`spaceUid` and `appUid` arguments identifying the space/app to read ' +
        '(ask the user for them if unknown). Call list_models first to learn ' +
        'the content models, then read with get_contents / get_content.'
    }
  )
  registerReadTools(server, {
    extraSchema: {
      spaceUid: z.string().describe('Space uid (e.g. from the admin "Settings & Integration" screen)'),
      appUid: z.string().describe('App uid within the space')
    },
    getStore: async (args) =>
      new RestContentStore({
        projectId: projectId(),
        spaceUid: args.spaceUid as string,
        appUid: args.appUid as string,
        ...clientTransport()
      })
  })
  return server
}

/** Read/write server scoped to the token's space; appUid stays a tool argument. */
function buildTokenServer(token: TokenInfo): McpServer {
  const canWrite = WRITE_ROLES.includes(token.role)
  const server = new McpServer(
    { name: 'bridgeui-cms-mcp-remote', version: '0.1.0' },
    {
      instructions:
        `Read${canWrite ? ' and write' : ''} access to the BridgeUI CMS space ` +
        `"${token.spaceUid}" (fixed by your access token). Every tool takes an ` +
        '`appUid` argument selecting the app within this space. Call list_models ' +
        'first to learn the content models.' +
        (canWrite
          ? ' Write with create_content / update_content / delete_content; fields ' +
            'are validated against the model definition before writing.'
          : '')
    }
  )
  const extraSchema = {
    appUid: z.string().describe(`App uid within the "${token.spaceUid}" space`)
  }
  const getStore = async (args: Record<string, unknown>) =>
    new AdminContentStore({
      db,
      projectId: projectId(),
      spaceId: token.spaceId,
      spaceUid: token.spaceUid,
      appUid: args.appUid as string
    })
  registerReadTools(server, { extraSchema, getStore })
  if (canWrite) registerWriteTools(server, { extraSchema, getStore })
  return server
}

export const mcp = onRequest(
  { region: 'asia-northeast1', cors: true, memory: '256MiB' },
  async (req, res) => {
    try {
      if (req.method !== 'POST') {
        // Stateless transport: no SSE stream (GET) or session teardown (DELETE).
        res.status(405).json({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed (stateless MCP endpoint, POST only)' },
          id: null
        })
        return
      }

      const path = req.path.replace(/\/+$/, '') || '/'
      let server: McpServer
      if (path === '/' || path === '/mcp') {
        server = buildReadOnlyServer()
      } else {
        const match = path.match(/^(?:\/mcp)?\/t\/([A-Za-z0-9_-]+)$/)
        if (!match) {
          res.status(404).json({ error: 'Not found. Use POST /mcp or POST /mcp/t/{token}.' })
          return
        }
        const token = await verifyToken(db, match[1])
        if (!token) {
          res.status(401).json({ error: 'Invalid or revoked access token' })
          return
        }
        server = buildTokenServer(token)
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, // stateless
        enableJsonResponse: true // plain JSON responses (no SSE) — plays well with Functions
      })
      res.on('close', () => {
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } catch (err) {
      console.error('[mcp] request failed:', err)
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null
        })
      }
    }
  }
)
