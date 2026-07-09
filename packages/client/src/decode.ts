/**
 * Decodes Firestore REST API v1 "Value" JSON into plain JS values, and
 * Firestore "Document" JSON into a flat `Content` object.
 */
import type { FirestoreDocument, FirestoreValue } from './rest'
import type { Content } from './types'

export function decodeValue(value: FirestoreValue): unknown {
  if ('nullValue' in value) return null
  if ('booleanValue' in value) return value.booleanValue
  // integerValue arrives as a string over the wire (e.g. "42").
  if ('integerValue' in value) return Number(value.integerValue)
  if ('doubleValue' in value) return value.doubleValue
  if ('stringValue' in value) return value.stringValue
  if ('timestampValue' in value) return value.timestampValue
  if ('bytesValue' in value) return value.bytesValue
  if ('referenceValue' in value) return value.referenceValue
  if ('geoPointValue' in value) return value.geoPointValue
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue)
  if ('mapValue' in value) return decodeFields(value.mapValue.fields ?? {})
  return null
}

export function decodeFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(fields)) {
    result[key] = decodeValue(fields[key])
  }
  return result
}

/** Extracts the trailing document-ID segment from a fully qualified Firestore document name. */
export function documentId(name: string): string {
  const segments = name.split('/')
  return segments[segments.length - 1] ?? ''
}

export function decodeDocument(doc: FirestoreDocument): Content {
  const fields = decodeFields(doc.fields ?? {})
  return { ...fields, _id: documentId(doc.name) } as unknown as Content
}
