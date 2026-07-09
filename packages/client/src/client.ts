import { getModel, sortByOrder } from '@portfolio-cms/schema'
import { decodeDocument } from './decode'
import { ModelCache, resolveDepth } from './depth'
import { fetchDocument } from './rest'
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

/**
 * Creates a read-only, `newt-client-js`-API-compatible client backed by the
 * Firestore REST API v1 (public, unauthenticated reads).
 */
export function createClient(config: ClientConfig): Client {
  if (!config || !config.projectId) {
    throw new Error('createClient: "projectId" is required')
  }

  const scheme = config.ssl === false ? 'http' : 'https'
  const host = config.host ?? 'firestore.googleapis.com'
  const baseUrl = `${scheme}://${host}/v1/projects/${config.projectId}/databases/(default)/documents`

  const getContents = async <T extends Content = Content>(
    params: GetContentsParams
  ): Promise<GetContentsResponse<T>> => {
    const { modelUid, query = {} } = params
    const cache = new ModelCache(baseUrl)

    const allItems = await cache.getAll(modelUid)
    const total = allItems.length

    const model = getModel(modelUid)
    const order = query.order ?? model?.defaultOrder ?? []
    const sorted = sortByOrder(allItems, order)

    const skip = query.skip ?? 0
    // Newt-compatible default: no artificial cap when `limit` is omitted —
    // return everything left after `skip`.
    const limit = query.limit ?? Math.max(total - skip, 0)
    const paginated = sorted.slice(skip, skip + limit)

    const depth = query.depth ?? 1
    const resolved = await resolveDepth(paginated, modelUid, depth, cache)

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
    const doc = await fetchDocument(baseUrl, modelUid, contentId)
    if (!doc) return null

    const item = decodeDocument(doc)
    const depth = query.depth ?? 1
    const cache = new ModelCache(baseUrl)
    const [resolved] = await resolveDepth([item], modelUid, depth, cache)

    return (resolved ?? item) as T
  }

  return { getContents, getFirstContent, getContent }
}
