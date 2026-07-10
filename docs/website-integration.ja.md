# ウェブサイト連携ガイド

[English](website-integration.md)

このドキュメントは、**ウェブサイト（配信側）** から本 CMS のコンテンツを
読み取って表示するための手順書です。

- SDK の網羅的な API リファレンス → [packages/client/README.md](../packages/client/README.md)
- Newt からの移行 → [newt-migration.ja.md](newt-migration.ja.md)
- データ構造・設計の背景 → [DESIGN.md](DESIGN.md)

---

## 1. 仕組み（配信モデル）

- コンテンツは **Firestore に格納**され、`firestore.rules` により
  **公開・未認証で読み取り可能**（書き込みは管理UIのメンバーのみ）。
- ウェブサイトは **`@bridgeuidev/cms-client`** を使って読む。これは
  [`newt-client-js`](https://github.com/Newt-Inc/newt-client-js) 互換の表面を持つ
  **依存ゼロ・`fetch` だけの読み取り専用 SDK**（Node 18+ / ブラウザ両対応）。
- **APIトークンは不要**（公開readのため）。Newt の CDN API トークンに相当するものはない。
- 画像は Firebase Storage 上の公開 URL（`ImageAsset.src`）でそのまま `<img src>` に使える。

```
ウェブサイト ──@bridgeuidev/cms-client──▶ Firestore REST (公開read) ──▶ コンテンツ
                                      └─▶ Firebase Storage (公開URL) ──▶ 画像
```

## 2. 接続情報の確認

接続に必要なのは3つの識別子です。
**管理UIの各 App の「設定・連携」画面**（サイドバー > App > 設定・連携）に、
コピー用の値・SDK スニペット・REST エンドポイント・モデル一覧がすべて表示されます。

| 項目 | 説明 |
|---|---|
| `projectId` | Firebase プロジェクト ID |
| `spaceUid` | スペースの識別子（スペース設定画面にも表示） |
| `appUid` | App の識別子 |

> これらは秘密情報ではありません（公開read前提）。ただしハードコードせず、
> ビルド時の環境変数（例: `NUXT_PUBLIC_FIREBASE_PROJECT_ID`）から渡すことを推奨します。

## 3. セットアップ

```bash
npm install @bridgeuidev/cms-client
```

## 4. 基本的な使い方

```ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: '<firebase-project-id>',
  spaceUid: '<space-uid>',
  appUid: '<app-uid>'
})

// 一覧（ソート・参照解決つき）
const { items, total } = await client.getContents({
  modelUid: 'article',
  query: { order: ['-publishedAt'], depth: 2 }
})

// 1件だけ（先頭）
const about = await client.getFirstContent({ modelUid: 'about' })

// ID 指定で1件
const one = await client.getContent({ modelUid: 'article', contentId: 'xxxx' })
```

### クエリオプション（`query`）

| キー | 既定 | 説明 |
|---|---|---|
| `order` | モデルの既定ソート | Newt形式のソートキー配列。`-` プレフィックスで降順（例 `['-date']`） |
| `depth` | `1` | `refList` フィールドを何段まで実体解決するか。`0` はID配列のまま |
| `limit` | 無制限 | ソート後に先頭から取る件数 |
| `skip` | `0` | ソート後に飛ばす件数 |

### レスポンス形状

```ts
// getContents
{ skip: number, limit: number, total: number, items: T[] }  // total は全件数（ページング前）
// getFirstContent → items[0] ?? null
// getContent      → T | null（存在しなければ null）
```

型引数を渡せます（`getContents<Article>(...)`）。モデルに対応する interface は
ウェブサイト側で定義してください（`Content` 型を extends する。SDK README 参照）。

## 5. モデルと modelUid

その App にどんなモデル（`modelUid`）があるかは、管理UIの
「設定・連携」画面のモデル一覧、または「モデル管理」で確認できます。
各モデルのフィールド構成（uid・型・参照先）はモデルビルダーが正です。

## 6. フィールド値の形式

コンテンツの格納形式は Newt(depth=0) 互換です。

- **text / textarea / html / select**: 文字列（html はそのまま `v-html` 等で描画）
- **number**: 数値、**boolean**: 真偽値、**date**: ISO 8601 文字列
- **image**: `ImageAsset` オブジェクト
  ```ts
  { _id, src, fileName, fileType, width: number|null, height: number|null, altText: string }
  ```
  `src` は Firebase Storage の公開URL。そのまま画像表示に使える。
- **imageList**: `ImageAsset[]`
- **objectList**: プレーンオブジェクトの配列（サブフィールドはモデル定義準拠）
- **refList**: 参照先コンテンツIDの配列。`depth >= 1` を指定すると実体オブジェクト配列に解決される
  （`depth: 0` はID文字列配列のまま）
- **`_sys`**: `{ createdAt, updatedAt }`（ISO 8601 文字列）。`_id` はドキュメントID

## 7. Nuxt / Vue での実装例

```ts
// composables/cms.ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: useRuntimeConfig().public.firebaseProjectId,
  spaceUid: '<space-uid>',
  appUid: '<app-uid>'
})

export const fetchArticles = () =>
  client.getContents<Article>({
    modelUid: 'article',
    query: { order: ['-publishedAt'], depth: 2 }
  })

export const fetchAbout = () =>
  client.getFirstContent<About>({ modelUid: 'about' })
```

## 8. Newt からの移行

newt-client-js からの差分は**ファイル冒頭の import と `createClient` の2ブロックのみ**で、
各取得関数の呼び出し（`order` / `depth` / `limit` / `skip`）は変更不要です。
データ移行を含む全手順は [newt-migration.ja.md](newt-migration.ja.md) を、
コードの before/after は [packages/client/README.md](../packages/client/README.md) を参照してください。

## 9. トラブルシューティング

- **`space "..." not found` / `app "..." not found`**:
  `projectId` / `spaceUid` / `appUid` のいずれかが誤り。管理UIの「設定・連携」の値と突き合わせる。
- **画像が表示されない**: `ImageAsset.src` をそのまま使うこと（URL加工不要）。
- **参照が ID 配列のまま**: `query.depth` を `1` 以上に。
- **並び順が想定と違う**: `query.order` を明示（省略時はモデルの既定ソート）。
- 例外は `FirestoreRequestError`（`.status` / `.body` を持つ）。詳細は SDK README 参照。
