/**
 * バリデータ: Firestore から読んだ生 JSON を ModelDef として検証する。
 *
 * DESIGN.md §6 の方針により、動的スキーマの検証は rules ではなく
 * クライアント（admin）で行う。エラーメッセージは admin UI に合わせて日本語。
 */

import type { FieldDef, FieldType, ModelDef } from './types.js'

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] }

/** モデル uid / App uid / スペース uid の形式（人間可読・URL セーフ） */
export const MODEL_UID_PATTERN = /^[a-z][a-z0-9-]*$/

/** フィールド uid の形式（Newt 互換の camelCase・snake_case を許容） */
export const FIELD_UID_PATTERN = /^[a-z][a-zA-Z0-9_-]*$/

export const FIELD_TYPES: readonly FieldType[] = [
  'text',
  'textarea',
  'html',
  'number',
  'boolean',
  'date',
  'select',
  'image',
  'imageList',
  'objectList',
  'refList'
]

/** objectList のサブフィールドに許可される型（DESIGN.md §12: ネストは1段のみ） */
export const OBJECT_LIST_SUBFIELD_TYPES: readonly FieldType[] = [
  'text',
  'textarea',
  'number',
  'boolean'
]

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isFieldType = (v: unknown): v is FieldType =>
  typeof v === 'string' && (FIELD_TYPES as readonly string[]).includes(v)

function validateFieldDef(
  input: unknown,
  path: string,
  errors: string[],
  { isSubfield }: { isSubfield: boolean }
): void {
  if (!isPlainObject(input)) {
    errors.push(`${path}: フィールド定義はオブジェクトである必要があります`)
    return
  }

  const { uid, label, type, required, options, fields, model } = input

  if (typeof uid !== 'string' || !FIELD_UID_PATTERN.test(uid)) {
    errors.push(
      `${path}.uid: フィールド uid は英小文字で始まる英数字・ハイフン（${FIELD_UID_PATTERN}）である必要があります`
    )
  }
  if (typeof label !== 'string' || label.trim() === '') {
    errors.push(`${path}.label: label は空でない文字列である必要があります`)
  }
  if (!isFieldType(type)) {
    errors.push(
      `${path}.type: 未知のフィールドタイプ ${JSON.stringify(type)} です（有効: ${FIELD_TYPES.join(', ')}）`
    )
    return
  }
  if (required !== undefined && typeof required !== 'boolean') {
    errors.push(`${path}.required: required は boolean である必要があります`)
  }

  if (isSubfield && !(OBJECT_LIST_SUBFIELD_TYPES as readonly string[]).includes(type)) {
    errors.push(
      `${path}.type: objectList のサブフィールドに使えるのは ${OBJECT_LIST_SUBFIELD_TYPES.join(
        ' / '
      )} のみです（"${type}" は不可）`
    )
  }

  // select: options 必須
  if (type === 'select') {
    if (
      !Array.isArray(options) ||
      options.length === 0 ||
      options.some((o) => typeof o !== 'string')
    ) {
      errors.push(
        `${path}.options: select フィールドには 1 件以上の文字列の options が必要です`
      )
    }
  } else if (options !== undefined) {
    errors.push(`${path}.options: options は select フィールドでのみ指定できます`)
  }

  // objectList: サブフィールド必須・ネスト1段のみ
  if (type === 'objectList') {
    if (!Array.isArray(fields) || fields.length === 0) {
      errors.push(
        `${path}.fields: objectList フィールドには 1 件以上のサブフィールド定義が必要です`
      )
    } else {
      const seen = new Set<string>()
      fields.forEach((sub, i) => {
        validateFieldDef(sub, `${path}.fields[${i}]`, errors, { isSubfield: true })
        if (isPlainObject(sub) && typeof sub.uid === 'string') {
          if (seen.has(sub.uid)) {
            errors.push(`${path}.fields[${i}].uid: サブフィールド uid "${sub.uid}" が重複しています`)
          }
          seen.add(sub.uid)
        }
      })
    }
  } else if (fields !== undefined) {
    errors.push(`${path}.fields: fields（サブフィールド）は objectList フィールドでのみ指定できます`)
  }

  // refList: model 必須
  if (type === 'refList') {
    if (typeof model !== 'string' || !MODEL_UID_PATTERN.test(model)) {
      errors.push(
        `${path}.model: refList フィールドには参照先の modelUid（${MODEL_UID_PATTERN}）が必要です`
      )
    }
  } else if (model !== undefined) {
    errors.push(`${path}.model: model（参照先）は refList フィールドでのみ指定できます`)
  }
}

/**
 * Firestore から読んだ生 JSON を ModelDef として検証する。
 *
 * 検証内容:
 *  - uid の形式（^[a-z][a-z0-9-]*$）
 *  - titleField が fields に存在すること
 *  - defaultOrder の各キーが fields に存在すること（'-' プレフィックス考慮）
 *  - type が語彙内であること
 *  - select は options 必須
 *  - objectList のサブフィールドは text/textarea/number/boolean のみ（ネスト1段）
 *  - refList は model 必須
 *  - フィールド uid の重複禁止
 */
export function validateModelDef(input: unknown): ValidationResult<ModelDef> {
  const errors: string[] = []

  if (!isPlainObject(input)) {
    return { ok: false, errors: ['モデル定義はオブジェクトである必要があります'] }
  }

  const { uid, label, titleField, defaultOrder, fields, schemaVersion } = input

  if (typeof uid !== 'string' || !MODEL_UID_PATTERN.test(uid)) {
    errors.push(
      `uid: モデル uid は英小文字で始まる英小文字・数字・ハイフン（${MODEL_UID_PATTERN}）である必要があります`
    )
  }
  if (typeof label !== 'string' || label.trim() === '') {
    errors.push('label: label は空でない文字列である必要があります')
  }
  if (schemaVersion !== undefined && typeof schemaVersion !== 'number') {
    errors.push('schemaVersion: schemaVersion は数値である必要があります')
  }

  const fieldUids = new Set<string>()
  if (!Array.isArray(fields) || fields.length === 0) {
    errors.push('fields: 1 件以上のフィールド定義が必要です')
  } else {
    fields.forEach((field, i) => {
      validateFieldDef(field, `fields[${i}]`, errors, { isSubfield: false })
      if (isPlainObject(field) && typeof field.uid === 'string') {
        if (fieldUids.has(field.uid)) {
          errors.push(`fields[${i}].uid: フィールド uid "${field.uid}" が重複しています`)
        }
        fieldUids.add(field.uid)
      }
    })
  }

  if (typeof titleField !== 'string' || titleField === '') {
    errors.push('titleField: titleField は必須です')
  } else if (fieldUids.size > 0 && !fieldUids.has(titleField)) {
    errors.push(`titleField: "${titleField}" というフィールドは fields に存在しません`)
  }

  if (!Array.isArray(defaultOrder) || defaultOrder.some((k) => typeof k !== 'string')) {
    errors.push('defaultOrder: defaultOrder は文字列の配列である必要があります')
  } else if (fieldUids.size > 0) {
    for (const key of defaultOrder) {
      const fieldUid = key.startsWith('-') ? key.slice(1) : key
      if (!fieldUids.has(fieldUid)) {
        errors.push(`defaultOrder: 並び替えキー "${key}" に対応するフィールドが fields に存在しません`)
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: input as unknown as ModelDef }
}

/**
 * モデル更新時の不変条件チェック。エラーメッセージ配列を返す（空 = OK）。
 *
 * 前提: next は `validateModelDef` を通過した正当な ModelDef。prev は
 * ModelStore.findModel が寛容パースで返す既存ドキュメントで、壊れている
 * （fields が配列でない等）可能性がある — その場合フィールド単位の不変
 * チェックは単に「対応するフィールドなし」として扱い、例外を投げない
 * （壊れたモデルも update_model で上書き修復できるようにするため）。
 *
 * 検証内容:
 *  - モデル uid は変更不可
 *  - prev / next の両方に存在するフィールド uid について type 変更不可
 *  - objectList のサブフィールドも同様に、両方に存在する uid の type 変更不可
 *
 * フィールドの追加・削除、label / required / options 等の変更は許可する
 * （削除されたフィールドの既存データは残置される。DESIGN.md §5）。
 */
export function validateModelUpdate(prev: ModelDef, next: ModelDef): string[] {
  const errors: string[] = []

  if (prev.uid !== next.uid) {
    errors.push(`uid: モデル uid は変更できません（"${prev.uid}" → "${next.uid}"）`)
  }

  const prevFields: FieldDef[] = Array.isArray(prev.fields) ? prev.fields : []
  const nextByUid = new Map(next.fields.map((f) => [f.uid, f]))
  for (const prevField of prevFields) {
    const nextField = nextByUid.get(prevField.uid)
    if (!nextField) continue // フィールド削除は許可

    if (prevField.type !== nextField.type) {
      errors.push(
        `fields.${prevField.uid}.type: フィールドの型は変更できません（"${prevField.type}" → "${nextField.type}"）`
      )
      continue
    }

    // objectList のサブフィールドも、両方に存在する uid の型を不変とする
    if (prevField.type === 'objectList' && nextField.type === 'objectList') {
      const nextSubByUid = new Map((nextField.fields ?? []).map((s) => [s.uid, s]))
      for (const prevSub of prevField.fields ?? []) {
        const nextSub = nextSubByUid.get(prevSub.uid)
        if (!nextSub) continue // サブフィールド削除は許可
        if (prevSub.type !== nextSub.type) {
          errors.push(
            `fields.${prevField.uid}.fields.${prevSub.uid}.type: サブフィールドの型は変更できません（"${prevSub.type}" → "${nextSub.type}"）`
          )
        }
      }
    }
  }

  return errors
}

const isEmptyValue = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)

const isImageAssetLike = (v: unknown): boolean =>
  isPlainObject(v) && typeof v.src === 'string' && typeof v.fileName === 'string'

function contentValueError(field: FieldDef, value: unknown, path: string): string | null {
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'html':
    case 'date':
      return typeof value === 'string'
        ? null
        : `${path}: 「${field.label}」は文字列である必要があります`
    case 'select':
      if (typeof value !== 'string') {
        return `${path}: 「${field.label}」は文字列である必要があります`
      }
      if (field.options && !field.options.includes(value)) {
        return `${path}: 「${field.label}」の値 "${value}" は選択肢（${field.options.join(', ')}）にありません`
      }
      return null
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${path}: 「${field.label}」は数値である必要があります`
    case 'boolean':
      return typeof value === 'boolean'
        ? null
        : `${path}: 「${field.label}」は真偽値である必要があります`
    case 'image':
      return isImageAssetLike(value)
        ? null
        : `${path}: 「${field.label}」は画像アセットである必要があります`
    case 'imageList':
      return Array.isArray(value) && value.every(isImageAssetLike)
        ? null
        : `${path}: 「${field.label}」は画像アセットの配列である必要があります`
    case 'refList':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? null
        : `${path}: 「${field.label}」は参照 ID（文字列）の配列である必要があります`
    case 'objectList':
      return Array.isArray(value) && value.every(isPlainObject)
        ? null
        : `${path}: 「${field.label}」はオブジェクトの配列である必要があります`
  }
}

/**
 * コンテンツ値をモデル定義に照らして検証する（required チェック + 型チェック）。
 *
 * - `_id` / `_sys` および fields に存在しないキーは検証対象外
 *   （フィールド削除後の残置データを許容する。DESIGN.md §5）
 * - 任意フィールドの空値（undefined / null / '' / []）は許容
 */
export function validateContent(
  model: ModelDef,
  data: unknown
): ValidationResult<Record<string, unknown>> {
  if (!isPlainObject(data)) {
    return { ok: false, errors: ['コンテンツはオブジェクトである必要があります'] }
  }

  const errors: string[] = []

  for (const field of model.fields) {
    const value = data[field.uid]

    if (isEmptyValue(value)) {
      if (field.required) errors.push(`${field.uid}: 「${field.label}」は必須です`)
      continue
    }

    const typeError = contentValueError(field, value, field.uid)
    if (typeError) {
      errors.push(typeError)
      continue
    }

    // objectList: サブフィールドを1段だけ検証
    if (field.type === 'objectList' && field.fields && Array.isArray(value)) {
      value.forEach((item, i) => {
        for (const sub of field.fields!) {
          const subValue = (item as Record<string, unknown>)[sub.uid]
          if (isEmptyValue(subValue)) {
            if (sub.required) {
              errors.push(`${field.uid}[${i}].${sub.uid}: 「${sub.label}」は必須です`)
            }
            continue
          }
          const subError = contentValueError(sub, subValue, `${field.uid}[${i}].${sub.uid}`)
          if (subError) errors.push(subError)
        }
      })
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: data }
}
