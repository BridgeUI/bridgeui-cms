# portfolio-cms

Firebase をバックエンドとした、セルフホスト・マルチテナントのヘッドレス CMS。

もともとは Newt CMS のサービス終了（2026年10月）に伴う
[sasaki.dev（Portfolio-v2）](https://github.com/jyu0414/Portfolio-v2) の移行先として出発し、
現在は「誰でもサインアップしてスペースを作り、モデル（データ構造）を GUI で定義して
コンテンツを入稿できる」汎用 CMS になっている。
設計方針は **[docs/DESIGN.md](docs/DESIGN.md)** を正とする（ロードマップの Phase 1・2 まで実装済み）。

## できること

- **セルフサービス**: メール/パスワード or Google でサインアップ → スペース作成
  （spaceUid はグローバル一意予約）→ App 作成 → モデルビルダーでデータ構造を定義 → 入稿
- **モデルビルダー**: 11 種のフィールドタイプ（text / textarea / html / number / boolean /
  date / select / image / imageList / objectList / refList）、titleField・defaultOrder 指定。
  既存コンテンツがあるモデルの破壊的変更（uid・型変更）はブロック
- **メンバー管理**: owner / editor の 2 ロール、メール招待（未登録ユーザーはサインアップ後に受諾）
- **メディアライブラリ**: スペース内共有のアセット管理。画像フィールドから再利用可能
- **Newt 互換の配信 SDK**: `createClient / getContents / getFirstContent`（newt-client-js 互換表面、
  依存ゼロ・Firestore REST 直読み、depth による参照解決）

## 構成

```
portfolio-cms/
├── packages/schema/   FieldDef 型語彙 + バリデータ + インタープリタ（+ yuji スペースのシード定義）
├── packages/client/   newt-client-js 互換の読み取りSDK（spaceUid/appUid 対応・モデル定義をランタイム取得）
├── admin/             Vue 3 + Vite + Tailwind の管理UI（スペース管理・モデルビルダー・入稿）
├── scripts/           Newt エクスポート / インポート / v0→新レイアウト移行（詳細は scripts/README.md）
├── firebase.json      Hosting(admin) / Firestore / Storage / Emulators
├── firestore.rules    membership ベース（コンテンツ read は公開、write は owner/editor）
└── storage.rules      spaces/{spaceId}/assets/** を membership で保護
```

### データ設計（詳細は docs/DESIGN.md §5）

- Firestore:
  `spaceUids/{spaceUid}`（一意予約）→ `spaces/{spaceId}/apps/{appId}/` 配下に
  `models/{modelId}`（ランタイムのモデル定義）と `contents/{modelUid}/items/{contentId}`
- コンテンツの格納形式は Newt depth=0 互換で全フェーズ不変
  （refList は ID 配列、画像は ImageAsset オブジェクト、`_sys` は ISO 8601）
- Storage: `spaces/{spaceId}/assets/{assetId}/{fileName}`

## セットアップ

```bash
npm install
npm run build            # schema → client → admin の順にビルド
```

### 1. Firebase プロジェクト作成（初回のみ）

1. https://console.firebase.google.com で新規プロジェクト作成
2. Firestore（Native モード）と Storage を有効化、Authentication で
   Google と メール/パスワード プロバイダを有効化
3. `.firebaserc` の `default` を実際のプロジェクト ID に変更
4. `firebase deploy --only firestore,storage` でルールとインデックスをデプロイ
5. Web アプリを追加し、構成値を `admin/.env`（`admin/.env.example` 参照）に設定

### 2. Newt からのデータ移行

```bash
npm run export:newt -w scripts      # Newt → scripts/export/（任意の space/app/token を引数指定可）
npm run import:firebase -w scripts  # scripts/export/ → Firestore（v0 パス）
npm run seed:space -w scripts -- --owner-uid <uid>   # v0 パス → spaces/{spaceId}/... へ移行
npm run migrate:assets -w scripts   # Storage 実体のスペース配下への移行 + src 書き換え
```

手順の詳細・エミュレータでのリハーサル・冪等性の注意は [scripts/README.md](scripts/README.md) を参照。

### 3. 管理UI

```bash
npm run dev                        # ローカル開発（admin/.env の設定に接続）
firebase deploy --only hosting     # admin/dist を Firebase Hosting へ公開
```

### 4. サイト側（配信 SDK）

```ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: '<firebase-project-id>',
  spaceUid: 'yuji',
  appUid: 'profile'
})
const { items } = await client.getContents({ modelUid: 'work', query: { depth: 2 } })
```

`spaceUid` / `appUid` を省略した v0 形式の呼び出しは deprecated だが、
`yuji/profile` へのフォールバックで当面動作する（Portfolio-v2 移行猶予）。

ウェブサイト側でつなぎ込む手順（本番の接続値・モデル一覧・フィールド形式・
Nuxt/Vue 例）は **[docs/website-integration.md](docs/website-integration.md)** に、
SDK の API 詳細と Newt 移行の before/after は
[packages/client/README.md](packages/client/README.md) にまとめてある。

## ローカル検証（エミュレータ）

```bash
# システム Java 8 では起動不可。Homebrew OpenJDK を PATH に入れる
PATH="/opt/homebrew/opt/openjdk/bin:$PATH" firebase emulators:start
                                         # auth:9099 / firestore:8080 / storage:9199 / UI:4000
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
npm run import:firebase -w scripts       # エクスポート済みデータをエミュレータへ投入
VITE_USE_EMULATORS=true npm run dev      # 管理UIをエミュレータに接続
```
