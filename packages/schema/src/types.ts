/**
 * FieldDef 型語彙（コンテンツ格納形式の契約）。
 *
 * DESIGN.md §5 の設計原則により、この形状は全フェーズで不変:
 *  - text/textarea/html/select: string
 *  - number: number
 *  - boolean: boolean
 *  - date: ISO 8601 string
 *  - image: ImageAsset オブジェクト（src は Firebase Storage を指す）
 *  - imageList: ImageAsset[]
 *  - objectList: プレーンなオブジェクト配列（サブフィールドは `fields` で定義）
 *  - refList: 参照先 `model` のコンテンツ ID の string[]
 *  - _sys: { createdAt, updatedAt } ISO 文字列
 *
 * モデル定義そのものは Firestore 上のデータ
 * （spaces/{spaceId}/apps/{appId}/models/{modelId}）としてランタイムに読まれる。
 * このパッケージはその型語彙・バリデータ・インタープリタを提供する。
 */

export type FieldType =
  | 'text' // single-line string
  | 'textarea' // multi-line plain string (bibtex, cite, ...)
  | 'html' // HTML string rendered with v-html
  | 'number'
  | 'boolean'
  | 'date' // ISO 8601 string
  | 'select' // string constrained to `options`
  | 'image' // single ImageAsset
  | 'imageList' // ImageAsset[]
  | 'objectList' // embedded object array with `fields` subfields
  | 'refList' // string[] of content IDs of `model`

export interface ImageAsset {
  _id: string
  src: string
  fileName: string
  fileType: string
  width: number | null
  height: number | null
  altText: string
}

export interface FieldDef {
  uid: string
  label: string
  type: FieldType
  required?: boolean
  /** select: allowed values */
  options?: string[]
  /** objectList: subfields (text / textarea / number / boolean only; ネストは1段まで) */
  fields?: FieldDef[]
  /** refList: target modelUid */
  model?: string
}

export interface ModelDef {
  uid: string
  label: string
  /** Newt-style order keys; '-' prefix = descending */
  defaultOrder: string[]
  /** field shown as the row title in the admin list view */
  titleField: string
  fields: FieldDef[]
  /** モデル定義ドキュメントのスキーマ版数（DESIGN.md §5） */
  schemaVersion?: number
}

export interface ContentSys {
  createdAt: string
  updatedAt: string
}

export interface ContentBase {
  _id: string
  _sys: ContentSys
  [key: string]: unknown
}
