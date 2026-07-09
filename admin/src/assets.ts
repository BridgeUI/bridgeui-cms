/**
 * メディアライブラリ（DESIGN.md §5, §10 Phase 2）。
 *
 * - Storage 実体: spaces/{spaceId}/assets/{assetId}/{fileName}
 * - メタデータ: spaces/{spaceId}/assets/{assetId}（ImageAsset + path/createdAt）
 * - アセットはスペース内で共有・再利用される。コンテンツの image / imageList
 *   フィールドには ImageAsset オブジェクトがそのまま埋め込まれる（v0 と同一形式）ため、
 *   ライブラリで altText を編集しても既存コンテンツ内の埋め込み値は変わらない
 *   （以後の選択・アップロード時に反映される）
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  updateDoc
} from 'firebase/firestore'
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes
} from 'firebase/storage'
import type { ImageAsset } from '@portfolio-cms/schema'
import { db, storage } from './firebase'
import { currentSpaceUid, resolveSpaceId } from './space'

/** Firestore 上のアセットメタデータ（ImageAsset + 管理用の付加情報） */
export interface AssetDoc extends ImageAsset {
  /** Storage 上のオブジェクトパス（新規アップロード分のみ。旧アセットは src から導出） */
  path?: string
  createdAt?: string
}

/** src の URL から Storage オブジェクトパスを導出する（/o/{encodedPath}?...） */
export function storagePathFromSrc(src: string): string {
  const m = /\/o\/([^?]+)/.exec(src)
  if (!m) return ''
  try {
    return decodeURIComponent(m[1])
  } catch {
    return ''
  }
}

/** スペースのアセット一覧（新しい順。createdAt が無い旧アセットは後ろ） */
export async function fetchAssets(spaceUid: string): Promise<AssetDoc[]> {
  const spaceId = await resolveSpaceId(spaceUid)
  const snap = await getDocs(collection(db, 'spaces', spaceId, 'assets'))
  const list = snap.docs.map((d) => ({ ...(d.data() as AssetDoc), _id: d.id }))
  list.sort(
    (a, b) =>
      (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
      (a.fileName ?? '').localeCompare(b.fileName ?? '')
  )
  return list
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
 * 画像を spaces/{spaceId}/assets/{assetId}/{fileName} へアップロードし、
 * メタデータを Firestore に書いて ImageAsset を返す。
 * spaceUid 省略時は現在のルートのスペースを使う。
 */
export async function uploadImage(
  file: File,
  spaceUid: string = currentSpaceUid.value
): Promise<ImageAsset> {
  if (!spaceUid) throw new Error('スペースが選択されていません')
  const spaceId = await resolveSpaceId(spaceUid)
  const assetId = crypto.randomUUID()
  const fileName = file.name.replace(/[/\\]/g, '_')
  const path = `spaces/${spaceId}/assets/${assetId}/${fileName}`
  const { width, height } = await readImageSize(file)
  const ref = storageRef(storage, path)
  await uploadBytes(ref, file, { contentType: file.type })
  const src = await getDownloadURL(ref)
  const asset: ImageAsset = {
    _id: assetId,
    src,
    fileName,
    fileType: file.type,
    width,
    height,
    altText: ''
  }

  // メタデータ（ImageAsset そのまま + path/createdAt）
  await setDoc(doc(db, 'spaces', spaceId, 'assets', assetId), {
    ...asset,
    path,
    createdAt: new Date().toISOString()
  })

  return asset
}

/** ライブラリ上の altText を更新する（既存コンテンツ内の埋め込み値は変えない） */
export async function updateAssetAlt(
  spaceUid: string,
  assetId: string,
  altText: string
): Promise<void> {
  const spaceId = await resolveSpaceId(spaceUid)
  await updateDoc(doc(db, 'spaces', spaceId, 'assets', assetId), { altText })
}

/**
 * アセットを削除する（Storage 実体 + メタデータ）。
 * 旧 v0 パス（assets/...）の実体は storage.rules で read-only のため
 * 削除できないことがある。その場合もメタデータは削除する。
 */
export async function deleteAsset(spaceUid: string, asset: AssetDoc): Promise<void> {
  const spaceId = await resolveSpaceId(spaceUid)
  const path = asset.path || storagePathFromSrc(asset.src)
  if (path) {
    try {
      await deleteObject(storageRef(storage, path))
    } catch (e) {
      // 旧パス（読み取り専用）や既に消えている場合はメタデータ削除のみ続行
      console.warn(`Storage 実体の削除に失敗しました (${path})`, e)
    }
  }
  await deleteDoc(doc(db, 'spaces', spaceId, 'assets', asset._id))
}

/** ImageAsset として最低限の形をしているか（ピッカー表示用） */
export function isDisplayableAsset(a: AssetDoc): boolean {
  return typeof a.src === 'string' && a.src !== ''
}
