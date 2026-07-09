/**
 * Minimal Firestore REST API v1 client.
 *
 * Zero runtime dependencies: uses the platform-global `fetch`/`URL`
 * (Node 18+ or any modern browser). No Firebase Admin/Client SDK involved —
 * reads rely on `firestore.rules` allowing public, unauthenticated reads
 * under the content/model paths (DESIGN.md §6).
 */
import { FirestoreRequestError } from './errors'

/** A single Firestore field value, as encoded in the REST JSON representation. */
export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { bytesValue: string }
  | { referenceValue: string }
  | { geoPointValue: { latitude: number; longitude: number } }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }

export interface FirestoreDocument {
  /** Fully qualified document path, e.g. `projects/p/databases/(default)/documents/spaces/s/apps/a/contents/work/items/abc`. */
  name: string
  fields?: Record<string, FirestoreValue>
  createTime?: string
  updateTime?: string
}

interface ListDocumentsResponse {
  documents?: FirestoreDocument[]
  nextPageToken?: string
}

/** One element of a `:runQuery` response stream. */
interface RunQueryResult {
  document?: FirestoreDocument
  readTime?: string
  done?: boolean
}

const PAGE_SIZE = 300

async function safeReadBody(res: Response): Promise<string> {
  try {
    return await res.text()
  } catch {
    return ''
  }
}

/**
 * Fetches every document in the collection at `collectionPath` (relative to
 * `baseUrl`, e.g. `spaces/s1/apps/a1/contents/work/items`), following
 * `nextPageToken` until exhausted.
 */
export async function fetchCollection(
  baseUrl: string,
  collectionPath: string
): Promise<FirestoreDocument[]> {
  const documents: FirestoreDocument[] = []
  const collectionUrl = `${baseUrl}/${collectionPath}`
  let pageToken: string | undefined

  do {
    const url = new URL(collectionUrl)
    url.searchParams.set('pageSize', String(PAGE_SIZE))
    if (pageToken) url.searchParams.set('pageToken', pageToken)

    const res = await fetch(url.toString())
    if (!res.ok) {
      throw new FirestoreRequestError(res.status, await safeReadBody(res), url.toString())
    }
    const json = (await res.json()) as ListDocumentsResponse
    if (json.documents) documents.push(...json.documents)
    pageToken = json.nextPageToken
  } while (pageToken)

  return documents
}

/**
 * Fetches a single document at `documentPath` (relative to `baseUrl`).
 * Returns `null` if it does not exist (Firestore REST returns HTTP 404
 * for missing documents).
 */
export async function fetchDocument(
  baseUrl: string,
  documentPath: string
): Promise<FirestoreDocument | null> {
  const url = `${baseUrl}/${documentPath}`
  const res = await fetch(url)
  if (res.status === 404) return null
  if (!res.ok) {
    throw new FirestoreRequestError(res.status, await safeReadBody(res), url)
  }
  return (await res.json()) as FirestoreDocument
}

/**
 * Runs a Firestore `structuredQuery` under `parentPath` (a document path
 * relative to `baseUrl`, or `null` for the database root) and returns the
 * matched documents.
 *
 * Used to resolve human-readable uids to document IDs (e.g. find the app
 * document under `spaces/{spaceId}/apps` where `uid == appUid`) without
 * listing the whole collection.
 */
export async function runQuery(
  baseUrl: string,
  parentPath: string | null,
  structuredQuery: Record<string, unknown>
): Promise<FirestoreDocument[]> {
  const url = parentPath ? `${baseUrl}/${parentPath}:runQuery` : `${baseUrl}:runQuery`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery })
  })
  if (!res.ok) {
    throw new FirestoreRequestError(res.status, await safeReadBody(res), url)
  }
  const results = (await res.json()) as RunQueryResult[]
  return results
    .filter((r): r is RunQueryResult & { document: FirestoreDocument } => r.document !== undefined)
    .map((r) => r.document)
}
