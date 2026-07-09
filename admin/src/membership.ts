/**
 * 現在のスペースにおける自分のメンバーシップ（role）の取得と自己修復。
 *
 * SpaceLayout がスペースに入るたびに load(spaceUid) を呼ぶ。
 * Phase 1 の seed が書いた member ドキュメントには uid フィールドがなく
 * collectionGroup ディスカバリに引っかからないため、読めた member doc に
 * uid が無ければ自分で merge 書き込みして修復する（rules は本人による
 * uid / email のみの更新を許可している。DESIGN.md §12）。
 */

import { readonly, ref } from 'vue'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { auth, db } from './firebase'
import { resolveSpaceId } from './space'
import { invalidateSpaces } from './spaces'

export type SpaceRole = 'owner' | 'editor'

const role = ref<SpaceRole | null>(null)
const loading = ref(false)
const loadedSpaceUid = ref('')

async function load(spaceUid: string): Promise<void> {
  const user = auth.currentUser
  loading.value = true
  try {
    role.value = null
    loadedSpaceUid.value = spaceUid
    if (!user) return
    const spaceId = await resolveSpaceId(spaceUid)
    const memberRef = doc(db, 'spaces', spaceId, 'members', user.uid)
    const snap = await getDoc(memberRef)
    if (!snap.exists()) return
    const data = snap.data()
    role.value = data.role === 'owner' ? 'owner' : 'editor'
    // 自己修復: uid フィールドが無い member doc（Phase 1 seed 由来）を補完し、
    // collectionGroup によるスペース一覧に出るようにする
    if (data.uid !== user.uid) {
      await setDoc(
        memberRef,
        { uid: user.uid, email: user.email ?? null },
        { merge: true }
      )
      // これで collectionGroup('members') に載るようになるので、
      // スペース一覧のキャッシュを破棄して次回再取得させる
      invalidateSpaces()
    }
  } catch {
    role.value = null
  } finally {
    loading.value = false
  }
}

export function useMembership() {
  return {
    role: readonly(role),
    loading: readonly(loading),
    loadedSpaceUid: readonly(loadedSpaceUid),
    load,
    isOwner: () => role.value === 'owner',
    canEdit: () => role.value === 'owner' || role.value === 'editor'
  }
}
