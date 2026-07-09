# ウェブサイト連携ガイド

このドキュメントは、**ウェブサイト（sasaki.dev / Portfolio-v2 など配信側）** から
本 CMS のコンテンツを読み取って表示するための手順書です。

- SDK の網羅的な API リファレンス → [packages/client/README.md](../packages/client/README.md)
- データ構造・設計の背景 → [docs/DESIGN.md](DESIGN.md)

---

## 1. 仕組み（配信モデル）

- コンテンツは **Firestore に格納**され、`firestore.rules` により
  **公開・未認証で読み取り可能**（書き込みは管理UIのメンバーのみ）。
- ウェブサイトは **`@portfolio-cms/client`** を使って読む。これは
  [`newt-client-js`](https://github.com/Newt-Inc/newt-client-js) 互換の表面を持つ
  **依存ゼロ・`fetch` だけの読み取り専用 SDK**（Node 18+ / ブラウザ両対応）。
- **APIトークンは不要**（公開readのため）。Newt の CDN API トークンに相当するものはない。
- 画像は Firebase Storage 上の公開 URL（`ImageAsset.src`）でそのまま `<img src>` に使える。

```
ウェブサイト ──@portfolio-cms/client──▶ Firestore REST (公開read) ──▶ コンテンツ
                                    └─▶ Firebase Storage (公開URL)  ──▶ 画像
```

## 2. 本番の接続情報

| 項目 | 値 |
|---|---|
| `projectId` | `yuji-portfolio-cms` |
| `spaceUid` | `yuji` |
| `appUid` | `profile` |
| 管理UI | https://yuji-portfolio-cms.web.app |
| Storage バケット | `yuji-portfolio-cms.firebasestorage.app`（画像URLに含まれる） |

> `projectId` は秘密情報ではありません（公開read前提）。ただしハードコードせず、
> ビルド時の環境変数（例: `NUXT_PUBLIC_FIREBASE_PROJECT_ID`）から渡すことを推奨します。

これらの値とコピー用の SDK スニペット・REST エンドポイントは、
**管理UIの各 App の「設定・連携」画面**（サイドバー > App > 設定・連携）でも確認できます。

## 3. セットアップ

`@portfolio-cms/client` は npm 未公開のワークスペースパッケージです。ビルドして
パス指定でインストールします。

```bash
# portfolio-cms リポジトリ側でビルド
cd portfolio-cms
npm run build -w packages/client

# ウェブサイト側でインストール
cd ../Portfolio-v2
npm install ../portfolio-cms/packages/client
# → package.json に "@portfolio-cms/client": "file:../portfolio-cms/packages/client"
```

## 4. 基本的な使い方

```ts
import { createClient } from '@portfolio-cms/client'

const client = createClient({
  projectId: 'yuji-portfolio-cms',
  spaceUid: 'yuji',
  appUid: 'profile'
})

// 一覧（ソート・参照解決つき）
const { items, total } = await client.getContents({
  modelUid: 'work',
  query: { order: ['isCurrent', 'beginYear', 'endYear'], depth: 2 }
})

// 1件だけ（先頭）
const statement = await client.getFirstContent({ modelUid: 'statement' })

// ID 指定で1件
const one = await client.getContent({ modelUid: 'work', contentId: 'xxxx' })
```

### クエリオプション（`query`）

| キー | 既定 | 説明 |
|---|---|---|
| `order` | モデルの `defaultOrder` | Newt形式のソートキー配列。`-` プレフィックスで降順（例 `['-date']`） |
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

型引数を渡せます（`getContents<Work>(...)`）。型定義はウェブサイト側で用意します
（Portfolio-v2 では `@types/newt.d.ts` の各 interface がそのまま使えます）。

## 5. コンテンツモデル一覧（appUid: `profile`）

各モデルの `modelUid` と主なフィールド。`title:` はリスト表示に使われるタイトル項目、
`order:` は既定ソート。フィールドは `uid:型` 表記（`->` は参照先、`(...)` は select 候補）。

| modelUid | title | 既定order | 主なフィールド |
|---|---|---|---|
| `profile` | title | `priority` | title:text, titleEnglish:text, content:html, contentEnglish:html, isTitleNeeded:boolean, priority:number |
| `statement` | title | — | title:text, titleEnglish:text, message:html, messageEnglish:html |
| `topimage` | title | — | title:text, **profileimage:image** |
| `history` | title | `date` | title:text, titleEnglish:text, date:date, link:text |
| `activity` | organization | `beginDate,endDate` | organization(English):text, jobTitle(English):text, beginDate/endDate:date, isCurrent:boolean |
| `career` | organization | `beginDate,endDate` | activity と同一構成 |
| `paper` | title | `year,month` | title:text, link:text, abstract:html, **category:select**, **authors:objectList**, book:text, bibtex/cite:textarea, year/month:text, conference:text, japaneseOnly:boolean |
| `work` | title | `isCurrent,beginYear,endYear` | title:text, subTitle:text, description:html, **paper:refList→paper**, **award:refList→history**, isCurrent:boolean, beginYear/endYear:text, **image:imageList**, **link:objectList** |
| `patent` | title | `number` | title:text, number:text, category:text, **author:objectList**, link:text |
| `lecture` | title | `date` | title:text, date:date, place:text |
| `publish` | title | `date` | title:text, date:date, link:text, media:text, **author:objectList** |
| `media` | title | `date` | title:text, date:date, link:text, media:text |

> `paper.category` の select 候補: `paper-reviewed` / `paper-no-review` /
> `conference-reviewed` / `conference-no-review` / `domestic-conference-reviewed` /
> `domestic-conference-no-review` / `thesis`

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
  - 例: `work` を `depth: 2` で取得すると、`work.paper` は `Paper` オブジェクト配列、
    `work.award` は `history`(Resume) オブジェクト配列になる（`depth: 0` はID文字列配列のまま）
- **`_sys`**: `{ createdAt, updatedAt }`（ISO 8601 文字列）。`_id` はドキュメントID

## 7. Nuxt / Vue での実装例

Portfolio-v2 の `composables/` に置く想定の例。

```ts
// composables/cms.ts
import { createClient } from '@portfolio-cms/client'

const client = createClient({
  projectId: useRuntimeConfig().public.firebaseProjectId, // 'yuji-portfolio-cms'
  spaceUid: 'yuji',
  appUid: 'profile'
})

export const fetchProfile = () =>
  client.getContents<Profile>({ modelUid: 'profile', query: { order: ['priority'] } })

export const fetchWorks = () =>
  client.getContents<Work>({
    modelUid: 'work',
    query: { order: ['isCurrent', 'beginYear', 'endYear'], depth: 2 }
  })

export const fetchStatement = () =>
  client.getFirstContent<Statement>({ modelUid: 'statement' })
```

## 8. Newt からの移行（Portfolio-v2）

既存の Portfolio-v2 は `newt-client-js` を使っています。差分は**ファイル冒頭の
import と `createClient` の2ブロックのみ**で、各 `fetch*` 関数の中身は変更不要です。
`spaceUid`/`appUid` は Newt の値がそのまま流用でき、`token` を `projectId` に置き換えるだけ。

具体的な before/after は [packages/client/README.md](../packages/client/README.md) の
「Migrating Portfolio-v2 off newt-client-js」を参照してください。

### 互換フォールバック（当面の猶予）

`spaceUid`/`appUid` を省略した v0 形式の呼び出し（`createClient({ projectId })`）は
**deprecated ですが当面動作します**（`yuji`/`profile` にフォールバック、警告を1回出力）。
つまり Portfolio-v2 を今すぐ書き換えなくても本番の新レイアウトを読めます。
**新規コードでは必ず `spaceUid`/`appUid` を明示**してください。

## 9. 動作確認済みの事実（2026-07-10）

本番 `yuji-portfolio-cms` に対して、公開read（未認証）で以下を確認済み:

- `work`(11) / `paper`(45) / `media`(14) / `profile` の取得
- `depth: 2` による `work.paper` / `work.award` の実体解決
- 画像 `src`（`spaces/{spaceId}/assets/...` の公開URL）が HTTP 200 で取得可能
- `spaceUid`/`appUid` を省略した互換フォールバックも動作

## 10. トラブルシューティング

- **404 `space "yuji" not found` / `app "profile" not found`**:
  `projectId` が誤っているか、対象プロジェクトが未移行。接続情報（§2）を確認。
- **画像が表示されない**: `ImageAsset.src` をそのまま使うこと（URL加工不要）。
  管理UIで再アップロードした画像は新しい `src` を持つ。
- **参照が ID 配列のまま**: `query.depth` を `1` 以上に。
- **並び順が想定と違う**: `query.order` を明示（省略時はモデルの `defaultOrder`）。
- 例外は `FirestoreRequestError`（`.status` / `.body` を持つ）。詳細は SDK README 参照。
