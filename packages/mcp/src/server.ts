/**
 * MCP server construction: registers the read tools (always) and the write
 * tools (only when write credentials are configured).
 */
import { createClient, type Client } from '@bridgeuidev/cms-client'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { validateContent, type FieldDef, type ModelDef } from '@portfolio-cms/schema'
import { z } from 'zod'
import { AuthManager } from './auth'
import type { Config } from './config'
import { CmsRest, generateAutoId } from './firestore'

/** Compact JSON as MCP text content. */
function jsonResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }
}

function errorResult(message: string, extra?: Record<string, unknown>) {
  return {
    isError: true,
    content: [
      { type: 'text' as const, text: JSON.stringify({ error: message, ...extra }, null, 2) }
    ]
  }
}

/** A terse, agent-friendly summary of a field definition. */
function summarizeField(field: FieldDef): Record<string, unknown> {
  const summary: Record<string, unknown> = { uid: field.uid, type: field.type }
  if (field.required) summary.required = true
  if (field.model) summary.model = field.model
  if (field.options) summary.options = field.options
  if (field.type === 'objectList' && field.fields) {
    summary.fields = field.fields.map((sub) => ({
      uid: sub.uid,
      type: sub.type,
      ...(sub.required ? { required: true } : {})
    }))
  }
  return summary
}

function summarizeModel(model: ModelDef): Record<string, unknown> {
  return {
    uid: model.uid,
    label: model.label,
    titleField: model.titleField,
    defaultOrder: model.defaultOrder,
    fields: model.fields.map(summarizeField)
  }
}

export function buildServer(config: Config): McpServer {
  const auth = config.write ? new AuthManager(config.write) : null
  const rest = new CmsRest(config, auth)

  // Read SDK (public, unauthenticated) — reused across calls.
  const client: Client = createClient({
    projectId: config.projectId,
    spaceUid: config.spaceUid,
    appUid: config.appUid,
    host: config.host,
    ssl: config.ssl
  })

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
            'are validated against the model definition before writing.'
          : '')
    }
  )

  // -------------------------------------------------------------------------
  // Read tools (always registered)
  // -------------------------------------------------------------------------

  server.registerTool(
    'list_models',
    {
      title: 'List content models',
      description:
        'List the content models defined in this app: uid, label, titleField, ' +
        'defaultOrder, and a summary of each field (uid, type, required, refList ' +
        'target model, select options, objectList subfields). Call this first to ' +
        'learn what can be read/written.',
      inputSchema: {}
    },
    async () => {
      try {
        const models = await rest.listModels()
        return jsonResult({ total: models.length, models: models.map(summarizeModel) })
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )

  server.registerTool(
    'get_contents',
    {
      title: 'Get contents',
      description:
        'List content items of a model. `order` overrides the model default sort ' +
        '(Newt-style keys, "-" prefix = descending). `depth` resolves refList ' +
        'fields into full objects (0 = leave as ID arrays, default 1). ' +
        'Returns { skip, limit, total, items }.',
      inputSchema: {
        modelUid: z.string().describe('Model uid (see list_models)'),
        order: z
          .array(z.string())
          .optional()
          .describe('Sort keys, "-" prefix = descending. Defaults to the model order.'),
        depth: z.number().int().min(0).optional().describe('refList resolution depth (default 1)'),
        limit: z.number().int().min(0).optional().describe('Max items to return (after sorting)'),
        skip: z.number().int().min(0).optional().describe('Items to skip (after sorting)')
      }
    },
    async ({ modelUid, order, depth, limit, skip }) => {
      try {
        const result = await client.getContents({
          modelUid,
          query: { order, depth, limit, skip }
        })
        return jsonResult(result)
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )

  server.registerTool(
    'get_content',
    {
      title: 'Get a single content item',
      description:
        'Fetch one content item by id. `depth` resolves refList fields into full ' +
        'objects (0 = leave as ID arrays, default 1). Returns the item or null.',
      inputSchema: {
        modelUid: z.string().describe('Model uid (see list_models)'),
        contentId: z.string().describe('Content document id'),
        depth: z.number().int().min(0).optional().describe('refList resolution depth (default 1)')
      }
    },
    async ({ modelUid, contentId, depth }) => {
      try {
        const item = await client.getContent({ modelUid, contentId, query: { depth } })
        return jsonResult(item)
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )

  // -------------------------------------------------------------------------
  // Write tools (only when write credentials are configured)
  // -------------------------------------------------------------------------

  if (config.write) {
    const nowIso = () => new Date().toISOString()

    server.registerTool(
      'create_content',
      {
        title: 'Create a content item',
        description:
          'Create a content item. `fields` is validated against the model ' +
          'definition (required fields, types, select options, refList = string[] ' +
          'of ids). `_sys.createdAt`/`updatedAt` are set automatically. Provide ' +
          '`contentId` to choose the id, otherwise one is generated.',
        inputSchema: {
          modelUid: z.string().describe('Model uid (see list_models)'),
          fields: z
            .record(z.string(), z.any())
            .describe('Content fields keyed by field uid (omit _id/_sys)'),
          contentId: z.string().optional().describe('Optional explicit document id')
        }
      },
      async ({ modelUid, fields, contentId }) => {
        try {
          const model = await rest.getModel(modelUid)
          if (!model) return errorResult(`Unknown model "${modelUid}"`)

          const payload: Record<string, unknown> = { ...fields }
          delete payload._id
          delete payload._sys

          const validation = validateContent(model, payload)
          if (!validation.ok) {
            return errorResult('Content validation failed', { validationErrors: validation.errors })
          }

          const id = contentId && contentId.trim() !== '' ? contentId.trim() : generateAutoId()
          if (contentId) {
            const existing = await rest.getRawItem(modelUid, id)
            if (existing) {
              return errorResult(
                `Content "${id}" already exists in model "${modelUid}". Use update_content to modify it.`
              )
            }
          }
          const now = nowIso()
          payload._sys = { createdAt: now, updatedAt: now }
          await rest.writeItem(modelUid, id, payload)
          return jsonResult({ ok: true, modelUid, contentId: id, _sys: payload._sys })
        } catch (err) {
          return errorResult((err as Error).message)
        }
      }
    )

    server.registerTool(
      'update_content',
      {
        title: 'Update a content item',
        description:
          'Partially update a content item: `fields` is merged over the existing ' +
          'document, the merged result is validated against the model, then written ' +
          'back in full. Fields not listed are preserved (including data left over ' +
          'from removed model fields). `_sys.updatedAt` is refreshed; createdAt is kept.',
        inputSchema: {
          modelUid: z.string().describe('Model uid (see list_models)'),
          contentId: z.string().describe('Content document id'),
          fields: z
            .record(z.string(), z.any())
            .describe('Partial fields to merge (keyed by field uid)')
        }
      },
      async ({ modelUid, contentId, fields }) => {
        try {
          const model = await rest.getModel(modelUid)
          if (!model) return errorResult(`Unknown model "${modelUid}"`)

          const existing = await rest.getRawItem(modelUid, contentId)
          if (!existing) return errorResult(`Content "${contentId}" not found in model "${modelUid}"`)

          const existingSys = existing._sys as { createdAt?: string } | undefined
          const patch: Record<string, unknown> = { ...fields }
          delete patch._id
          delete patch._sys

          const merged: Record<string, unknown> = { ...existing, ...patch }
          delete merged._id
          delete merged._sys

          const validation = validateContent(model, merged)
          if (!validation.ok) {
            return errorResult('Content validation failed', { validationErrors: validation.errors })
          }

          const now = nowIso()
          merged._sys = { createdAt: existingSys?.createdAt ?? now, updatedAt: now }
          await rest.writeItem(modelUid, contentId, merged)
          return jsonResult({ ok: true, modelUid, contentId, _sys: merged._sys })
        } catch (err) {
          return errorResult((err as Error).message)
        }
      }
    )

    server.registerTool(
      'delete_content',
      {
        title: 'Delete a content item',
        description: 'Delete a content item by id. This is irreversible.',
        inputSchema: {
          modelUid: z.string().describe('Model uid (see list_models)'),
          contentId: z.string().describe('Content document id')
        }
      },
      async ({ modelUid, contentId }) => {
        try {
          await rest.deleteItem(modelUid, contentId)
          return jsonResult({ ok: true, modelUid, contentId, deleted: true })
        } catch (err) {
          return errorResult((err as Error).message)
        }
      }
    )
  }

  return server
}
