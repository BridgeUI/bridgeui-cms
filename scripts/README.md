# scripts — プロビジョニング / Newt → Firebase データ移行

- **setup-firebase.mjs** — Firebase プロジェクトの一括プロビジョニング（Infrastructure as Code）。
  使い方は [docs/SETUP.md](../docs/SETUP.md) を参照（`npm run setup:firebase -w scripts -- --help`）
- **export-newt.mjs / import-firebase.mjs / seed-space.mjs / migrate-assets.mjs** —
  Newt からのデータ移行（このドキュメントの本題。全体像は [docs/newt-migration.md](../docs/newt-migration.md)）

Newt CMS（2026年10月にサービス終了予定）の全データを Firebase（Firestore + Storage）へ
移行するためのスクリプト群。`export-newt.mjs` の出力（`scripts/export/`）は
**Newt 終了前の唯一のバックアップ**にもなるため、Newt が生きているうちに必ず一度実行し、
`scripts/export/` 一式（JSON + `assets/` 以下の画像バイナリ）をこのリポジトリの外
（別ドライブ・クラウドストレージ等）にもコピーして保管すること。`scripts/export/` は
`.gitignore` 済みでコミットされない。

## 全体の流れ

```
Newt CDN API ──export-newt.mjs──▶ scripts/export/*.json + assets/
                                   （中間フォーマット・バックアップ）
                                        │
                                        ▼ import-firebase.mjs
                          contents/{modelUid}/items/*（v0 レイアウト）+ Storage
                                        │
                                        ▼ seed-space.mjs（Phase 1 移行）
                    spaceUids/yuji, spaces/{spaceId}/{members,assets,apps/{appId}/{models,contents}}
                                   （DESIGN.md §5 の新レイアウト）
```

1. **export-newt.mjs**: 各モデルを depth=0 と depth=1 の両方でページネーションしながら全件取得し、
   フィールド定義に従って `image` / `imageList` フィールドだけ depth=1 の
   解決済みアセットに差し替えた中間 JSON を `{out}/{modelUid}.json` に書き出す。
   画像アセットの実体は `{out}/assets/{assetId}/{fileName}` にダウンロードする。
   件数・アセット数・フィールド定義・実行日時は `{out}/manifest.json` に記録される。
   すでにダウンロード済みのアセットはスキップするため、再実行しても安全（冪等）。
   任意の Newt スペースを引数でエクスポートできる（後述）。

2. **import-firebase.mjs**: エクスポート出力を読み込み、画像を Storage にアップロードして
   新しい Firebase Storage の URL を発行し、その URL に差し替えたうえで
   `contents/{modelUid}/items/{_id}`（`_id` は Newt の `_id` をそのまま維持）に `setDoc`（上書き）する。
   こちらも再実行して安全（既存ドキュメント・既存ファイルは上書きされるだけ）。

   **書き込み先は v0 レイアウト（`contents/{modelUid}/items`）のまま。**
   新レイアウト（`spaces/{spaceId}/apps/{appId}/...`）へ入れたい場合は
   「import-firebase.mjs で v0 パスに投入 → seed-space.mjs で新レイアウトへ移行」の
   2段構えで行う（インポータ自体を新レイアウト対応に肥大化させない方針）。

3. **seed-space.mjs**: v0 レイアウトから DESIGN.md §5 の新レイアウトへの一度きりの移行 + シード。
   スペース予約（`spaceUids/yuji`）、スペース本体、owner メンバー、App、
   `@portfolio-cms/schema` の `yujiProfileSeedModels`（12モデル定義）の投入、
   既存コンテンツのコピー（ドキュメントID・フィールド形状は完全に維持）、
   アセットメタデータ（`spaces/{spaceId}/assets/*`）の作成を行う。
   全書き込みが uid / ドキュメントID をキーにした merge/上書きなので、
   **何度実行しても重複や破壊は起きない（冪等）**。
   旧パスはデフォルトでは削除しない（移行確認後に手動削除、または `--delete-old`）。

## セットアップ

ルートで一度だけ `npm install`（このディレクトリだけ個別に `npm install` する必要はない。
npm workspaces によって `@portfolio-cms/schema` はルートの `node_modules` に自動でリンクされる）。

```bash
npm install   # リポジトリルートで
```

## 1. エクスポート（Newt → scripts/export/）

```bash
NEWT_CDN_TOKEN=<CDNトークン> npm run export:newt -w scripts   # 既定: yuji/profile（サンプル既定値）
```

任意の Newt スペースをエクスポートする汎用インポータとしても使える（DESIGN.md §11）:

```bash
node scripts/export-newt.mjs \
  --space acme --app blog --token <CDN APIトークン> \
  --models article,author,category \
  --out ./export-acme
```

### 引数・環境変数

| 引数 | env フォールバック | 既定値 | 説明 |
|---|---|---|---|
| `--space <spaceUid>` | `NEWT_SPACE_UID` | `yuji` | Newt スペース uid（CDN URL の `{space}.cdn.newt.so`） |
| `--app <appUid>` | `NEWT_APP_UID` | `profile` | Newt App uid |
| `--token <cdnToken>` | `NEWT_CDN_TOKEN` | —（**必須**） | CDN API の Bearer トークン（Newt のスペース設定 > API キー） |
| `--models <a,b,c>` | — | —（下記参照） | エクスポートするモデル uid のカンマ区切りリスト |
| `--models-file <path>` | — | — | モデルリストの JSON ファイル。uid 文字列 と `{ "uid", "fields": FieldDef[] }` オブジェクトを混在できる |
| `--out <dir>` | — | `scripts/export/` | 出力先ディレクトリ |

- **モデル一覧は Newt CDN API からは取得できない**（一覧エンドポイントがない）ため、
  モデル uid は `--models` / `--models-file` で明示的に渡す。
  省略時は `--space yuji --app profile` に限り `@portfolio-cms/schema` の
  `yujiProfileSeedModels`（12モデル・フィールド定義つき）が使われる（v0 と同じ挙動）。
- フィールド定義がないモデル（uid のみ指定）は、depth=0 と depth=1 のレスポンスを
  比較して `image` / `imageList` / `refList` を**自動推定**する（推定結果はログと
  manifest に記録される）。フィールド定義を `--models-file` で渡せば v0 と同じ
  スキーマ駆動処理になる。

実行すると `{out}`（既定 `scripts/export/`）に以下が生成される。

```
scripts/export/
├── manifest.json          モデルごとの件数・フィールド定義・アセット数・実行日時
├── profile.json           モデルごとの中間フォーマット（Firestore 投入直前の形）
├── statement.json
├── ...（モデル数分）
└── assets/
    └── {assetId}/{fileName}   ダウンロード済み画像バイナリ
```

manifest.json にはモデルごとの `fields` が記録され、import-firebase.mjs は
これを読んで image / imageList を特定する（古い manifest には `fields` が無いため、
その場合は `@portfolio-cms/schema` のシード定義にフォールバックする）。

ネットワークエラーは自動で最大3回リトライする。失敗したアセットがあっても
スクリプトは最後まで走り、終了時にサマリと失敗件数を表示する（再実行すれば
成功済み分はスキップされ、失敗分だけ再試行される）。

**Newt がまだ生きている今のうちに実行し、`scripts/export/` を安全な場所にコピーしておくこと。**

## 2. インポート（scripts/export/ → Firebase の v0 パス）

```bash
npm run import:firebase -w scripts                       # scripts/export/ から
npm run import:firebase -w scripts -- --export-dir <dir> # 別ディレクトリから
```

| 引数 | 既定値 | 説明 |
|---|---|---|
| `--export-dir <dir>` | `scripts/export/` | export-newt.mjs の出力ディレクトリ |

書き込み先は v0 レイアウト `contents/{modelUid}/items/{_id}`。
新レイアウトへは続けて seed-space.mjs を実行する（2段構え）。

### 環境変数（import-firebase.mjs / seed-space.mjs 共通）

| 変数 | 必須 | 既定値 | 説明 |
|---|---|---|---|
| `FIREBASE_PROJECT_ID` | 任意 | `.firebaserc` の default | Firebase プロジェクトID |
| `FIREBASE_STORAGE_BUCKET` | 任意 | `{FIREBASE_PROJECT_ID}.appspot.com` | Storage バケット名。新規プロジェクトは `{projectId}.firebasestorage.app` 形式のことがあるため、Firebase コンソールの実際のバケット名で上書きすること（import のみ使用） |
| `FIRESTORE_EMULATOR_HOST` | 任意 | 未設定 | 設定すると Firestore はエミュレータへ接続（例: `127.0.0.1:8080`） |
| `FIREBASE_STORAGE_EMULATOR_HOST` | 任意 | 未設定 | 設定すると Storage はエミュレータへ接続（例: `127.0.0.1:9199`）。URL 生成にも使用（import のみ） |
| `FIREBASE_AUTH_EMULATOR_HOST` | 任意 | 未設定 | seed-space.mjs の `--owner-email` をエミュレータの Auth で解決する場合に設定（例: `127.0.0.1:9099`） |
| `GOOGLE_APPLICATION_CREDENTIALS` | 本番のみ | 未設定 | サービスアカウントキーのパス（未設定なら `gcloud auth application-default login` の ADC を使用） |

### 投入後の検証

`import:firebase` は投入後に各モデルの Firestore ドキュメント数を
エクスポート JSON の件数と突き合わせて表で表示する。
不一致がある場合は終了コード非ゼロで終わり、原因（アップロード失敗・書き込み失敗）が
ログに出力される。

## 3. 新レイアウトへの移行（seed-space.mjs, Phase 1）

```bash
npm run seed:space -w scripts -- --owner-uid <FirebaseAuthのuid>
# または email から uid を解決（本番: Auth 本体 / エミュレータ: FIREBASE_AUTH_EMULATOR_HOST が必要）
npm run seed:space -w scripts -- --owner-email you@example.com
```

| 引数 | 既定値 | 説明 |
|---|---|---|
| `--owner-uid <uid>` | —（これか `--owner-email` が必須） | owner メンバーの Firebase Auth uid |
| `--owner-email <email>` | — | owner のメールアドレス。`--owner-uid` と併用時はメンバードキュメントに記録されるだけ。単独指定時は Firebase Auth から uid を引く |
| `--space-uid <uid>` | `yuji` | `spaceUids/{uid}` として予約されるグローバル一意 uid |
| `--space-name <name>` | `--space-uid` と同じ | スペース表示名 |
| `--app-uid <uid>` | `profile` | App の uid（スペース内一意） |
| `--app-name <name>` | `Profile` | App 表示名 |
| `--app-icon <icon>` | `🪪` | App アイコン（絵文字） |
| `--models-from-manifest` | オフ | モデル定義を export の `manifest.json`（export-newt.mjs がフィールド定義を記録）から生成して投入する。**任意の Newt スペースの移行はこれを使う**。titleField は最初の text フィールド、既定ソートは未設定（あとでモデルビルダーで調整） |
| `--export-dir <dir>` | `scripts/export/` | `--models-from-manifest` が読む export ディレクトリ |
| `--delete-old` | オフ | 新パスへのコピー件数が v0 と一致した場合に限り、v0 の `contents/{modelUid}/items` ドキュメントを削除する（オプトイン。DESIGN.md §11 の既定は「移行確認後に手動削除」） |

処理内容（すべて冪等 — 再実行しても spaceId/appId は再利用され、重複は生じない）:

1. `spaceUids/{spaceUid}` 予約と `spaces/{spaceId}`（自動生成ID）の作成を1トランザクションで実行。
   予約済みなら既存の spaceId を再利用
2. `spaces/{spaceId}/members/{ownerUid}` に owner を merge 書き込み
3. `spaces/{spaceId}/apps/{appId}` を uid 検索 → 無ければ自動生成IDで作成
4. モデル定義を `validateModelDef` で検証したうえで `models/*` に投入（`schemaVersion: 1`）。
   既定は `@portfolio-cms/schema` のポートフォリオ用サンプルテンプレート12モデル、
   `--models-from-manifest` 指定時は manifest 由来の定義
5. `contents/{modelUid}/items/*` を
   `spaces/{spaceId}/apps/{appId}/contents/{modelUid}/items/*` へコピー
   （ドキュメントID・フィールド形状は完全維持。コンテンツ格納形式は不変 — DESIGN.md §11）。
   コピー後に件数を count() で照合し、不足があれば終了コード非ゼロ
6. コンテンツ中の ImageAsset を収集し、`spaces/{spaceId}/assets/{assetId}` に
   メタデータを書く（`src` はそのまま。Storage 実体 `assets/{assetId}/{fileName}` の
   スペース配下への移動は Phase 2）

## 3.5. アセット実体のスペース配下への移行（migrate-assets.mjs, Phase 2）

Phase 1 では Storage 実体は v0 パス `assets/{assetId}/{fileName}` のままだった。
Phase 2 で Storage をスペース分離するため、実体を
`spaces/{spaceId}/assets/{assetId}/{fileName}` へコピーし、アセットメタデータの
`src` / `path` と、**全コンテンツ内に埋め込まれた ImageAsset の `src`** を新 URL へ
書き換える。

```bash
# ドライラン（何も書き込まず、コピー予定・書き換え件数だけ表示）
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
node scripts/migrate-assets.mjs --dry-run

# 本実行
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
node scripts/migrate-assets.mjs
```

| 引数 | 既定値 | 説明 |
|---|---|---|
| `--space-uid <uid>` | `yuji` | 対象スペース uid（`spaceUids/{uid}` から spaceId を解決） |
| `--dry-run` | オフ | 書き込まず、コピー対象と content 書き換え件数を表示するだけ |
| `--delete-old` | オフ | 新パスへのコピーが存在することを確認した**後で**、v0 実体 `assets/{assetId}/{fileName}` を削除（オプトイン） |

> **実行順序の注意**: migrate-assets の**後に** seed-space.mjs を再実行すると、
> 旧パス `contents/` のコンテンツ（書き換え前の `src`）が新パスへ merge 上書きされ、
> `src` の書き換えが巻き戻る。その場合は migrate-assets をもう一度実行すれば復元される
> （冪等なので安全）。旧パスを `--delete-old` で削除した後はこの問題は起きない。

処理内容（**冪等** — 再実行しても二重コピー・二重書き換えは起きない）:

1. `spaces/{spaceId}/assets/*` を走査。`path`（無ければ `src` から導出）が v0 パス
   `assets/...` を指すアセットについて、Storage 実体をサーバサイドコピーで新パスへ複製
   （コピー先が既に存在すればスキップ）。
2. アセットメタデータの `src` を新 URL に、`path` を新パスに更新。
3. スペース配下の全 App の全コンテンツ（`apps/*/contents/*/items/*`）を**再帰的に走査**し、
   `_id` が一致する ImageAsset の `src` を新 URL に書き換える（image / imageList だけでなく、
   ネストした形状も辿るのでモデル定義に依存しない）。既に新 URL の場合は書き換えない。

`--delete-old` は新パスの存在を確認したアセットについてのみ旧実体を削除する。
旧パス `assets/**` は `storage.rules` で read のみ許可のまま残るため、削除前でも
新旧どちらの URL からも画像は読める（移行の安全余裕）。

**エミュレータ検証結果（2026-07-10）**: yuji スペース（12 アセット）で実体コピー 12 件、
content の `src` 書き換え 12 件（178 ドキュメント中）を確認。2 回目実行は
「copied 0 / already migrated 12 / rewrote 0」で冪等。新パスの画像は匿名 read でき、
admin の Work 一覧・編集画面でも新 URL で表示される。

## 4. 移行フロー全体のリハーサル（エミュレータ）

本番投入前に必ずエミュレータで全フローを通す。

```bash
# (0) リポジトリルートで別ターミナル（Java 11+ が必要）
firebase emulators:start   # auth:9099 / firestore:8080 / storage:9199 / UI:4000

# (1) エクスポート（Newt が生きていれば。既に scripts/export/ があればスキップ可）
npm run export:newt -w scripts

# (2) v0 パスへインポート
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
npm run import:firebase -w scripts

# (3) 新レイアウトへ移行（owner はテスト用 uid でよい）
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
npm run seed:space -w scripts -- --owner-uid test-owner-uid

# (4) 検証: http://127.0.0.1:4000 の Emulator UI で
#   - spaceUids/yuji と spaces/{spaceId} が存在する
#   - spaces/{spaceId}/apps/{appId}/models が 12 件ある
#   - spaces/{spaceId}/apps/{appId}/contents/{modelUid}/items の件数が
#     manifest.json の件数と一致する（v0 の contents/ と同数）
#   - spaces/{spaceId}/assets にアセットメタデータがある

# (5) 冪等性確認: (3) をもう一度実行し、「already existed, reused」
#     「0 new, 12 updated in place」と表示され件数が変わらないこと
```

`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` が設定されていると
firebase-admin は自動的にエミュレータへ接続し、認証情報（サービスアカウント等）は不要になる。
やり直したい場合はエミュレータを再起動すればデータは消える（import / seed-space とも冪等）。

## 5. 本番投入

リハーサルで件数一致を確認してから、同じ流れを本番に対して実行する。

```bash
# 認証: サービスアカウントキー、または gcloud ADC（`gcloud auth application-default login`）
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json   # ADC なら不要

# (1) v0 パスへインポート（済んでいればスキップ）
npm run import:firebase -w scripts

# (2) 新レイアウトへ移行。owner-uid は Firebase コンソール > Authentication で確認できる
npm run seed:space -w scripts -- --owner-uid <本番のuid> --owner-email <本番のemail>

# (3) Firebase コンソールで件数・内容を確認し、サイト側の表示を確認

# (4) 移行に問題がないことを確認できた後で、旧パス contents/{modelUid}/items を削除
#     （seed-space.mjs --delete-old の再実行、または手動削除）
```

`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` を設定していなければ
自動的に本番プロジェクトへ書き込まれる。**旧パスの削除は Portfolio-v2 が新レイアウトを
参照するようになり、表示確認が済むまで行わないこと（DESIGN.md §11）。**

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
- **`firebase emulators:start` が「firebase-tools no longer supports Java versions before 11」で落ちる**:
  システムの `java` が古い。Homebrew の OpenJDK を PATH に足して起動する
  （例: `PATH="/opt/homebrew/opt/openjdk/bin:$PATH" firebase emulators:start`）。
- **本番投入前に必ずエミュレータでリハーサルし、`manifest.json` の件数と一致することを確認する。**
