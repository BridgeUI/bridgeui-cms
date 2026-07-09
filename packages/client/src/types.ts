/**
 * Public type surface for `@bridgeuidev/cms-client`.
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
   * Space uid (Newt-style human-readable identifier, e.g. `'yuji'`).
   * Resolved once per client instance via the `spaceUids/{spaceUid}`
   * reservation document to the internal `spaceId` (DESIGN.md §5).
   *
   * Must be provided together with `appUid`. Omitting both is deprecated
   * (v0 compatibility) and falls back to `spaceUid: 'yuji', appUid: 'profile'`.
   */
  spaceUid?: string
  /**
   * App uid within the space (e.g. `'profile'`).
   * Resolved once per client instance by querying `spaces/{spaceId}/apps`
   * for `uid == appUid`.
   *
   * Must be provided together with `spaceUid`. Omitting both is deprecated
   * (v0 compatibility) and falls back to `spaceUid: 'yuji', appUid: 'profile'`.
   */
  appUid?: string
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
  /**
   * Accepted for `newt-client-js` call-site compatibility; ignored.
   * The app is fixed per client instance via `createClient({ appUid })`.
   */
  appUid?: string
  modelUid: string
  query?: GetContentsQuery
}

export interface GetContentParams {
  /**
   * Accepted for `newt-client-js` call-site compatibility; ignored.
   * The app is fixed per client instance via `createClient({ appUid })`.
   */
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
