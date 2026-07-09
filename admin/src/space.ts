/**
 * スペース/App の解決（DESIGN.md §5, §8）。
 *
 * Phase 2 でルートパラメータ（/s/:spaceUid/a/:appUid/...）駆動になった。
 *  - resolveSpaceId / resolveSpace: uid → ドキュメントID の解決（キャッシュつき）
 *  - currentSpaceUid / currentAppUid: ルートガードが設定する「現在の」uid。
 *    models.ts / content.ts / assets.ts はこの現在値経由で解決する
 */

import { ref } from 'vue'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where
} from 'firebase/firestore'
import { db } from './firebase'

/** 旧 URL（Phase 1 の / 直下ルート）の互換リダイレクト先 */
export const LEGACY_SPACE_UID = 'yuji'
export const LEGACY_APP_UID = 'profile'

export interface SpaceContext {
  spaceUid: string
  spaceId: string
  appUid: string
  appId: string
}

// ---------------------------------------------------------------------------
// uid → ドキュメントID の解決（キャッシュつき。失敗時はキャッシュ破棄でリトライ可能）
// ---------------------------------------------------------------------------

const spaceIdCache = new Map<string, Promise<string>>()
const appIdCache = new Map<string, Promise<string>>()

export function resolveSpaceId(spaceUid: string): Promise<string> {
  let cached = spaceIdCache.get(spaceUid)
  if (!cached) {
    cached = (async () => {
      const uidDoc = await getDoc(doc(db, 'spaceUids', spaceUid))
      const spaceId = uidDoc.exists() ? (uidDoc.data().spaceId as string) : ''
      if (!spaceId) {
        throw new Error(`スペース "${spaceUid}" が見つかりません`)
      }
      return spaceId
    })().catch((e) => {
      spaceIdCache.delete(spaceUid)
      throw e
    })
    spaceIdCache.set(spaceUid, cached)
  }
  return cached
}

/** スペース作成直後などに解決結果を事前登録する */
export function primeSpaceId(spaceUid: string, spaceId: string): void {
  spaceIdCache.set(spaceUid, Promise.resolve(spaceId))
}

export function resolveAppId(spaceUid: string, appUid: string): Promise<string> {
  const key = `${spaceUid}/${appUid}`
  let cached = appIdCache.get(key)
  if (!cached) {
    cached = (async () => {
      const spaceId = await resolveSpaceId(spaceUid)
      const snap = await getDocs(
        query(
          collection(db, 'spaces', spaceId, 'apps'),
          where('uid', '==', appUid),
          limit(1)
        )
      )
      if (snap.empty) {
        throw new Error(`スペース "${spaceUid}" に App "${appUid}" が見つかりません`)
      }
      return snap.docs[0].id
    })().catch((e) => {
      appIdCache.delete(key)
      throw e
    })
    appIdCache.set(key, cached)
  }
  return cached
}

/** App 作成直後などに解決結果を事前登録する */
export function primeAppId(spaceUid: string, appUid: string, appId: string): void {
  appIdCache.set(`${spaceUid}/${appUid}`, Promise.resolve(appId))
}

export async function resolveSpace(
  spaceUid: string,
  appUid: string
): Promise<SpaceContext> {
  const [spaceId, appId] = await Promise.all([
    resolveSpaceId(spaceUid),
    resolveAppId(spaceUid, appUid)
  ])
  return { spaceUid, spaceId, appUid, appId }
}

// ---------------------------------------------------------------------------
// 現在のスペース/App（ルートガードが設定。router.ts 参照）
// ---------------------------------------------------------------------------

export const currentSpaceUid = ref('')
export const currentAppUid = ref('')

export function setCurrentSpaceApp(spaceUid: string, appUid: string): void {
  currentSpaceUid.value = spaceUid
  currentAppUid.value = appUid
}

/** models/contents のキャッシュキー（スペース/App が変わったら読み直す） */
export function currentContextKey(): string {
  return `${currentSpaceUid.value}/${currentAppUid.value}`
}

/** 現在のルートのスペース/App コンテキストを解決する */
export function currentContext(): Promise<SpaceContext> {
  if (!currentSpaceUid.value || !currentAppUid.value) {
    return Promise.reject(new Error('スペース / App が選択されていません'))
  }
  return resolveSpace(currentSpaceUid.value, currentAppUid.value)
}
