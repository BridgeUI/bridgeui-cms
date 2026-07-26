/**
 * Minimal Firestore REST API v1 access for the MCP server.
 *
 * Reads (uid resolution, model definitions, existing docs) are public. Writes
 * go through the `:commit` endpoint with an `Authorization: Bearer <idToken>`
 * header so that `firestore.rules` enforces membership (owner/editor). No
 * Firebase SDK is used — plain `fetch` against the REST API, mirroring
 * @bridgeuidev/cms-client's approach (DESIGN.md §6).
 */
import { validateModelDef, type ModelDef } from '@portfolio-cms/schema'
import type { AuthManager } from './auth'
import type { Config } from './config'
import { generateAutoId } from './core'

// ---------------------------------------------------------------------------
// Firestore REST "Value" JSON <-> plain JS
// ---------------------------------------------------------------------------

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }

export interface FirestoreDocument {
  name: string
  fields?: Record<string, FirestoreValue>
  createTime?: string
  updateTime?: string
}

function decodeValue(value: FirestoreValue): unknown {
  if ('nullValue' in value) return null
  if ('booleanValue' in value) return value.booleanValue
  if ('integerValue' in value) return Number(value.integerValue)
  if ('doubleValue' in value) return value.doubleValue
  if ('stringValue' in value) return value.stringValue
  if ('timestampValue' in value) return value.timestampValue
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue)
  if ('mapValue' in value) return decodeFields(value.mapValue.fields ?? {})
  return null
}

export function decodeFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(fields)) out[key] = decodeValue(fields[key])
  return out
}

/**
 * Encodes a plain JS value into a Firestore REST "Value". Dates are expected to
 * already be ISO strings (the content storage format keeps `date` fields as
 * strings — DESIGN.md §5), so no special Date handling is needed.
 * `undefined` values must be stripped by the caller (Firestore rejects them).
 */
export function encodeValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value }
  }
  if (typeof value === 'string') return { stringValue: value }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeValue) } }
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: encodeFields(value as Record<string, unknown>) } }
  }
  // Fallback (bigint/function/symbol): coerce to string.
  return { stringValue: String(value) }
}

export function encodeFields(data: Record<string, unknown>): Record<string, FirestoreValue> {
  const out: Record<string, FirestoreValue> = {}
  for (const key of Object.keys(data)) {
    if (data[key] === undefined) continue // Firestore rejects undefined
    out[key] = encodeValue(data[key])
  }
  return out
}

function documentId(name: string): string {
  const segments = name.split('/')
  return segments[segments.length - 1] ?? ''
}

// ---------------------------------------------------------------------------
// REST client
// ---------------------------------------------------------------------------

export class FirestoreRestError extends Error {
  readonly status: number
  readonly body: string
  constructor(status: number, body: string) {
    super(`Firestore REST request failed with status ${status}: ${body}`)
    this.name = 'FirestoreRestError'
    this.status = status
    this.body = body
  }
}

/**
 * Model writes are owner-only (firestore.rules `isOwner`). A permission-denied
 * (403) is remapped to a clear message; other errors pass through unchanged.
 */
function asOwnerError(err: unknown): Error {
  if (err instanceof FirestoreRestError && err.status === 403) {
    return new Error(
      'モデルの作成・更新・削除には owner 権限が必要です（権限が拒否されました）'
    )
  }
  return err instanceof Error ? err : new Error(String(err))
}

const PAGE_SIZE = 300

interface ResolvedContext {
  spaceId: string
  appId: string
  /** documents-root-relative collection path for a model's items. */
  itemsPath: (modelUid: string) => string
  /** documents-root-relative collection path for model definitions. */
  modelsPath: string
}

/**
 * Firestore access scoped to one space/app, resolving spaceUid -> spaceId ->
 * appId the same way @bridgeuidev/cms-client does internally (that resolution
 * is not part of the client's public surface, so it is re-implemented here).
 */
export class CmsRest {
  private readonly baseUrl: string
  private readonly config: Config
  private readonly auth: AuthManager | null
  private contextPromise: Promise<ResolvedContext> | null = null
  private modelsCache: ModelDef[] | null = null

  constructor(config: Config, auth: AuthManager | null) {
    this.config = config
    this.auth = auth
    const scheme = config.ssl === false ? 'http' : 'https'
    const host = config.host ?? 'firestore.googleapis.com'
    this.baseUrl = `${scheme}://${host}/v1/projects/${config.projectId}/databases/(default)/documents`
  }

  private async getDocument(path: string): Promise<FirestoreDocument | null> {
    const res = await fetch(`${this.baseUrl}/${path}`)
    if (res.status === 404) return null
    if (!res.ok) throw new FirestoreRestError(res.status, await res.text().catch(() => ''))
    return (await res.json()) as FirestoreDocument
  }

  private async listCollection(path: string): Promise<FirestoreDocument[]> {
    const docs: FirestoreDocument[] = []
    let pageToken: string | undefined
    do {
      const url = new URL(`${this.baseUrl}/${path}`)
      url.searchParams.set('pageSize', String(PAGE_SIZE))
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const res = await fetch(url.toString())
      if (!res.ok) throw new FirestoreRestError(res.status, await res.text().catch(() => ''))
      const json = (await res.json()) as { documents?: FirestoreDocument[]; nextPageToken?: string }
      if (json.documents) docs.push(...json.documents)
      pageToken = json.nextPageToken
    } while (pageToken)
    return docs
  }

  private async runQuery(
    parentPath: string,
    structuredQuery: Record<string, unknown>
  ): Promise<FirestoreDocument[]> {
    const res = await fetch(`${this.baseUrl}/${parentPath}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery })
    })
    if (!res.ok) throw new FirestoreRestError(res.status, await res.text().catch(() => ''))
    const results = (await res.json()) as { document?: FirestoreDocument }[]
    return results.filter((r) => r.document).map((r) => r.document as FirestoreDocument)
  }

  /** Resolves spaceUid -> spaceId -> appId (cached per instance). */
  async resolveContext(): Promise<ResolvedContext> {
    if (this.contextPromise) return this.contextPromise
    this.contextPromise = (async () => {
      const spaceUidDoc = await this.getDocument(
        `spaceUids/${encodeURIComponent(this.config.spaceUid)}`
      )
      if (!spaceUidDoc) {
        throw new Error(`Space "${this.config.spaceUid}" not found (no spaceUids document)`)
      }
      const spaceId = decodeFields(spaceUidDoc.fields ?? {}).spaceId
      if (typeof spaceId !== 'string' || spaceId === '') {
        throw new Error(`spaceUids/${this.config.spaceUid} has no valid "spaceId"`)
      }

      const appDocs = await this.runQuery(`spaces/${encodeURIComponent(spaceId)}`, {
        from: [{ collectionId: 'apps' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: this.config.appUid }
          }
        },
        limit: 1
      })
      if (appDocs.length === 0) {
        throw new Error(`App "${this.config.appUid}" not found in space "${this.config.spaceUid}"`)
      }
      const appId = documentId(appDocs[0].name)

      const appPath = `spaces/${encodeURIComponent(spaceId)}/apps/${encodeURIComponent(appId)}`
      return {
        spaceId,
        appId,
        modelsPath: `${appPath}/models`,
        itemsPath: (modelUid: string) =>
          `${appPath}/contents/${encodeURIComponent(modelUid)}/items`
      }
    })()
    this.contextPromise.catch(() => {
      this.contextPromise = null
    })
    return this.contextPromise
  }

  /** Fetches and validates all runtime model definitions (cached per instance). */
  async listModels(): Promise<ModelDef[]> {
    if (this.modelsCache) return this.modelsCache
    const ctx = await this.resolveContext()
    const docs = await this.listCollection(ctx.modelsPath)
    const models: ModelDef[] = []
    for (const doc of docs) {
      const result = validateModelDef(decodeFields(doc.fields ?? {}))
      if (result.ok) models.push(result.value)
      else {
        console.error(
          `[cms-mcp] skipping invalid model "${documentId(doc.name)}": ${result.errors.join(' / ')}`
        )
      }
    }
    this.modelsCache = models
    return models
  }

  async getModel(modelUid: string): Promise<ModelDef | null> {
    const models = await this.listModels()
    return models.find((m) => m.uid === modelUid) ?? null
  }

  /**
   * Finds a model definition document by uid, returning its Firestore document
   * id (models use auto-generated ids distinct from the uid). Reads the raw
   * collection so the id is available. Unlike `listModels`, this does NOT
   * validate the document against `validateModelDef` — update_model/delete_model
   * must be able to reach a broken model doc (to repair or remove it), and
   * create_model's uid-uniqueness check must see it too. The lenient result is
   * cast to `ModelDef`; callers that need a trustworthy shape (update_model)
   * re-validate via `validateModelDef`/`validateModelUpdate` before using it.
   */
  async findModelDoc(
    modelUid: string
  ): Promise<{ docId: string; model: ModelDef } | null> {
    const ctx = await this.resolveContext()
    const docs = await this.listCollection(ctx.modelsPath)
    for (const doc of docs) {
      const decoded = decodeFields(doc.fields ?? {})
      if (decoded.uid !== modelUid) continue
      return { docId: documentId(doc.name), model: decoded as unknown as ModelDef }
    }
    return null
  }

  /**
   * Fully overwrites (or, when docId is null, creates with an auto id) a model
   * definition document. Writes require owner rights (enforced by
   * firestore.rules); a 403 is surfaced as a clear owner-permission message.
   */
  async writeModel(docId: string | null, model: ModelDef): Promise<void> {
    const ctx = await this.resolveContext()
    const id = docId ?? generateAutoId()
    const name =
      `projects/${this.config.projectId}/databases/(default)/documents/` +
      `${ctx.modelsPath}/${encodeURIComponent(id)}`
    try {
      await this.commit([
        { update: { name, fields: encodeFields(model as unknown as Record<string, unknown>) } }
      ])
    } catch (err) {
      throw asOwnerError(err)
    }
    this.modelsCache = null // 定義が変わったのでキャッシュを破棄
  }

  async deleteModel(docId: string): Promise<void> {
    const ctx = await this.resolveContext()
    const name =
      `projects/${this.config.projectId}/databases/(default)/documents/` +
      `${ctx.modelsPath}/${encodeURIComponent(docId)}`
    try {
      await this.commit([{ delete: name }])
    } catch (err) {
      throw asOwnerError(err)
    }
    this.modelsCache = null
  }

  /** Counts a model's content items via the Firestore count aggregation. */
  async countContents(modelUid: string): Promise<number> {
    const ctx = await this.resolveContext()
    // itemsPath = .../contents/{modelUid}/items ; the aggregation parent is the
    // enclosing document (.../contents/{modelUid}).
    const parentPath = ctx.itemsPath(modelUid).replace(/\/items$/, '')
    const res = await fetch(`${this.baseUrl}/${parentPath}:runAggregationQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredAggregationQuery: {
          structuredQuery: { from: [{ collectionId: 'items' }] },
          aggregations: [{ alias: 'count', count: {} }]
        }
      })
    })
    if (!res.ok) throw new FirestoreRestError(res.status, await res.text().catch(() => ''))
    const results = (await res.json()) as {
      result?: { aggregateFields?: Record<string, FirestoreValue> }
    }[]
    const field = results.find((r) => r.result)?.result?.aggregateFields?.count
    if (field && 'integerValue' in field) return Number(field.integerValue)
    return 0
  }

  /** Reads a single content item as decoded JS (refList stays as ID arrays). Returns null if absent. */
  async getRawItem(modelUid: string, contentId: string): Promise<Record<string, unknown> | null> {
    const ctx = await this.resolveContext()
    const doc = await this.getDocument(
      `${ctx.itemsPath(modelUid)}/${encodeURIComponent(contentId)}`
    )
    if (!doc) return null
    return decodeFields(doc.fields ?? {})
  }

  private async commit(writes: Record<string, unknown>[]): Promise<void> {
    if (!this.auth) throw new Error('Write attempted without write configuration')
    const idToken = await this.auth.getIdToken()
    const res = await fetch(`${this.baseUrl}:commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ writes })
    })
    if (!res.ok) throw new FirestoreRestError(res.status, await res.text().catch(() => ''))
  }

  /** Fully overwrites (or creates) a document with `fields` (a decoded JS object). */
  async writeItem(
    modelUid: string,
    contentId: string,
    fields: Record<string, unknown>
  ): Promise<void> {
    const ctx = await this.resolveContext()
    const name =
      `projects/${this.config.projectId}/databases/(default)/documents/` +
      `${ctx.itemsPath(modelUid)}/${encodeURIComponent(contentId)}`
    await this.commit([{ update: { name, fields: encodeFields(fields) } }])
  }

  async deleteItem(modelUid: string, contentId: string): Promise<void> {
    const ctx = await this.resolveContext()
    const name =
      `projects/${this.config.projectId}/databases/(default)/documents/` +
      `${ctx.itemsPath(modelUid)}/${encodeURIComponent(contentId)}`
    await this.commit([{ delete: name }])
  }
}
