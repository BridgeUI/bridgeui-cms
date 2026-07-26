/**
 * Remote MCP endpoint for the BridgeUI CMS (DESIGN.md §10 Phase 3): a
 * Streamable-HTTP MCP server on Cloud Functions v2, plus a co-hosted OAuth 2.1
 * authorization server so claude.ai's "Connect" flow can log a user in and act
 * with that user's own CMS membership.
 *
 * Routing (function name: `mcp`, region asia-northeast1). Paths are shown in
 * their canonical Hosting form; the function also accepts the direct
 * cloudfunctions.net / emulator forms (see oauth.mcpPath):
 *   POST /mcp                 read-only tools; no auth (reads are public
 *                             anyway). spaceUid/appUid are TOOL ARGUMENTS.
 *   POST /mcp/t/{token}       read/write tools scoped to the space that issued
 *                             the space token (headless / automation).
 *   POST /mcp/user            OAuth-protected. Read tools are public;
 *                             write tools are authorized per call by the
 *                             logged-in user's membership (owner/editor).
 *   GET  /.well-known/oauth-protected-resource/mcp/user   RFC 9728
 *   GET  /.well-known/oauth-authorization-server          RFC 8414
 *   POST /oauth/register      RFC 7591 dynamic client registration
 *   GET  /oauth/authorize     login/consent page
 *   POST /oauth/approve       ID-token -> authorization code
 *   POST /oauth/token         code (PKCE) / refresh_token -> access token
 *
 * Statelessness: a fresh McpServer + StreamableHTTPServerTransport pair is
 * created per request (sessionIdGenerator: undefined). Security scoping for
 * writes is enforced in code because the Admin SDK bypasses firestore.rules.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  registerModelTools,
  registerReadTools,
  registerWriteTools,
  RestContentStore
} from '@bridgeuidev/cms-mcp/core'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { onRequest, type Request } from 'firebase-functions/v2/https'
import type { Response } from 'express'
import { z } from 'zod'
import {
  AdminContentStore,
  clientTransport,
  getMemberRole,
  resolveSpaceId,
  verifyToken,
  type TokenInfo
} from './store'
import {
  handleApprove,
  handleAuthServerMetadata,
  handleAuthorize,
  handleProtectedResourceMetadata,
  handleRegister,
  handleToken,
  mcpPath,
  sendUnauthorized,
  verifyBearer
} from './oauth'

initializeApp()
const db = getFirestore()

const WRITE_ROLES = ['owner', 'editor']
/** Model management (create_model/update_model/delete_model) is owner-only, unlike content writes. */
const MODEL_WRITE_ROLES = ['owner']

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
  const canManageModels = MODEL_WRITE_ROLES.includes(token.role)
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
          : '') +
        (canManageModels
          ? ' Your token has the owner role, so you can also manage models with ' +
            'create_model / update_model / delete_model.'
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
  if (canManageModels) registerModelTools(server, { extraSchema, getStore })
  return server
}

/**
 * OAuth-protected multi-tenant server for a logged-in user (`uid`). Reads are
 * public (RestContentStore). Writes resolve the space from `spaceUid` and are
 * allowed only when the user's `members/{uid}` role is owner/editor — enforced
 * per call, since a user may belong to several spaces.
 */
function buildUserServer(uid: string): McpServer {
  const server = new McpServer(
    { name: 'bridgeui-cms-mcp-remote', version: '0.1.0' },
    {
      instructions:
        'Read and write access to the BridgeUI CMS, acting as your logged-in ' +
        'account. Every tool takes `spaceUid` and `appUid` arguments. Reads are ' +
        'public; content writes require that you are an owner/editor member of ' +
        'the target space; model management (create_model / update_model / ' +
        'delete_model) requires that you are the space owner. Call list_models ' +
        'first to learn the content models.'
    }
  )
  const extraSchema = {
    spaceUid: z.string().describe('Space uid (from the admin "Settings & Integration" screen)'),
    appUid: z.string().describe('App uid within the space')
  }
  registerReadTools(server, {
    extraSchema,
    getStore: async (args) =>
      new RestContentStore({
        projectId: projectId(),
        spaceUid: args.spaceUid as string,
        appUid: args.appUid as string,
        ...clientTransport()
      })
  })
  registerWriteTools(server, {
    extraSchema,
    getStore: async (args) => {
      const spaceUid = args.spaceUid as string
      const appUid = args.appUid as string
      const spaceId = await resolveSpaceId(db, spaceUid)
      const role = await getMemberRole(db, spaceId, uid)
      if (!WRITE_ROLES.includes(role)) {
        throw new Error(
          `あなたはスペース "${spaceUid}" のメンバー（owner / editor）ではありません。` +
            ` / You are not an owner/editor member of space "${spaceUid}".`
        )
      }
      return new AdminContentStore({ db, projectId: projectId(), spaceId, spaceUid, appUid })
    }
  })
  registerModelTools(server, {
    extraSchema,
    getStore: async (args) => {
      const spaceUid = args.spaceUid as string
      const appUid = args.appUid as string
      const spaceId = await resolveSpaceId(db, spaceUid)
      const role = await getMemberRole(db, spaceId, uid)
      if (!MODEL_WRITE_ROLES.includes(role)) {
        throw new Error(
          `あなたはスペース "${spaceUid}" のオーナーではありません。モデル操作には owner 権限が必要です。` +
            ` / You are not the owner of space "${spaceUid}". Model management requires the owner role.`
        )
      }
      return new AdminContentStore({ db, projectId: projectId(), spaceId, spaceUid, appUid })
    }
  })
  return server
}

async function serveMcp(server: McpServer, req: Request, res: Response): Promise<void> {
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
}

export const mcp = onRequest(
  { region: 'asia-northeast1', cors: true, memory: '256MiB' },
  async (req, res) => {
    try {
      const path = mcpPath(req)

      // --- OAuth discovery + endpoints (GET/POST as noted) -------------------
      if (path === '/.well-known/oauth-authorization-server') {
        return handleAuthServerMetadata(req, res)
      }
      if (path.startsWith('/.well-known/oauth-protected-resource')) {
        return handleProtectedResourceMetadata(req, res)
      }
      if (path === '/oauth/register') return void (await handleRegister(db, req, res))
      if (path === '/oauth/authorize') return void (await handleAuthorize(db, req, res))
      if (path === '/oauth/approve') return void (await handleApprove(db, req, res))
      if (path === '/oauth/token') return void (await handleToken(db, req, res))

      // --- MCP JSON-RPC endpoints (POST only) --------------------------------
      if (req.method !== 'POST') {
        res.status(405).json({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed (stateless MCP endpoint, POST only)' },
          id: null
        })
        return
      }

      if (path === '/') {
        return void (await serveMcp(buildReadOnlyServer(), req, res))
      }

      if (path === '/user') {
        const uid = await verifyBearer(db, req.headers.authorization)
        if (!uid) {
          sendUnauthorized(req, res)
          return
        }
        return void (await serveMcp(buildUserServer(uid), req, res))
      }

      const match = path.match(/^\/t\/([A-Za-z0-9_-]+)$/)
      if (match) {
        const token = await verifyToken(db, match[1])
        if (!token) {
          res.status(401).json({ error: 'Invalid or revoked access token' })
          return
        }
        return void (await serveMcp(buildTokenServer(token), req, res))
      }

      res.status(404).json({
        error: 'Not found. Use POST /mcp, POST /mcp/user (OAuth), or POST /mcp/t/{token}.'
      })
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
