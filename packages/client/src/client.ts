import {
  findModel,
  sortByOrder,
  validateModelDef,
  yujiProfileSeedModels,
  type ModelDef
} from '@portfolio-cms/schema'
import { decodeDocument, decodeFields, documentId } from './decode'
import { ModelCache, resolveDepth } from './depth'
import { fetchCollection, fetchDocument, runQuery } from './rest'
import type {
  ClientConfig,
  Content,
  GetContentParams,
  GetContentsParams,
  GetContentsResponse
} from './types'

export interface Client {
  getContents<T extends Content = Content>(
    params: GetContentsParams
  ): Promise<GetContentsResponse<T>>
  getFirstContent<T extends Content = Content>(params: GetContentsParams): Promise<T | null>
  getContent<T extends Content = Content>(params: GetContentParams): Promise<T | null>
}

/** v0-compat fallback identifiers (DESIGN.md §7, §11). */
const LEGACY_SPACE_UID = 'yuji'
const LEGACY_APP_UID = 'profile'

let warnedDeprecatedConfig = false

/**
 * Everything that has to be resolved (once per client instance) before
 * contents can be read: the app's runtime model definitions and where its
 * content collections live.
 */
interface ResolvedContext {
  /** Runtime model definitions (validated via `validateModelDef`). */
  models: ModelDef[]
  /** Firestore collection path (relative to the documents root) holding `modelUid` items. */
  itemsPath: (modelUid: string) => string
}

/**
 * Creates a read-only, `newt-client-js`-API-compatible client backed by the
 * Firestore REST API v1 (public, unauthenticated reads).
 *
 * Resolution flow (all cached on the client instance, so each step runs at
 * most once per instance):
 *
 *  1. `spaceUids/{spaceUid}` reservation doc → `spaceId`
 *  2. `spaces/{spaceId}/apps` where `uid == appUid` (structuredQuery) → `appId`
 *  3. `spaces/{spaceId}/apps/{appId}/models/*` → validated `ModelDef[]`
 *  4. contents are then read from
 *     `spaces/{spaceId}/apps/{appId}/contents/{modelUid}/items`
 *
 * Calling without `spaceUid`/`appUid` is deprecated: it falls back to
 * `yuji`/`profile`, and if that space/app cannot be resolved (environment not
 * yet migrated) it reads the v0 layout `contents/{modelUid}/items` using the
 * hardcoded seed models.
 */
export function createClient(config: ClientConfig): Client {
  if (!config || !config.projectId) {
    throw new Error('createClient: "projectId" is required')
  }

  const hasSpaceUid = typeof config.spaceUid === 'string' && config.spaceUid !== ''
  const hasAppUid = typeof config.appUid === 'string' && config.appUid !== ''
  if (hasSpaceUid !== hasAppUid) {
    throw new Error('createClient: "spaceUid" and "appUid" must be provided together')
  }

  const isLegacyConfig = !hasSpaceUid && !hasAppUid
  if (isLegacyConfig && !warnedDeprecatedConfig) {
    warnedDeprecatedConfig = true
    console.warn(
      '[@bridgeuidev/cms-client] createClient() without "spaceUid"/"appUid" is deprecated. ' +
        `Falling back to spaceUid: '${LEGACY_SPACE_UID}', appUid: '${LEGACY_APP_UID}'. ` +
        'Pass both options explicitly (DESIGN.md §7).'
    )
  }

  const spaceUid = hasSpaceUid ? (config.spaceUid as string) : LEGACY_SPACE_UID
  const appUid = hasAppUid ? (config.appUid as string) : LEGACY_APP_UID

  const scheme = config.ssl === false ? 'http' : 'https'
  const host = config.host ?? 'firestore.googleapis.com'
  const baseUrl = `${scheme}://${host}/v1/projects/${config.projectId}/databases/(default)/documents`

  /**
   * Resolves the new Firestore layout (DESIGN.md §5):
   * spaceUid → spaceId → appId → validated runtime models.
   */
  const resolveNewLayout = async (): Promise<ResolvedContext> => {
    // 1. spaceUid → spaceId (global-uniqueness reservation doc)
    const spaceUidDoc = await fetchDocument(baseUrl, `spaceUids/${encodeURIComponent(spaceUid)}`)
    if (!spaceUidDoc) {
      throw new Error(`createClient: space "${spaceUid}" not found (no spaceUids/${spaceUid} document)`)
    }
    const spaceId = decodeFields(spaceUidDoc.fields ?? {}).spaceId
    if (typeof spaceId !== 'string' || spaceId === '') {
      throw new Error(`createClient: spaceUids/${spaceUid} has no valid "spaceId" field`)
    }

    // 2. appUid → appId (structuredQuery over spaces/{spaceId}/apps)
    const appDocs = await runQuery(baseUrl, `spaces/${encodeURIComponent(spaceId)}`, {
      from: [{ collectionId: 'apps' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'uid' },
          op: 'EQUAL',
          value: { stringValue: appUid }
        }
      },
      limit: 1
    })
    if (appDocs.length === 0) {
      throw new Error(`createClient: app "${appUid}" not found in space "${spaceUid}"`)
    }
    const appId = documentId(appDocs[0].name)

    // 3. runtime model definitions
    const appPath = `spaces/${encodeURIComponent(spaceId)}/apps/${encodeURIComponent(appId)}`
    const modelDocs = await fetchCollection(baseUrl, `${appPath}/models`)
    const models: ModelDef[] = []
    for (const doc of modelDocs) {
      const result = validateModelDef(decodeFields(doc.fields ?? {}))
      if (result.ok) {
        models.push(result.value)
      } else {
        console.warn(
          `[@bridgeuidev/cms-client] ignoring invalid model definition "${documentId(doc.name)}" ` +
            `in ${appPath}/models: ${result.errors.join(' / ')}`
        )
      }
    }

    return {
      models,
      itemsPath: (modelUid) => `${appPath}/contents/${encodeURIComponent(modelUid)}/items`
    }
  }

  const resolveContext = async (): Promise<ResolvedContext> => {
    if (!isLegacyConfig) return resolveNewLayout()

    // Deprecated v0-style call: try the migrated yuji/profile layout first;
    // if model definitions can't be obtained (environment not migrated yet),
    // read the v0 layout with the hardcoded seed models.
    try {
      const context = await resolveNewLayout()
      if (context.models.length > 0) return context
    } catch {
      // fall through to the legacy layout
    }
    return {
      models: yujiProfileSeedModels,
      itemsPath: (modelUid) => `contents/${encodeURIComponent(modelUid)}/items`
    }
  }

  // spaceUid → spaceId, appUid → appId and the model definitions are resolved
  // once per client instance and reused across calls. A failed resolution is
  // not cached, so transient errors don't poison the instance.
  let contextPromise: Promise<ResolvedContext> | null = null
  const getContext = (): Promise<ResolvedContext> => {
    if (!contextPromise) {
      contextPromise = resolveContext()
      contextPromise.catch(() => {
        contextPromise = null
      })
    }
    return contextPromise
  }

  const createModelCache = (context: ResolvedContext): ModelCache =>
    new ModelCache((modelUid) =>
      fetchCollection(baseUrl, context.itemsPath(modelUid)).then((docs) =>
        docs.map(decodeDocument)
      )
    )

  const getContents = async <T extends Content = Content>(
    params: GetContentsParams
  ): Promise<GetContentsResponse<T>> => {
    const { modelUid, query = {} } = params
    const context = await getContext()
    const cache = createModelCache(context)

    const allItems = await cache.getAll(modelUid)
    const total = allItems.length

    const model = findModel(context.models, modelUid)
    const order = query.order ?? model?.defaultOrder ?? []
    const sorted = sortByOrder(allItems, order)

    const skip = query.skip ?? 0
    // Newt-compatible default: no artificial cap when `limit` is omitted —
    // return everything left after `skip`.
    const limit = query.limit ?? Math.max(total - skip, 0)
    const paginated = sorted.slice(skip, skip + limit)

    const depth = query.depth ?? 1
    const resolved = await resolveDepth(paginated, modelUid, depth, cache, context.models)

    return {
      skip,
      limit,
      total,
      items: resolved as T[]
    }
  }

  const getFirstContent = async <T extends Content = Content>(
    params: GetContentsParams
  ): Promise<T | null> => {
    const response = await getContents<T>({
      ...params,
      query: { ...params.query, skip: 0, limit: 1 }
    })
    return response.items[0] ?? null
  }

  const getContent = async <T extends Content = Content>(
    params: GetContentParams
  ): Promise<T | null> => {
    const { modelUid, contentId, query = {} } = params
    const context = await getContext()
    const doc = await fetchDocument(
      baseUrl,
      `${context.itemsPath(modelUid)}/${encodeURIComponent(contentId)}`
    )
    if (!doc) return null

    const item = decodeDocument(doc)
    const depth = query.depth ?? 1
    const cache = createModelCache(context)
    const [resolved] = await resolveDepth([item], modelUid, depth, cache, context.models)

    return (resolved ?? item) as T
  }

  return { getContents, getFirstContent, getContent }
}
