/**
 * スペース/App の解決（DESIGN.md §5, §8）。
 *
 * Phase 1 は単一テナントのため spaceUid / appUid は定数。
 * Phase 2 でルートパラメータ（/:spaceUid/:appUid/...）化される前提で、
 * 「uid → ドキュメントID の解決」をこのモジュールに閉じ込めておく。
 * 他モジュールは resolveSpace() の返す SpaceContext だけに依存すること。
 */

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

/** Phase 1 の固定スペース（Phase 2 でルートパラメータ化） */
export const SPACE_UID = 'yuji'
/** Phase 1 の固定 App（Phase 2 でルートパラメータ化） */
export const APP_UID = 'profile'

export interface SpaceContext {
  spaceUid: string
  spaceId: string
  appUid: string
  appId: string
}

let cached: Promise<SpaceContext> | null = null

/**
 * spaceUid → spaceId、appUid → appId を解決する（結果はモジュール内でキャッシュ）。
 * 失敗した場合はキャッシュを破棄するので、再呼び出しでリトライできる。
 */
export function resolveSpace(): Promise<SpaceContext> {
  if (!cached) {
    cached = doResolve().catch((e) => {
      cached = null
      throw e
    })
  }
  return cached
}

async function doResolve(): Promise<SpaceContext> {
  const uidDoc = await getDoc(doc(db, 'spaceUids', SPACE_UID))
  const spaceId = uidDoc.exists() ? (uidDoc.data().spaceId as string) : ''
  if (!spaceId) {
    throw new Error(
      `スペース "${SPACE_UID}" が見つかりません（spaceUids/${SPACE_UID} が未作成です。scripts/seed-space.mjs を実行してください）`
    )
  }

  const appsSnap = await getDocs(
    query(
      collection(db, 'spaces', spaceId, 'apps'),
      where('uid', '==', APP_UID),
      limit(1)
    )
  )
  if (appsSnap.empty) {
    throw new Error(`スペース "${SPACE_UID}" に App "${APP_UID}" が見つかりません`)
  }

  return { spaceUid: SPACE_UID, spaceId, appUid: APP_UID, appId: appsSnap.docs[0].id }
}
