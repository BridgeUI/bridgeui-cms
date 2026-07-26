/**
 * @portfolio-cms/schema
 *
 * FieldDef 型語彙 + バリデータ + インタープリタ（DESIGN.md §9）。
 *
 * v0 ではモデル定義のハードコード置き場だったが、モデル定義の正は
 * Firestore（spaces/{spaceId}/apps/{appId}/models/{modelId}）へ移行する。
 * このパッケージが提供するのは:
 *  - 型語彙: FieldType / FieldDef / ModelDef / ImageAsset / ContentSys / ContentBase
 *  - バリデータ: validateModelDef / validateContent（Firestore の生 JSON を検証）
 *  - インタープリタ: sortByOrder / getTitle / defaultContentValues 等の純粋関数
 *  - シードデータ: yujiProfileSeedModels（yuji スペースの初期投入・移行用）
 */

export type {
  ContentBase,
  ContentSys,
  FieldDef,
  FieldType,
  ImageAsset,
  ModelDef
} from './types.js'

export {
  FIELD_TYPES,
  FIELD_UID_PATTERN,
  MODEL_UID_PATTERN,
  OBJECT_LIST_SUBFIELD_TYPES,
  validateContent,
  validateModelDef,
  validateModelUpdate,
  type ValidationResult
} from './validate.js'

export {
  defaultContentValues,
  defaultFieldValue,
  findModel,
  getTitle,
  sortByOrder
} from './interpret.js'

export { yujiProfileSeedModels } from './seed.js'

// ---------------------------------------------------------------------------
// Deprecated re-exports（v0 互換。後続フェーズで削除予定）
// ---------------------------------------------------------------------------

import { findModel } from './interpret.js'
import type { ModelDef } from './types.js'
import { yujiProfileSeedModels } from './seed.js'

/**
 * @deprecated モデル定義はハードコードではなく Firestore からランタイムに
 * 読む（DESIGN.md §5, §9）。この配列は yuji スペースのシードデータ
 * `yujiProfileSeedModels` の別名にすぎない。シード/移行用途は
 * `yujiProfileSeedModels` を、ランタイムは Firestore 読み込みを使うこと。
 */
export const models: ModelDef[] = yujiProfileSeedModels

/**
 * @deprecated ハードコードされたシードデータからの検索。ランタイムは
 * Firestore から読んだモデル配列に対して `findModel(models, uid)` を使うこと。
 */
export const getModel = (uid: string): ModelDef | undefined =>
  findModel(yujiProfileSeedModels, uid)
