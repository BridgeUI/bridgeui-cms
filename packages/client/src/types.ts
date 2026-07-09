/**
 * Public type surface for `@portfolio-cms/client`.
 *
 * Mirrors the subset of `newt-client-js` used by the portfolio site so that
 * existing consumers (see Portfolio-v2/composables/newt/index.ts) can switch
 * import sources with minimal code changes.
 */

/** Options accepted by {@link createClient}. */
export interface ClientConfig {
  /** Firebase project ID. */
  projectId: string
  /**
   * Firestore REST API host.
   * Defaults to `firestore.googleapis.com`. Use `127.0.0.1:8080` (or similar)
   * to target the Firestore emulator.
   */
  host?: string
  /**
   * Whether to use `https`. Defaults to `true`.
   * Set to `false` when pointing at the (unencrypted) local emulator.
   */
  ssl?: boolean
}

/** `_sys` metadata attached to every content item. */
export interface ContentSys {
  createdAt: string
  updatedAt: string
}

/**
 * Base shape of a decoded content item.
 * Kept intentionally loose (`newt-client-js` compatible) — concrete field
 * types are supplied by the caller via the generic type parameter of
 * `getContents` / `getFirstContent` / `getContent`.
 */
export interface Content {
  _id: string
  _sys: ContentSys
  [key: string]: unknown
}

/** Query options accepted by `getContents` / `getFirstContent` / `getContent`. */
export interface GetContentsQuery {
  /** Sort keys, Newt-style (`-` prefix = descending). */
  order?: string[]
  /** How many levels of `refList` fields to resolve. Defaults to `1`. */
  depth?: number
  /** Max number of items to return (applied after sorting). */
  limit?: number
  /** Number of items to skip (applied after sorting). */
  skip?: number
  /** Unknown keys are accepted and ignored (Newt query compatibility). */
  [key: string]: unknown
}

export interface GetContentsParams {
  /** Accepted for `newt-client-js` API compatibility; ignored. */
  appUid?: string
  modelUid: string
  query?: GetContentsQuery
}

export interface GetContentParams {
  /** Accepted for `newt-client-js` API compatibility; ignored. */
  appUid?: string
  modelUid: string
  contentId: string
  /** Only `depth` is meaningful here; other keys are accepted and ignored. */
  query?: GetContentsQuery
}

export interface GetContentsResponse<T> {
  skip: number
  limit: number
  total: number
  items: T[]
}
