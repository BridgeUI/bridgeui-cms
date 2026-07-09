/**
 * インタープリタ: モデル定義（ModelDef）を解釈する純粋関数群。
 * admin（フォーム生成・一覧表示）と packages/client（並び替え・参照解決）の両方が使う。
 */

import type { ContentBase, FieldDef, ModelDef } from './types.js'

/** モデル定義の配列から uid でモデルを引く（Firestore から読んだランタイム配列用） */
export const findModel = (models: ModelDef[], uid: string): ModelDef | undefined =>
  models.find((m) => m.uid === uid)

/**
 * Sort items by Newt-style order keys (['-year', 'month'] etc.).
 * Missing values sort first (matches Newt behaviour for sparse fields).
 */
export const sortByOrder = <T extends Record<string, unknown>>(
  items: T[],
  order: string[]
): T[] => {
  if (!order.length) return [...items]
  return [...items].sort((a, b) => {
    for (const key of order) {
      const desc = key.startsWith('-')
      const field = desc ? key.slice(1) : key
      const av = a[field]
      const bv = b[field]
      if (av === bv) continue
      if (av === undefined || av === null || av === '') return desc ? 1 : -1
      if (bv === undefined || bv === null || bv === '') return desc ? -1 : 1
      const cmp = av < bv ? -1 : 1
      return desc ? -cmp : cmp
    }
    return 0
  })
}

/**
 * titleField の値をタイトル文字列として取り出す。
 * 文字列以外は String() で文字列化し、空（未設定・空白のみ）なら fallback を返す。
 * admin の一覧・参照選択 UI 用（fallback 既定値は '(無題)'）。
 */
export const getTitle = (
  model: ModelDef,
  item: Partial<ContentBase> & Record<string, unknown>,
  fallback = '(無題)'
): string => {
  const raw = item[model.titleField]
  const value = typeof raw === 'string' ? raw : raw == null ? '' : String(raw)
  return value.trim() === '' ? fallback : value
}

/**
 * フィールドタイプごとのデフォルト値（新規コンテンツフォームの初期値）。
 * コンテンツ格納形式（DESIGN.md §5）と対応:
 *  - number / image → null
 *  - boolean → false
 *  - imageList / objectList / refList → []
 *  - それ以外（text / textarea / html / date / select）→ ''
 */
export const defaultFieldValue = (field: FieldDef): unknown => {
  switch (field.type) {
    case 'number':
    case 'image':
      return null
    case 'boolean':
      return false
    case 'imageList':
    case 'objectList':
    case 'refList':
      return []
    default:
      return ''
  }
}

/** 新規コンテンツフォーム用に、全フィールドをデフォルト値で埋めたオブジェクトを生成する */
export const defaultContentValues = (model: ModelDef): Record<string, unknown> => {
  const values: Record<string, unknown> = {}
  for (const field of model.fields) values[field.uid] = defaultFieldValue(field)
  return values
}
