/**
 * Thrown whenever a Firestore REST request returns a non-2xx status.
 * Carries the HTTP status and raw response body for debugging.
 */
export class FirestoreRequestError extends Error {
  readonly status: number
  readonly body: string
  readonly url?: string

  constructor(status: number, body: string, url?: string) {
    super(`Firestore request failed with status ${status}${url ? `: ${url}` : ''}`)
    this.name = 'FirestoreRequestError'
    this.status = status
    this.body = body
    this.url = url
  }
}
