/**
 * stdio MCP server construction: registers the read tools (always) and the
 * write tools (only when write credentials are configured). Tool definitions
 * and write flows live in core.ts, shared with the remote (Cloud Functions)
 * server; this file only wires them to a RestContentStore fixed to the
 * space/app from the environment.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { AuthManager } from './auth'
import type { Config } from './config'
import { registerModelTools, registerReadTools, registerWriteTools } from './core'
import { registerMediaTools } from './media'
import { RestContentStore } from './store'

export function buildServer(config: Config): McpServer {
  const auth = config.write ? new AuthManager(config.write) : null
  const store = new RestContentStore(config, auth)

  const server = new McpServer(
    { name: 'bridgeui-cms-mcp', version: '0.1.0' },
    {
      instructions:
        `Read${config.write ? ' and write' : ' (read-only)'} access to the ` +
        `BridgeUI CMS space "${config.spaceUid}", app "${config.appUid}". ` +
        'Call list_models first to learn the content models (their field uids, ' +
        'types, required flags and refList targets), then read with get_contents / ' +
        'get_content.' +
        (config.write
          ? ' Write with create_content / update_content / delete_content; fields ' +
            'are validated against the model definition before writing. Manage ' +
            'the models themselves with create_model / update_model / ' +
            'delete_model (owner only). Manage images with list_media / ' +
            'upload_media / update_media / delete_media, and reference them in ' +
            'content as { "mediaId": "<_id>", "altText"?: "..." }.'
          : ' list_media lists the space\'s image library.')
    }
  )

  // Space/app are fixed per process (env config), so every call uses the same
  // store and no extra tool arguments are added.
  registerReadTools(server, { getStore: async () => store })
  if (config.write) {
    registerWriteTools(server, { getStore: async () => store })
    registerModelTools(server, { getStore: async () => store })
  }
  registerMediaTools(server, {
    getReadStore: async () => store,
    getWriteStore: config.write ? async () => store : undefined
  })

  return server
}
