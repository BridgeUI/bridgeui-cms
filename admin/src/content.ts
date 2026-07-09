import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc
} from 'firebase/firestore'
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL
} from 'firebase/storage'
import { db, storage } from './firebase'
import type { ContentSys, ImageAsset } from '@portfolio-cms/schema'

export interface ContentItem {
  _id: string
  _sys: ContentSys
  [key: string]: unknown
}

function itemsCollection(modelUid: string) {
  return collection(db, 'contents', modelUid, 'items')
}

/** Fetch every item of a model. `_id` is taken from the document id. */
export async function fetchItems(modelUid: string): Promise<ContentItem[]> {
  const snap = await getDocs(itemsCollection(modelUid))
  return snap.docs.map((d) => normalize(d.id, d.data()))
}

export async function fetchItem(
  modelUid: string,
  id: string
): Promise<ContentItem | null> {
  const d = await getDoc(doc(db, 'contents', modelUid, 'items', id))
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
  const ref = isNew
    ? doc(itemsCollection(modelUid))
    : doc(db, 'contents', modelUid, 'items', id as string)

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
  await deleteDoc(doc(db, 'contents', modelUid, 'items', id))
}

/** Read intrinsic dimensions of an image file in the browser. */
function readImageSize(
  file: File
): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) {
      resolve({ width: null, height: null })
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve({ width: img.naturalWidth, height: img.naturalHeight })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve({ width: null, height: null })
    }
    img.src = url
  })
}

/**
 * Upload a file to `assets/{uuid}/{fileName}` and return an ImageAsset.
 */
export async function uploadImage(file: File): Promise<ImageAsset> {
  const uuid = crypto.randomUUID()
  const path = `assets/${uuid}/${file.name}`
  const { width, height } = await readImageSize(file)
  const ref = storageRef(storage, path)
  await uploadBytes(ref, file, { contentType: file.type })
  const src = await getDownloadURL(ref)
  return {
    _id: uuid,
    src,
    fileName: file.name,
    fileType: file.type,
    width,
    height,
    altText: ''
  }
}
