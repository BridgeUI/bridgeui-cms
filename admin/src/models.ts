/**
 * ランタイムモデルストア（DESIGN.md §8）。
 *
 * モデル定義の正は Firestore（spaces/{spaceId}/apps/{appId}/models/*）。
 * このストアが一覧の取得・キャッシュ・保存・削除を担い、読んだドキュメントは
 * 必ず @portfolio-cms/schema の validateModelDef を通す。
 * auth.ts と同様のモジュールシングルトン composable。
 */

import { computed, readonly, ref } from 'vue'
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  setDoc
} from 'firebase/firestore'
import {
  findModel,
  validateModelDef,
  type ModelDef
} from '@portfolio-cms/schema'
import { db } from './firebase'
import { currentContext, currentContextKey } from './space'

export interface ModelRecord {
  /** Firestore ドキュメント ID（uid とは別の自動生成 ID） */
  docId: string
  def: ModelDef
}

const records = ref<ModelRecord[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
/** validateModelDef を通らなかったドキュメントの警告（一覧からは除外される） */
const warnings = ref<string[]>([])

let inflight: Promise<void> | null = null
/** どのスペース/App のモデルを読み込んだか（切替時に読み直す） */
let loadedKey = ''

async function modelsCollection() {
  const { spaceId, appId } = await currentContext()
  return collection(db, 'spaces', spaceId, 'apps', appId, 'models')
}

async function doLoad(): Promise<void> {
  const key = currentContextKey()
  loading.value = true
  error.value = ''
  try {
    const snap = await getDocs(await modelsCollection())
    const next: ModelRecord[] = []
    const warn: string[] = []
    for (const d of snap.docs) {
      const result = validateModelDef(d.data())
      if (result.ok) {
        next.push({ docId: d.id, def: result.value })
      } else {
        warn.push(
          `モデル定義 ${d.id} が不正なため一覧から除外しました: ${result.errors.join(' / ')}`
        )
      }
    }
    next.sort((a, b) => a.def.uid.localeCompare(b.def.uid))
    records.value = next
    warnings.value = warn
    loaded.value = true
    loadedKey = key
  } catch (e) {
    records.value = []
    loaded.value = false
    error.value = e instanceof Error ? e.message : 'モデル定義の読み込みに失敗しました'
  } finally {
    loading.value = false
  }
}

/**
 * 一覧を（未取得なら）取得する。並行呼び出しは1リクエストに合流する。
 * スペース/App が切り替わっていた場合は読み直す。
 */
function ensureLoaded(): Promise<void> {
  if (loaded.value && loadedKey === currentContextKey()) return Promise.resolve()
  return reload()
}

/** 一覧を再取得する。 */
function reload(): Promise<void> {
  if (!inflight) {
    inflight = doLoad().finally(() => {
      inflight = null
    })
  }
  return inflight
}

/**
 * モデル定義を保存する。
 * - docId 省略時は新規作成（uid の App 内一意を検査し、自動生成 ID のドキュメントを作る）
 * - 保存前に validateModelDef を通し、不正ならエラーを投げる
 */
async function saveModel(input: unknown, docId?: string): Promise<ModelRecord> {
  const result = validateModelDef(input)
  if (!result.ok) {
    throw new Error(result.errors.join('\n'))
  }
  const col = await modelsCollection()

  let ref
  if (docId) {
    ref = doc(col, docId)
  } else {
    const uid = result.value.uid
    const dup = records.value.find((r) => r.def.uid === uid)
    if (dup) {
      throw new Error(`モデル uid "${uid}" は既に使われています`)
    }
    ref = doc(col)
  }

  await setDoc(ref, result.value)

  const record: ModelRecord = { docId: ref.id, def: result.value }
  const rest = records.value.filter((r) => r.docId !== ref.id)
  records.value = [...rest, record].sort((a, b) => a.def.uid.localeCompare(b.def.uid))
  return record
}

/** モデル定義ドキュメントを削除する（コンテンツ件数の確認は呼び出し側で行うこと）。 */
async function deleteModel(docId: string): Promise<void> {
  const col = await modelsCollection()
  await deleteDoc(doc(col, docId))
  records.value = records.value.filter((r) => r.docId !== docId)
}

/** モデルのコンテンツ件数を数える（破壊的変更ブロック・削除可否の判定用）。 */
async function countContents(modelUid: string): Promise<number> {
  const { spaceId, appId } = await currentContext()
  const col = collection(
    db,
    'spaces',
    spaceId,
    'apps',
    appId,
    'contents',
    modelUid,
    'items'
  )
  const snap = await getCountFromServer(col)
  return snap.data().count
}

export function useModels() {
  const models = computed<ModelDef[]>(() => records.value.map((r) => r.def))

  return {
    records,
    models,
    loading: readonly(loading),
    loaded: readonly(loaded),
    error: readonly(error),
    warnings: readonly(warnings),
    ensureLoaded,
    reload,
    /** uid でモデル定義を引く（一覧取得済みであること） */
    getModel: (uid: string): ModelDef | undefined => findModel(models.value, uid),
    getRecord: (uid: string): ModelRecord | undefined =>
      records.value.find((r) => r.def.uid === uid),
    saveModel,
    deleteModel,
    countContents
  }
}
