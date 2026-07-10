# Newt からの移行ガイド

[English](newt-migration.md)

[Newt](https://www.newt.so/)（2026年10月サービス終了）のスペースを
BridgeUI CMS へ移行する手順です。**モデル定義・全コンテンツ・全画像**を、
コンテンツ ID を維持したまま取り込みます。

> まだの場合は先に [docs/SETUP.ja.md](SETUP.ja.md) で自分の Firebase プロジェクトを
> 立ててください。以降のコマンドはこのリポジトリのルートで実行します。

## 対応マッピング

| Newt | BridgeUI CMS |
|---|---|
| Space | スペース（spaceUid） |
| App | App（appUid） |
| モデル / フィールド | モデル / フィールド（同じ11タイプ語彙） |
| コンテンツの `_id` / `_sys` | そのまま維持 |
| アセット | Firebase Storage + メディアライブラリ |
| CDN API + トークン | Firestore REST 公開読み取り（トークン不要） |
| newt-client-js | [@bridgeuidev/cms-client](https://www.npmjs.com/package/@bridgeuidev/cms-client)（互換表面） |

## 手順

### 0. 必要なもの

- Newt の **spaceUid / appUid**（管理画面の URL に含まれる）
- Newt の **CDN API トークン**（スペース設定 > API キー）
- モデル uid の一覧（管理画面のモデル一覧で確認）

**Newt がサービス終了する前に、必ずステップ1のエクスポートを実行して
出力ディレクトリを保管してください。これがバックアップを兼ねます。**

### 1. Newt からエクスポート

```bash
npm run export:newt -w scripts -- \
  --space <spaceUid> --app <appUid> --token <CDNトークン> \
  --models model1,model2,model3
```

- 全コンテンツ（JSON）と全画像が `scripts/export/` に保存されます（`--out <dir>` で変更可）
- フィールド型は depth=0/1 のレスポンス比較から自動推定され、`manifest.json` に記録されます
  （image / imageList / refList を判別。text/textarea/html の区別は推定不能なので text になります —
  あとでモデルビルダーで直せます）

### 2. Firebase へインポート

```bash
npm run import:firebase -w scripts
```

画像が Storage にアップロードされ、コンテンツが Firestore に書き込まれます。
件数の検証つき・再実行安全です。

### 3. スペースを作成してモデル定義を投入

先に管理 UI（`https://<プロジェクトID>.web.app`）でサインアップしておき、
そのメールアドレスを指定します:

```bash
npm run seed:space -w scripts -- \
  --owner-email <you@example.com> \
  --space-uid <spaceUid> --space-name "<スペース名>" \
  --app-uid <appUid> --app-name "<App名>" \
  --models-from-manifest
```

`--models-from-manifest` が manifest.json のフィールド定義からモデルを生成します
（titleField は最初の text フィールド、既定ソートは未設定 — 管理 UI のモデルビルダーで調整可）。

### 4. 画像パスの最終化

```bash
npm run migrate:assets -w scripts -- --space-uid <spaceUid>
```

画像をスペース配下の Storage パスへ移し、全コンテンツ内の画像 URL を書き換えます
（再実行安全。確認後に `--delete-old` で旧パスを掃除できます）。

### 5. 管理 UI で確認

スペースを開き、モデル・コンテンツ・画像が揃っていることを確認してください。
フィールドの型（html にしたい text など）・label・titleField・既定ソートは
モデルビルダーで調整できます。

### 6. サイト側の切り替え

```bash
npm uninstall newt-client-js
npm install @bridgeuidev/cms-client
```

```diff
-import { createClient } from 'newt-client-js'
+import { createClient } from '@bridgeuidev/cms-client'

 const client = createClient({
   spaceUid: '<spaceUid>',   // Newt と同じ値
-  token: '...',
+  projectId: '<firebase-project-id>',
+  appUid: '<appUid>'
 })
```

`getContents` / `getFirstContent` の呼び出し（`order` / `depth` / `limit` / `skip`）は
そのまま動きます。詳細は [website-integration.ja.md](website-integration.ja.md) と
[packages/client/README.md](../packages/client/README.md) を参照。

## 補足

- **エミュレータでリハーサル可能**: `firebase emulators:start` を起動し、
  各スクリプトに `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` 等を付けて流すと
  本番に触らず全手順を試せます（詳細は [scripts/README.md](../scripts/README.md)）
- **下書きコンテンツ**: CDN API はデフォルトで公開コンテンツのみ返すため、
  移行されるのは公開済みコンテンツです
- **移行できないもの**: Newt の Webhook 設定、App テンプレート、メンバー一覧
  （メンバーは移行後に管理 UI から招待し直してください）
