/**
 * Minimal Firestore REST API v1 client.
 *
 * Zero runtime dependencies: uses the platform-global `fetch`/`URL`
 * (Node 18+ or any modern browser). No Firebase Admin/Client SDK involved —
 * reads rely on `firestore.rules` allowing public, unauthenticated reads
 * under `contents/{model}/items/{id}`.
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
  /** Fully qualified document path, e.g. `projects/p/databases/(default)/documents/contents/work/items/abc`. */
  name: string
  fields?: Record<string, FirestoreValue>
  createTime?: string
  updateTime?: string
}

interface ListDocumentsResponse {
  documents?: FirestoreDocument[]
  nextPageToken?: string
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
 * Fetches every document in `contents/{modelUid}/items`, following
 * `nextPageToken` until exhausted.
 */
export async function fetchCollection(
  baseUrl: string,
  modelUid: string
): Promise<FirestoreDocument[]> {
  const documents: FirestoreDocument[] = []
  const collectionUrl = `${baseUrl}/contents/${encodeURIComponent(modelUid)}/items`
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
 * Fetches a single document by ID. Returns `null` if it does not exist
 * (Firestore REST returns HTTP 404 for missing documents).
 */
export async function fetchDocument(
  baseUrl: string,
  modelUid: string,
  contentId: string
): Promise<FirestoreDocument | null> {
  const url = `${baseUrl}/contents/${encodeURIComponent(modelUid)}/items/${encodeURIComponent(contentId)}`
  const res = await fetch(url)
  if (res.status === 404) return null
  if (!res.ok) {
    throw new FirestoreRequestError(res.status, await safeReadBody(res), url)
  }
  return (await res.json()) as FirestoreDocument
}
