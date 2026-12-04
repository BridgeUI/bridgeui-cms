/**
 * Shared core between the stdio server (src/index.ts) and the remote Cloud
 * Functions server (functions/): tool definitions, the content-write flows
 * (validate -> _sys stamping -> write) and result shaping.
 *
 * The storage backend is abstracted behind ContentStore/WritableContentStore:
 *  - stdio uses RestContentStore (public REST reads + ID-token writes, rules
 *    enforce membership server-side)
 *  - the remote server uses an Admin SDK store whose write scope is fixed to
 *    the space resolved from an API token (Admin SDK bypasses rules, so the
 *    scoping is enforced in code)
 *
 * `extraSchema` lets each entry point prepend tool arguments: the stdio server
 * fixes space/app via env and adds none; the remote read-only endpoint adds
 * `spaceUid`/`appUid` (multi-tenant), the token endpoint adds `appUid` only
 * (the space is fixed by the token).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  validateContent,
  validateModelDef,
  validateModelUpdate,
  type FieldDef,
  type ModelDef
} from '@portfolio-cms/schema'
import { z, type ZodRawShape } from 'zod'
import {
  applyPathPatches,
  mediaErrorResult,
  resolveMediaRefs,
  type MediaItem,
  type PathPatch
} from './media'

// ---------------------------------------------------------------------------
// Store abstraction
// ---------------------------------------------------------------------------

export interface GetContentsArgs {
  modelUid: string
  order?: string[]
  depth?: number
  limit?: number
  skip?: number
}

export interface GetContentArgs {
  modelUid: string
  contentId: string
  depth?: number
}

/** Read access to one space/app's models and contents. */
export interface ContentStore {
  listModels(): Promise<ModelDef[]>
  getModel(modelUid: string): Promise<ModelDef | null>
  getContents(args: GetContentsArgs): Promise<unknown>
  getContent(args: GetContentArgs): Promise<unknown>
}

/** Read/write access. Writes must be authorized/scoped by the implementation. */
export interface WritableContentStore extends ContentStore {
  /** Decoded raw document (refList stays as ID arrays); null if absent. */
  getRawItem(modelUid: string, contentId: string): Promise<Record<string, unknown> | null>
  /** Full overwrite (or create) with plain-JS `fields`. */
  writeItem(modelUid: string, contentId: string, fields: Record<string, unknown>): Promise<void>
  deleteItem(modelUid: string, contentId: string): Promise<void>
  /** Media-library lookup used to expand `{ mediaId }` image references. */
  getMedia(mediaId: string): Promise<MediaItem | null>
}

/**
 * Read/write access to the model definitions of one space/app. Writes are
 * owner-only; the scoping/authorization is enforced by the implementation
 * (stdio: firestore.rules; remote: explicit owner check in code).
 *
 * spaceUid/appUid are passed on every call so the remote (multi-tenant) store
 * can resolve the target; the stdio store is fixed by env config and ignores
 * them.
 */
export interface ModelStore {
  /** uid でモデルを検索。見つからなければ null。docId は Firestore ドキュメントID */
  findModel(
    spaceUid: string,
    appUid: string,
    modelUid: string
  ): Promise<{ docId: string; model: ModelDef } | null>
  /** docId=null なら自動採番で新規作成、指定ありなら全上書き更新（setDoc 相当） */
  writeModel(
    spaceUid: string,
    appUid: string,
    docId: string | null,
    model: ModelDef
  ): Promise<void>
  deleteModel(spaceUid: string, appUid: string, docId: string): Promise<void>
  /** モデル uid に紐づくコンテンツ件数（削除ガード用） */
  countContents(spaceUid: string, appUid: string, modelUid: string): Promise<number>
}

// ---------------------------------------------------------------------------
// Result shaping
// ---------------------------------------------------------------------------

export function jsonResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }
}

export function errorResult(message: string, extra?: Record<string, unknown>) {
  return {
    isError: true,
    content: [
      { type: 'text' as const, text: JSON.stringify({ error: message, ...extra }, null, 2) }
    ]
  }
}

/** A terse, agent-friendly summary of a field definition. */
export function summarizeField(field: FieldDef): Record<string, unknown> {
  const summary: Record<string, unknown> = { uid: field.uid, type: field.type }
  if (field.required) summary.required = true
  if (field.model) summary.model = field.model
  if (field.options) summary.options = field.options
  summary.label = field.label
  if (field.type === 'objectList' && field.fields) {
    summary.fields = field.fields.map((sub) => ({
      uid: sub.uid,
      label: sub.label,
      type: sub.type,
      ...(sub.required ? { required: true } : {})
    }))
  }
  const valueShape = VALUE_SHAPES[field.type]
  if (valueShape) summary.value = valueShape
  return summary
}

const IMAGE_ASSET_SHAPE =
  '{ _id, src, fileName, fileType, width, height, altText } (a media object from list_media / upload_media)'

/** How a stored value of each field type looks (shown by list_models). */
const VALUE_SHAPES: Record<string, string> = {
  text: 'string',
  textarea: 'string',
  html: 'string (HTML)',
  number: 'number',
  boolean: 'boolean',
  date: 'string (ISO 8601)',
  select: 'string (one of options)',
  image:
    `${IMAGE_ASSET_SHAPE}. On write you may instead pass { mediaId, altText? }; ` +
    'the server expands it from the media library.',
  imageList:
    `array of ${IMAGE_ASSET_SHAPE}. On write each element may instead be ` +
    '{ mediaId, altText? }.',
  objectList: 'array of objects with the listed subfields',
  refList: 'string[] of content ids of `model`'
}

export function summarizeModel(model: ModelDef): Record<string, unknown> {
  return {
    uid: model.uid,
    label: model.label,
    titleField: model.titleField,
    defaultOrder: model.defaultOrder,
    fields: model.fields.map(summarizeField)
  }
}

// Firestore-style 20-char auto id (same alphabet the Firebase client uses).
const AUTO_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
export function generateAutoId(): string {
  let id = ''
  for (let i = 0; i < 20; i++) {
    id += AUTO_ID_ALPHABET[Math.floor(Math.random() * AUTO_ID_ALPHABET.length)]
  }
  return id
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

export interface ReadToolOptions {
  /** Extra leading tool arguments (e.g. spaceUid/appUid for the remote server). */
  extraSchema?: ZodRawShape
  /** Resolves the store for one call from the validated tool arguments. */
  getStore: (args: Record<string, unknown>) => Promise<ContentStore>
}

export interface WriteToolOptions {
  extraSchema?: ZodRawShape
  getStore: (args: Record<string, unknown>) => Promise<WritableContentStore>
}

export interface ModelToolsOptions {
  extraSchema?: ZodRawShape
  getStore: (args: Record<string, unknown>) => Promise<ModelStore>
}

export function registerReadTools(server: McpServer, options: ReadToolOptions): void {
  const extra = options.extraSchema ?? {}

  server.registerTool(
    'list_models',
    {
      title: 'List content models',
      description:
        'List the content models defined in this app: uid, label, titleField, ' +
        'defaultOrder, and a summary of each field (uid, type, required, refList ' +
        'target model, select options, objectList subfields). Call this first to ' +
        'learn what can be read/written.',
      inputSchema: { ...extra }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const models = await store.listModels()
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
        ...extra,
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
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const { modelUid, order, depth, limit, skip } = args as unknown as GetContentsArgs
        const result = await store.getContents({ modelUid, order, depth, limit, skip })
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
        ...extra,
        modelUid: z.string().describe('Model uid (see list_models)'),
        contentId: z.string().describe('Content document id'),
        depth: z.number().int().min(0).optional().describe('refList resolution depth (default 1)')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const { modelUid, contentId, depth } = args as unknown as GetContentArgs
        const item = await store.getContent({ modelUid, contentId, depth })
        return jsonResult(item)
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )
}

export function registerWriteTools(server: McpServer, options: WriteToolOptions): void {
  const extra = options.extraSchema ?? {}
  const nowIso = () => new Date().toISOString()

  server.registerTool(
    'create_content',
    {
      title: 'Create a content item',
      description:
        'Create a content item. `fields` is validated against the model ' +
        'definition (required fields, types, select options, refList = string[] ' +
        'of ids). image/imageList values may be media objects or ' +
        '{ "mediaId": "<id>", "altText"?: "..." } references, which are expanded ' +
        'from the media library (see list_media). `_sys.createdAt`/`updatedAt` ' +
        'are set automatically. Provide `contentId` to choose the id, otherwise ' +
        'one is generated.',
      inputSchema: {
        ...extra,
        modelUid: z.string().describe('Model uid (see list_models)'),
        fields: z
          .record(z.string(), z.any())
          .describe('Content fields keyed by field uid (omit _id/_sys)'),
        contentId: z.string().optional().describe('Optional explicit document id')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const modelUid = args.modelUid as string
        const fields = args.fields as Record<string, unknown>
        const contentId = args.contentId as string | undefined

        const model = await store.getModel(modelUid)
        if (!model) return errorResult(`Unknown model "${modelUid}"`)

        const payload: Record<string, unknown> = { ...fields }
        delete payload._id
        delete payload._sys
        await resolveMediaRefs(model, payload, (id) => store.getMedia(id))

        const validation = validateContent(model, payload)
        if (!validation.ok) {
          return errorResult('Content validation failed', { validationErrors: validation.errors })
        }

        const id = contentId && contentId.trim() !== '' ? contentId.trim() : generateAutoId()
        if (contentId) {
          const existing = await store.getRawItem(modelUid, id)
          if (existing) {
            return errorResult(
              `Content "${id}" already exists in model "${modelUid}". Use update_content to modify it.`
            )
          }
        }
        const now = nowIso()
        payload._sys = { createdAt: now, updatedAt: now }
        await store.writeItem(modelUid, id, payload)
        return jsonResult({ ok: true, modelUid, contentId: id, _sys: payload._sys })
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )

  server.registerTool(
    'update_content',
    {
      title: 'Update a content item',
      description:
        'Partially update a content item. `fields` replaces whole top-level ' +
        'fields; `patches` then edits inside them by path, e.g. ' +
        '{ "path": "gallery[0].altText", "value": "..." } or ' +
        '{ "path": "gallery[2]", "op": "remove" } (a path may also append at ' +
        'index = length). image/imageList values may be ' +
        '{ "mediaId": "<id>", "altText"?: "..." } references (expanded from the ' +
        'media library). The result is validated against the model, then ' +
        'written back in full. Fields not touched are preserved (including data ' +
        'left over from removed model fields). `_sys.updatedAt` is refreshed; ' +
        'createdAt is kept.',
      inputSchema: {
        ...extra,
        modelUid: z.string().describe('Model uid (see list_models)'),
        contentId: z.string().describe('Content document id'),
        fields: z
          .record(z.string(), z.any())
          .optional()
          .describe('Top-level fields to replace (keyed by field uid)'),
        patches: z
          .array(
            z.object({
              path: z.string().describe('e.g. "title", "image.altText", "gallery[0].altText"'),
              value: z.any().optional().describe('New value (for op "set")'),
              op: z.enum(['set', 'remove']).optional().describe('"set" (default) or "remove"')
            })
          )
          .optional()
          .describe('Path-level edits applied in order after `fields`')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const modelUid = args.modelUid as string
        const contentId = args.contentId as string
        const fields = (args.fields as Record<string, unknown> | undefined) ?? {}
        const patches = (args.patches as PathPatch[] | undefined) ?? []
        if (Object.keys(fields).length === 0 && patches.length === 0) {
          return errorResult('Provide `fields` and/or `patches`.')
        }

        const model = await store.getModel(modelUid)
        if (!model) return errorResult(`Unknown model "${modelUid}"`)

        const existing = await store.getRawItem(modelUid, contentId)
        if (!existing) return errorResult(`Content "${contentId}" not found in model "${modelUid}"`)

        const existingSys = existing._sys as { createdAt?: string } | undefined
        const patch: Record<string, unknown> = { ...fields }
        delete patch._id
        delete patch._sys

        // Deep-copy so path patches never mutate the fetched document.
        const merged: Record<string, unknown> = structuredClone({ ...existing, ...patch })
        delete merged._id
        delete merged._sys
        try {
          applyPathPatches(merged, patches)
        } catch (err) {
          return errorResult((err as Error).message, { code: 'invalid_patch' })
        }
        await resolveMediaRefs(model, merged, (id) => store.getMedia(id))

        const validation = validateContent(model, merged)
        if (!validation.ok) {
          return errorResult('Content validation failed', { validationErrors: validation.errors })
        }

        const now = nowIso()
        merged._sys = { createdAt: existingSys?.createdAt ?? now, updatedAt: now }
        await store.writeItem(modelUid, contentId, merged)
        return jsonResult({ ok: true, modelUid, contentId, _sys: merged._sys })
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )

  server.registerTool(
    'delete_content',
    {
      title: 'Delete a content item',
      description: 'Delete a content item by id. This is irreversible.',
      inputSchema: {
        ...extra,
        modelUid: z.string().describe('Model uid (see list_models)'),
        contentId: z.string().describe('Content document id')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const modelUid = args.modelUid as string
        const contentId = args.contentId as string
        await store.deleteItem(modelUid, contentId)
        return jsonResult({ ok: true, modelUid, contentId, deleted: true })
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )
}

// A field-type reference embedded in the model tool descriptions so an agent
// can build a correct ModelDef without a separate round-trip.
const FIELD_TYPE_GUIDE =
  'Field types: text (single line), textarea (multi-line plain), html, number, ' +
  'boolean, date (ISO 8601 string), select (needs string[] `options`), image, ' +
  'imageList, objectList (embedded object array; needs `fields` subfields — ' +
  'only text/textarea/number/boolean, nested one level), refList (needs `model` ' +
  '= target model uid; value is a string[] of content ids).'

const MODEL_SHAPE_GUIDE =
  'A ModelDef is { uid, label, titleField, defaultOrder, fields[], schemaVersion? }. ' +
  'uid must match ^[a-z][a-z0-9-]*$ and be unique in the app. Each field is ' +
  '{ uid, label, type, required?, options?, fields?, model? } (field uid matches ' +
  '^[a-z][a-zA-Z0-9_-]*$). `titleField` is the field uid shown as the row title; ' +
  'it must exist in `fields`. `defaultOrder` is a list of sort keys (a "-" prefix ' +
  'means descending), each referencing an existing field uid. ' +
  FIELD_TYPE_GUIDE

export function registerModelTools(server: McpServer, options: ModelToolsOptions): void {
  const extra = options.extraSchema ?? {}
  // spaceUid/appUid are only present when the entry point adds them via
  // extraSchema (the remote server); the stdio store ignores these.
  const scope = (args: Record<string, unknown>) => ({
    spaceUid: (args.spaceUid as string) ?? '',
    appUid: (args.appUid as string) ?? ''
  })

  server.registerTool(
    'create_model',
    {
      title: 'Create a content model',
      description:
        'Create a new content model (owner only). `model` is the full model ' +
        'definition, validated before writing; the uid must not already exist. ' +
        '`schemaVersion` defaults to 1 if omitted. ' +
        MODEL_SHAPE_GUIDE,
      inputSchema: {
        ...extra,
        model: z
          .record(z.string(), z.unknown())
          .describe('Full model definition (uid, label, titleField, defaultOrder, fields, schemaVersion?)')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const { spaceUid, appUid } = scope(args)
        const model = { ...(args.model as Record<string, unknown>) }

        const validation = validateModelDef(model)
        if (!validation.ok) {
          return errorResult('Model validation failed', { validationErrors: validation.errors })
        }
        const def = validation.value

        const existing = await store.findModel(spaceUid, appUid, def.uid)
        if (existing) {
          return errorResult(
            `Model "${def.uid}" already exists. Use update_model to modify it.`
          )
        }

        if (def.schemaVersion === undefined) def.schemaVersion = 1

        await store.writeModel(spaceUid, appUid, null, def)
        return jsonResult({ ok: true, modelUid: def.uid, model: summarizeModel(def) })
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )

  server.registerTool(
    'update_model',
    {
      title: 'Update a content model',
      description:
        'Replace an existing model definition in full (owner only). `model` is ' +
        'the complete new definition (not a patch). Immutable rules: the model ' +
        'uid cannot change, and a field uid that exists in both the old and new ' +
        'definition cannot change its type (same for objectList subfields). ' +
        'Adding/removing fields and changing label/required/options is allowed; ' +
        'data of removed fields stays in existing contents but is no longer shown. ' +
        'If `model.uid` is omitted it is filled from `modelUid`; if ' +
        '`schemaVersion` is omitted the previous value is kept. ' +
        MODEL_SHAPE_GUIDE,
      inputSchema: {
        ...extra,
        modelUid: z.string().describe('Model uid to update (see list_models)'),
        model: z
          .record(z.string(), z.unknown())
          .describe('Full replacement model definition (not a partial patch)')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const { spaceUid, appUid } = scope(args)
        const modelUid = args.modelUid as string
        const model = { ...(args.model as Record<string, unknown>) }

        const found = await store.findModel(spaceUid, appUid, modelUid)
        if (!found) return errorResult(`Unknown model "${modelUid}"`)

        if (model.uid === undefined) model.uid = modelUid
        if (model.schemaVersion === undefined) {
          model.schemaVersion = found.model.schemaVersion ?? 1
        }

        const validation = validateModelDef(model)
        if (!validation.ok) {
          return errorResult('Model validation failed', { validationErrors: validation.errors })
        }
        const next = validation.value

        const updateErrors = validateModelUpdate(found.model, next)
        if (updateErrors.length > 0) {
          return errorResult('Model update violates immutable constraints', {
            validationErrors: updateErrors
          })
        }

        // found.model comes from findModel's lenient parse (may be a broken
        // doc being repaired here), so `fields` is not guaranteed to be an
        // array — guard before deriving the removed-field list.
        const prevFields = Array.isArray(found.model.fields) ? found.model.fields : []
        const removedFields = prevFields
          .filter((f) => !next.fields.some((n) => n.uid === f.uid))
          .map((f) => f.uid)

        await store.writeModel(spaceUid, appUid, found.docId, next)

        const result: Record<string, unknown> = {
          ok: true,
          modelUid: next.uid,
          model: summarizeModel(next)
        }
        if (removedFields.length > 0) {
          result.removedFields = removedFields
          result.note =
            `削除されたフィールド (${removedFields.join(', ')}) の既存コンテンツのデータは ` +
            '残置されますが、今後は表示・検証されません。'
        }
        return jsonResult(result)
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )

  server.registerTool(
    'delete_model',
    {
      title: 'Delete a content model',
      description:
        'Delete a model definition (owner only). Refused while the model still ' +
        'has content items — delete them first with delete_content, then retry. ' +
        'This is irreversible.',
      inputSchema: {
        ...extra,
        modelUid: z.string().describe('Model uid to delete (see list_models)')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getStore(args)
        const { spaceUid, appUid } = scope(args)
        const modelUid = args.modelUid as string

        const found = await store.findModel(spaceUid, appUid, modelUid)
        if (!found) return errorResult(`Unknown model "${modelUid}"`)

        const count = await store.countContents(spaceUid, appUid, modelUid)
        if (count > 0) {
          return errorResult(
            `Model "${modelUid}" still has ${count} content item(s). ` +
              'Delete them first with delete_content, then retry.',
            { contentCount: count }
          )
        }

        await store.deleteModel(spaceUid, appUid, found.docId)
        return jsonResult({ ok: true, modelUid, deleted: true })
      } catch (err) {
        return errorResult((err as Error).message)
      }
    }
  )
}

// ---------------------------------------------------------------------------
// Convenience re-exports for consumers of the core subpath
// (`import { ... } from '@bridgeuidev/cms-mcp/core'`).
// ---------------------------------------------------------------------------

export { RestContentStore } from './store'
export type { Config, WriteConfig } from './config'
export { AuthManager } from './auth'
export {
  registerMediaTools,
  MediaError,
  downloadUrl,
  storagePathOf,
  toMediaItem,
  imageFieldsOf,
  valueReferencesMedia,
  type MediaItem,
  type MediaReadStore,
  type MediaReference,
  type MediaStore,
  type MediaUploadInput
} from './media'
