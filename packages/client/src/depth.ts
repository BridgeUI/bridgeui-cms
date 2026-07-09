/**
 * `refList` reference resolution (Newt `query.depth` compatible).
 *
 * `refList` fields are stored in Firestore as plain arrays of content IDs.
 * `depth >= 1` replaces those ID arrays with the resolved content objects;
 * `depth >= 2` additionally resolves `refList` fields found one level deeper,
 * and so on.
 *
 * Model definitions are supplied by the caller (fetched at runtime from
 * `spaces/{spaceId}/apps/{appId}/models` — DESIGN.md §7); this module no
 * longer consults the hardcoded v0 schema.
 */
import { findModel, type ModelDef } from '@portfolio-cms/schema'
import type { Content } from './types'

/**
 * Fetches (and memoizes) whole-collection decodes for a single logical
 * client call, so that resolving the same target model more than once
 * (e.g. two different `refList` fields pointing at the same model, or
 * the same model referenced again while resolving a nested `depth`)
 * only hits the network once.
 *
 * The actual fetch (path layout, decoding) is injected by the client,
 * which knows where the app's contents live.
 */
export class ModelCache {
  private readonly fetchItems: (modelUid: string) => Promise<Content[]>
  private readonly pending = new Map<string, Promise<Content[]>>()

  constructor(fetchItems: (modelUid: string) => Promise<Content[]>) {
    this.fetchItems = fetchItems
  }

  getAll(modelUid: string): Promise<Content[]> {
    let promise = this.pending.get(modelUid)
    if (!promise) {
      promise = this.fetchItems(modelUid)
      this.pending.set(modelUid, promise)
    }
    return promise
  }
}

/**
 * Resolves `refList` fields on `items` (all belonging to `modelUid`) up to
 * `depth` levels deep, using `models` (the app's runtime model definitions)
 * to know which fields are `refList` and what they point at. Referenced IDs
 * that no longer exist are silently dropped (matches Newt's "soft delete
 * reference" behaviour).
 *
 * Returns new item objects; never mutates `items` or cached collections.
 */
export async function resolveDepth(
  items: Content[],
  modelUid: string,
  depth: number,
  cache: ModelCache,
  models: ModelDef[]
): Promise<Content[]> {
  if (depth < 1 || items.length === 0) return items

  const model = findModel(models, modelUid)
  if (!model) return items

  const refFields = model.fields.filter((field) => field.type === 'refList' && field.model)
  if (refFields.length === 0) return items

  // Pre-fetch (and cache) every distinct target model referenced by this model.
  const idMaps = new Map<string, Map<string, Content>>()
  for (const field of refFields) {
    const targetModelUid = field.model as string
    if (idMaps.has(targetModelUid)) continue
    const targetItems = await cache.getAll(targetModelUid)
    idMaps.set(targetModelUid, new Map(targetItems.map((item) => [item._id, item])))
  }

  const resolved: Content[] = []
  for (const item of items) {
    const clone: Content = { ...item }
    for (const field of refFields) {
      const raw = clone[field.uid]
      if (!Array.isArray(raw)) continue

      const targetModelUid = field.model as string
      const idMap = idMaps.get(targetModelUid)
      if (!idMap) continue

      let refItems = raw
        .filter((id): id is string => typeof id === 'string')
        .map((id) => idMap.get(id))
        .filter((value): value is Content => value !== undefined)

      if (depth >= 2) {
        refItems = await resolveDepth(refItems, targetModelUid, depth - 1, cache, models)
      }

      clone[field.uid] = refItems
    }
    resolved.push(clone)
  }
  return resolved
}
