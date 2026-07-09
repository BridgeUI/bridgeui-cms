# scripts — Newt → Firebase データ移行

Newt CMS（2026年10月にサービス終了予定）の全データを Firebase（Firestore + Storage）へ
移行するための2本のスクリプト。`export-newt.mjs` の出力（`scripts/export/`）は
**Newt 終了前の唯一のバックアップ**にもなるため、Newt が生きているうちに必ず一度実行し、
`scripts/export/` 一式（JSON + `assets/` 以下の画像バイナリ）をこのリポジトリの外
（別ドライブ・クラウドストレージ等）にもコピーして保管すること。`scripts/export/` は
`.gitignore` 済みでコミットされない。

## 全体の流れ

```
Newt CDN API ──export-newt.mjs──▶ scripts/export/*.json + assets/  ──import-firebase.mjs──▶ Firestore + Storage
                                   （中間フォーマット・バックアップ）
```

1. **export-newt.mjs**: 全12モデルを depth=0 と depth=1 の両方でページネーションしながら全件取得し、
   `packages/schema` のフィールド定義に従って `image` / `imageList` フィールドだけ depth=1 の
   解決済みアセットに差し替えた中間 JSON を `scripts/export/{modelUid}.json` に書き出す。
   画像アセットの実体は `scripts/export/assets/{assetId}/{fileName}` にダウンロードする。
   件数・アセット数・実行日時は `scripts/export/manifest.json` に記録される。
   すでにダウンロード済みのアセットはスキップするため、再実行しても安全（冪等）。

2. **import-firebase.mjs**: `scripts/export/` を読み込み、画像を Storage にアップロードして
   新しい Firebase Storage の URL を発行し、その URL に差し替えたうえで
   `contents/{modelUid}/items/{_id}`（`_id` は Newt の `_id` をそのまま維持）に `setDoc`（上書き）する。
   こちらも再実行して安全（既存ドキュメント・既存ファイルは上書きされるだけ）。

## セットアップ

ルートで一度だけ `npm install`（このディレクトリだけ個別に `npm install` する必要はない。
npm workspaces によって `@portfolio-cms/schema` はルートの `node_modules` に自動でリンクされる）。

```bash
npm install   # リポジトリルートで
```

## 1. エクスポート（Newt → scripts/export/）

```bash
npm run export:newt -w scripts
```

### 環境変数

| 変数 | 必須 | 既定値 | 説明 |
|---|---|---|---|
| `NEWT_CDN_TOKEN` | 任意 | 既知の読み取り専用CDNトークン（フォールバック） | Newt CDN API の Bearer トークン |

実行すると `scripts/export/` に以下が生成される。

```
scripts/export/
├── manifest.json          モデルごとの件数・アセット数・実行日時
├── profile.json           モデルごとの中間フォーマット（Firestore 投入直前の形）
├── statement.json
├── ...（全12モデル分）
└── assets/
    └── {assetId}/{fileName}   ダウンロード済み画像バイナリ
```

ネットワークエラーは自動で最大3回リトライする。失敗したアセットがあっても
スクリプトは最後まで走り、終了時にサマリと失敗件数を表示する（再実行すれば
成功済み分はスキップされ、失敗分だけ再試行される）。

**Newt がまだ生きている今のうちに実行し、`scripts/export/` を安全な場所にコピーしておくこと。**

## 2. インポート（scripts/export/ → Firebase）

まずエミュレータでリハーサルし、問題なければ本番に投入する。

### エミュレータでのリハーサル（推奨・まずここから）

```bash
# リポジトリルートで別ターミナル
firebase emulators:start   # auth:9099 / firestore:8080 / storage:9199 / UI:4000

# scripts/ 側
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
npm run import:firebase -w scripts
```

`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` が設定されていると
firebase-admin は自動的にエミュレータへ接続し、認証情報（サービスアカウント等）は不要になる。
http://127.0.0.1:4000 の Emulator UI で Firestore のドキュメントと Storage のファイルを確認できる。

やり直したい場合はエミュレータを再起動すればデータは消える（`import:firebase` は
何度実行しても同じ結果になる冪等なスクリプト）。

### 本番投入

```bash
# サービスアカウントキーを使う場合
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
npm run import:firebase -w scripts

# または gcloud の ADC を使う場合（事前に `gcloud auth application-default login`）
npm run import:firebase -w scripts
```

`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` を設定していなければ
自動的に本番プロジェクトへ書き込まれる。**エミュレータでのリハーサルで
`manifest.json` の件数と Firestore のドキュメント数が一致することを確認してから
本番投入すること。**

### 環境変数

| 変数 | 必須 | 既定値 | 説明 |
|---|---|---|---|
| `FIREBASE_PROJECT_ID` | 任意 | `yuji-portfolio-cms` | Firebase プロジェクトID |
| `FIREBASE_STORAGE_BUCKET` | 任意 | `{FIREBASE_PROJECT_ID}.appspot.com` | Storage バケット名。新規プロジェクトは `{projectId}.firebasestorage.app` 形式のことがあるため、Firebase コンソールの実際のバケット名で上書きすること |
| `FIRESTORE_EMULATOR_HOST` | 任意 | 未設定 | 設定すると Firestore はエミュレータへ接続（例: `127.0.0.1:8080`） |
| `FIREBASE_STORAGE_EMULATOR_HOST` | 任意 | 未設定 | 設定すると Storage はエミュレータへ接続（例: `127.0.0.1:9199`）。URL 生成にも使用 |
| `GOOGLE_APPLICATION_CREDENTIALS` | 本番のみ | 未設定 | サービスアカウントキーのパス（未設定なら `gcloud auth application-default login` の ADC を使用） |

### 投入後の検証

`import:firebase` は投入後に各モデルの Firestore ドキュメント数を
`scripts/export/{modelUid}.json` の件数と突き合わせて表で表示する。
不一致がある場合は終了コード非ゼロで終わり、原因（アップロード失敗・書き込み失敗）が
ログに出力される。

## 画像URLの形式

- 本番: `https://firebasestorage.googleapis.com/v0/b/{bucket}/o/{URLエンコードしたパス}?alt=media`
- エミュレータ: `http://{FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/{bucket}/o/{URLエンコードしたパス}?alt=media`

いずれも `assets/**` は `storage.rules` で公開読み取り（`allow read: if true`）のため、
認証なしで参照できる。

## トラブルシュート

- **`Could not read scripts/export/manifest.json`**: 先に `npm run export:newt -w scripts` を実行すること。
- **アセットのアップロードで `missing locally` 警告**: `scripts/export/assets/{assetId}/` に
  ファイルが無い（ダウンロード失敗のまま）。`npm run export:newt -w scripts` を再実行すれば
  未取得分だけ再ダウンロードされる。
- **本番投入前に必ずエミュレータでリハーサルし、`manifest.json` の件数と一致することを確認する。**
