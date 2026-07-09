/**
 * スペース一覧・作成・招待の受諾（DESIGN.md §6, §8-1, §12）。
 *
 * - 一覧: collectionGroup('members') を uid == 自分 で引き、親スペースを読む
 *   （rules 側は resource.data.uid == request.auth.uid の場合のみ read 許可）
 * - 作成: spaceUids 予約 + spaces 本体 + owner member を 1 バッチで書き、
 *   rules の getAfter() が三点セットの同時作成を強制する（DESIGN.md §12）
 * - 招待: collectionGroup('invites') を email == 自分 で引き、
 *   受諾は member 作成 + invite 削除の 1 バッチ
 */

import { computed, readonly, ref } from 'vue'
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore'
import { MODEL_UID_PATTERN } from '@portfolio-cms/schema'
import { auth } from './firebase'
import { db } from './firebase'
import { primeSpaceId } from './space'

export type SpaceRole = 'owner' | 'editor'

export interface SpaceListItem {
  spaceId: string
  uid: string
  name: string
  role: SpaceRole
}

export interface InviteItem {
  spaceId: string
  email: string
  role: SpaceRole
  spaceUid: string
  spaceName: string
  invitedBy: string | null
}

const spaces = ref<SpaceListItem[]>([])
const invites = ref<InviteItem[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')

let loadedForUid = ''
let inflight: Promise<void> | null = null

function requireUser() {
  const user = auth.currentUser
  if (!user) throw new Error('ログインしていません')
  return user
}

async function doLoad(): Promise<void> {
  const user = requireUser()
  loading.value = true
  error.value = ''
  try {
    // 自分の member ドキュメント → 親スペース
    const memberSnap = await getDocs(
      query(collectionGroup(db, 'members'), where('uid', '==', user.uid))
    )
    const items: SpaceListItem[] = []
    for (const m of memberSnap.docs) {
      const spaceRef = m.ref.parent.parent
      if (!spaceRef) continue
      const spaceDoc = await getDoc(spaceRef)
      if (!spaceDoc.exists()) continue
      const data = spaceDoc.data()
      items.push({
        spaceId: spaceRef.id,
        uid: (data.uid as string) ?? '',
        name: (data.name as string) ?? '',
        role: (m.data().role as SpaceRole) ?? 'editor'
      })
    }
    items.sort((a, b) => a.uid.localeCompare(b.uid))
    spaces.value = items

    // 自分宛の招待
    if (user.email) {
      const inviteSnap = await getDocs(
        query(
          collectionGroup(db, 'invites'),
          where('email', '==', user.email.toLowerCase())
        )
      )
      invites.value = inviteSnap.docs.flatMap((d) => {
        const spaceRef = d.ref.parent.parent
        if (!spaceRef) return []
        const data = d.data()
        return [
          {
            spaceId: spaceRef.id,
            email: (data.email as string) ?? d.id,
            role: (data.role as SpaceRole) ?? 'editor',
            spaceUid: (data.spaceUid as string) ?? '',
            spaceName: (data.spaceName as string) ?? '',
            invitedBy: (data.invitedBy as string | null) ?? null
          }
        ]
      })
    } else {
      invites.value = []
    }

    loaded.value = true
    loadedForUid = user.uid
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : 'スペース一覧の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

function reload(): Promise<void> {
  if (!inflight) {
    inflight = doLoad().finally(() => {
      inflight = null
    })
  }
  return inflight
}

/**
 * 一覧キャッシュを破棄する。member ドキュメントの自己修復（membership.ts）で
 * 新たに collectionGroup に載るスペースが増えた直後に呼び、次回 ensureLoaded で
 * 再取得させる（シード済みスペースを再読込なしで一覧へ出すため）。
 */
export function invalidateSpaces(): void {
  loaded.value = false
  loadedForUid = ''
}

function ensureLoaded(): Promise<void> {
  if (loaded.value && loadedForUid === auth.currentUser?.uid) {
    return Promise.resolve()
  }
  return reload()
}

/**
 * スペースを作成する。
 * spaceUids 予約 + spaces 本体 + owner member を 1 バッチで書く。
 * 一意性の最終防衛線は rules（予約 doc は create のみ許可）で、
 * ここでの事前チェックはフレンドリーなエラーメッセージのため。
 */
async function createSpace(uidInput: string, nameInput: string): Promise<SpaceListItem> {
  const user = requireUser()
  const uid = uidInput.trim()
  const name = nameInput.trim()
  if (!MODEL_UID_PATTERN.test(uid) || uid.length > 63) {
    throw new Error(
      'spaceUid は英小文字で始まる英小文字・数字・ハイフン（63文字以内）である必要があります'
    )
  }
  if (name === '') {
    throw new Error('スペース名を入力してください')
  }

  // 事前チェック（レースは rules が最終的に拒否する）
  const existing = await getDoc(doc(db, 'spaceUids', uid))
  if (existing.exists()) {
    throw new Error(`spaceUid "${uid}" は既に使われています`)
  }

  const spaceRef = doc(collection(db, 'spaces'))
  const batch = writeBatch(db)
  batch.set(doc(db, 'spaceUids', uid), { spaceId: spaceRef.id })
  batch.set(spaceRef, { uid, name, createdAt: new Date().toISOString() })
  batch.set(doc(db, 'spaces', spaceRef.id, 'members', user.uid), {
    uid: user.uid,
    role: 'owner',
    email: user.email ?? null,
    invitedBy: null
  })
  try {
    await batch.commit()
  } catch (e) {
    const code =
      typeof e === 'object' && e !== null && 'code' in e
        ? String((e as { code: unknown }).code)
        : ''
    if (code === 'permission-denied') {
      throw new Error(
        `スペースを作成できませんでした。spaceUid "${uid}" が直前に他のユーザーに使われた可能性があります`
      )
    }
    throw e
  }

  primeSpaceId(uid, spaceRef.id)
  const item: SpaceListItem = { spaceId: spaceRef.id, uid, name, role: 'owner' }
  spaces.value = [...spaces.value, item].sort((a, b) => a.uid.localeCompare(b.uid))
  return item
}

/**
 * スペース名を変更する（owner のみ。uid は rules レベルで変更不可）。
 * 一覧キャッシュも更新し、ヘッダー等の表示に即時反映させる。
 */
async function renameSpace(spaceId: string, nameInput: string): Promise<void> {
  const name = nameInput.trim()
  if (name === '') throw new Error('スペース名を入力してください')
  await updateDoc(doc(db, 'spaces', spaceId), { name })
  spaces.value = spaces.value.map((s) =>
    s.spaceId === spaceId ? { ...s, name } : s
  )
}

/** 招待を受諾する（member 作成 + invite 削除を 1 バッチで） */
async function acceptInvite(invite: InviteItem): Promise<void> {
  const user = requireUser()
  if (!user.email) throw new Error('メールアドレスのないアカウントでは受諾できません')
  const batch = writeBatch(db)
  batch.set(doc(db, 'spaces', invite.spaceId, 'members', user.uid), {
    uid: user.uid,
    role: invite.role,
    email: user.email,
    invitedBy: invite.invitedBy
  })
  batch.delete(doc(db, 'spaces', invite.spaceId, 'invites', invite.email))
  await batch.commit()
  invites.value = invites.value.filter((i) => i !== invite)
  await reload()
}

/** 招待を辞退する（invite 削除のみ） */
async function declineInvite(invite: InviteItem): Promise<void> {
  await deleteDoc(doc(db, 'spaces', invite.spaceId, 'invites', invite.email))
  invites.value = invites.value.filter((i) => i !== invite)
}

export function useSpaces() {
  return {
    spaces: readonly(spaces),
    invites: readonly(invites),
    loading: readonly(loading),
    loaded: readonly(loaded),
    error: readonly(error),
    hasSpaces: computed(() => spaces.value.length > 0),
    ensureLoaded,
    reload,
    createSpace,
    renameSpace,
    acceptInvite,
    declineInvite,
    getSpace: (spaceUid: string): SpaceListItem | undefined =>
      spaces.value.find((s) => s.uid === spaceUid)
  }
}
