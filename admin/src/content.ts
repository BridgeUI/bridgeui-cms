import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  type CollectionReference
} from 'firebase/firestore'
import { db } from './firebase'
import { currentContext } from './space'
import type { ContentSys } from '@portfolio-cms/schema'

export interface ContentItem {
  _id: string
  _sys: ContentSys
  [key: string]: unknown
}

/**
 * コンテンツは新レイアウト spaces/{spaceId}/apps/{appId}/contents/{modelUid}/items
 * に格納される（DESIGN.md §5。フィールドの格納形式は v0 と同一）。
 * スペース/App は現在のルート（space.ts の currentContext）から解決する。
 */
async function itemsCollection(modelUid: string): Promise<CollectionReference> {
  const { spaceId, appId } = await currentContext()
  return collection(
    db,
    'spaces',
    spaceId,
    'apps',
    appId,
    'contents',
    modelUid,
    'items'
  )
}

/** Fetch every item of a model. `_id` is taken from the document id. */
export async function fetchItems(modelUid: string): Promise<ContentItem[]> {
  const snap = await getDocs(await itemsCollection(modelUid))
  return snap.docs.map((d) => normalize(d.id, d.data()))
}

export async function fetchItem(
  modelUid: string,
  id: string
): Promise<ContentItem | null> {
  const d = await getDoc(doc(await itemsCollection(modelUid), id))
  if (!d.exists()) return null
  return normalize(d.id, d.data())
}

function normalize(id: string, data: Record<string, unknown>): ContentItem {
  const sys = (data._sys as ContentSys | undefined) ?? {
    createdAt: '',
    updatedAt: ''
  }
  return { ...data, _id: id, _sys: sys }
}

export interface SaveResult {
  id: string
}

/**
 * Create (id undefined/null) or update a content item.
 * `_sys.createdAt` is set on create, `_sys.updatedAt` on every save.
 */
export async function saveItem(
  modelUid: string,
  id: string | null,
  fields: Record<string, unknown>,
  existingCreatedAt?: string
): Promise<SaveResult> {
  const now = new Date().toISOString()
  const isNew = !id
  const col = await itemsCollection(modelUid)
  const ref = isNew ? doc(col) : doc(col, id as string)

  // Strip internal keys from the payload before writing.
  const payload: Record<string, unknown> = { ...fields }
  delete payload._id
  delete payload._sys

  payload._sys = {
    createdAt: isNew ? now : existingCreatedAt ?? now,
    updatedAt: now
  }

  await setDoc(ref, payload)
  return { id: ref.id }
}

export async function deleteItem(modelUid: string, id: string): Promise<void> {
  await deleteDoc(doc(await itemsCollection(modelUid), id))
}
