# portfolio-cms

[sasaki.dev（Portfolio-v2）](https://github.com/jyu0414/Portfolio-v2) のコンテンツを管理するための、
Firebase をバックエンドとしたセルフホスト・ヘッドレス CMS。

Newt CMS が 2026年10月にサービス終了するため、その代替として
「このサイトを維持するのに必要な機能」を備えた最小の CMS を提供する。

> **今後の方向性**: 誰でも自分のサイト用に自由なデータ構造を定義できる
> 汎用マルチテナントCMSへ進化させる。設計方針は **[docs/DESIGN.md](docs/DESIGN.md)** を正とする。

## 構成

```
portfolio-cms/
├── packages/schema/   全12モデルのフィールド定義（唯一のソース・共通契約）
├── packages/client/   newt-client-js 互換の読み取りSDK（Firestore REST・依存ゼロ）
├── admin/             Vue 3 + Vite + Tailwind の管理UI（Googleログイン）
├── scripts/           Newt全データのエクスポート / Firebaseへのインポート
├── firebase.json      Hosting(admin) / Firestore / Storage / Emulators
├── firestore.rules    読み取り公開・書き込みは許可メールのみ
└── storage.rules      同上（assets/**）
```

### データ設計

- Firestore: `contents/{modelUid}/items/{contentId}`（contentId は Newt の `_id` を維持）
- 参照フィールド（work.paper / work.award）: 参照先 ID の文字列配列（Newt depth=0 互換。SDK が depth に応じて解決）
- 画像: Firebase Storage `assets/{assetId}/{fileName}` にアップロードし、
  `{_id, src, fileName, fileType, width, height, altText}` 形式で保持（Newt のアセット形状と互換）
- `_sys`: `{createdAt, updatedAt}`（ISO 8601）

## セットアップ

```bash
npm install
npm run build            # schema → client → admin の順にビルド
```

### 1. Firebase プロジェクト作成（初回のみ）

1. https://console.firebase.google.com で新規プロジェクト作成（例: `yuji-portfolio-cms`）
2. Firestore（Native モード）と Storage を有効化、Authentication で Google プロバイダを有効化
3. `.firebaserc` の `default` を実際のプロジェクト ID に変更
4. `firestore.rules` / `storage.rules` の許可メールを自分の Google アカウントに変更
5. `firebase deploy --only firestore:rules,storage` でルールをデプロイ
6. Web アプリを追加し、構成値を `admin/.env`（`admin/.env.example` 参照）に設定

### 2. Newt からのデータ移行

**Newt がサービス終了する前に、必ずエクスポートを実行して `scripts/export/` を保管すること。**

```bash
npm run export:newt      # Newt → scripts/export/（JSON + 全画像。バックアップを兼ねる）
npm run import:firebase  # scripts/export/ → Firestore + Storage
```

エミュレータでのリハーサル手順は [scripts/README.md](scripts/README.md) を参照。

### 3. 管理UI

```bash
npm run dev                  # ローカル開発（admin/.env の設定に接続）
firebase deploy --only hosting   # admin/dist を Firebase Hosting へ公開
```

### 4. Portfolio-v2 側の移行

`packages/client` は `newt-client-js` の `createClient / getContents / getFirstContent` と
同じ表面を持つ。移行手順（before/after）は [packages/client/README.md](packages/client/README.md) を参照。

## ローカル検証（エミュレータ）

```bash
firebase emulators:start                 # auth:9099 / firestore:8080 / storage:9199 / UI:4000
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
npm run import:firebase                  # エクスポート済みデータをエミュレータへ投入
VITE_USE_EMULATORS=true npm run dev      # 管理UIをエミュレータに接続
```
