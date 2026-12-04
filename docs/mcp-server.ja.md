# MCP サーバー（AI エージェントからのアクセス）

[English](mcp-server.md)

この CMS は [Model Context Protocol](https://modelcontextprotocol.io) を
2 つの形で提供します（ツールとバリデーションのコアは共通）:

- **ローカル（stdio）**: `@bridgeuidev/cms-mcp`。Claude Code / Claude Desktop が
  手元で起動します。ソースと詳細な API リファレンスは
  [`packages/mcp`](../packages/mcp/README.md)。
- **リモート（Streamable HTTP）**: Cloud Functions のエンドポイント（`functions/`）。
  **claude.ai** に登録できます — CMS アカウントで OAuth ログイン、または自動化用の
  スペーストークン。後述の [リモート MCP](#リモート-mcpclaudeai) を参照。

## できること

- **読み取り**（認証不要 — `firestore.rules` で read は公開）:
  - `list_models` — App のモデル一覧とフィールド（uid・type・required・refList の
    参照先・select の options・objectList のサブフィールド）
  - `get_contents` — モデルのアイテム一覧。Newt 互換の `order` と
    `depth` による `refList` 参照解決に対応
  - `get_content` — id を指定して 1 件取得
  - `list_media` — スペースのメディアライブラリ（画像）一覧。新しい順で、
    ファイル名の部分一致検索とページ送りに対応
- **書き込み**（Firebase Auth の認証情報が設定されているときのみ登録）:
  - `create_content` — アイテム作成（モデル定義で検証）
  - `update_content` — 部分更新。`fields` でトップレベルの欄を置き換え、
    `patches` でパス指定の部分編集（例: `gallery[0].altText`）をしたうえで
    検証 → 全体を書き戻し
  - `delete_content` — アイテム削除
  - `image` / `imageList` の値は `{ "mediaId": "<id>", "altText"?: "..." }` で
    指定でき、サーバーがメディアライブラリから完全な形に組み立てて保存
- **メディア**（write ツールと合わせて登録。owner / editor のみ）:
  - `upload_media` — png / jpeg / webp / gif / svg（10MB まで）を base64 の
    `data` か https の `sourceUrl` からアップロード
  - `update_media` — ライブラリの画像の `altText` / `fileName` を変更
  - `delete_media` — ライブラリの画像を削除。コンテンツから使われている間は
    `force: true` を付けない限り拒否
- **モデル管理**（write ツールと合わせて登録されますが、実際に使えるのは
  **owner** アカウントのみ — `firestore.rules` が editor 以下のロールを拒否します）:
  - `create_model` — `ModelDef` 一式からモデルを新規作成（uid の重複は拒否）
  - `update_model` — モデル定義を全体置換。モデル uid と既存フィールドの type は
    変更不可。フィールドの追加・削除は可能（削除したフィールドの既存コンテンツの
    データは残置されるが表示されなくなる）
  - `delete_model` — モデルを削除。コンテンツが1件でも残っていると拒否
    （先に `delete_content` で削除する必要あり）

読み取りは [`@bridgeuidev/cms-client`](../packages/client/README.md) を利用し、
書き込みは admin と同じスキーマバリデータで検証したうえで、Firebase の ID トークンを
付けて公開 Firestore REST に書きます。したがって認可（owner/editor の membership）は
`firestore.rules` によりサーバー側で強制されます。

## 設定

設定はすべて環境変数で行います。`CMS_PROJECT_ID` / `CMS_SPACE_UID` /
`CMS_APP_UID` は admin の **App > 設定・連携** 画面からコピーできます。

| 変数                | 必須     | 補足                                                        |
| ------------------- | -------- | ----------------------------------------------------------- |
| `CMS_PROJECT_ID`    | 必須     | Firebase プロジェクト ID                                    |
| `CMS_SPACE_UID`     | 必須     | スペース uid                                                |
| `CMS_APP_UID`       | 必須     | スペース内の App uid                                        |
| `CMS_HOST`          | 任意     | Firestore REST ホスト（エミュレータは `127.0.0.1:8080`）    |
| `CMS_SSL`           | 任意     | http エミュレータは `false`。既定は https                  |
| `CMS_API_KEY`       | 書込     | Firebase Web API キー                                       |
| `CMS_AUTH_EMAIL`    | 書込     | メンバーアカウントのメール（editor 推奨）                  |
| `CMS_AUTH_PASSWORD` | 書込     | そのアカウントのパスワード                                 |
| `CMS_AUTH_HOST`     | 任意     | Firebase Auth エミュレータのホスト（`127.0.0.1:9099`）     |
| `CMS_STORAGE_BUCKET` | 任意    | `upload_media` の保存先バケット（既定: `<project-id>.firebasestorage.app`） |
| `CMS_STORAGE_HOST`  | 任意     | Storage エミュレータのホスト（`127.0.0.1:9199`）           |

書き込み用の 3 変数は、3 つとも設定すると write ツールが有効になり、すべて省略すると
読み取り専用で動きます。

## セットアップ: Claude Code

読み取り専用:

```bash
claude mcp add bridgeui-cms \
  --env CMS_PROJECT_ID=your-firebase-project-id \
  --env CMS_SPACE_UID=your-space \
  --env CMS_APP_UID=your-app \
  -- npx -y @bridgeuidev/cms-mcp
```

読み書き（メンバーアカウントの認証情報を追加）:

```bash
claude mcp add bridgeui-cms \
  --env CMS_PROJECT_ID=your-firebase-project-id \
  --env CMS_SPACE_UID=your-space \
  --env CMS_APP_UID=your-app \
  --env CMS_API_KEY=your-firebase-web-api-key \
  --env CMS_AUTH_EMAIL=editor@example.com \
  --env CMS_AUTH_PASSWORD=the-account-password \
  -- npx -y @bridgeuidev/cms-mcp
```

## セットアップ: Claude Desktop

`claude_desktop_config.json`（設定 → デベロッパー → 設定を編集）を編集します。

読み取り専用:

```json
{
  "mcpServers": {
    "bridgeui-cms": {
      "command": "npx",
      "args": ["-y", "@bridgeuidev/cms-mcp"],
      "env": {
        "CMS_PROJECT_ID": "your-firebase-project-id",
        "CMS_SPACE_UID": "your-space",
        "CMS_APP_UID": "your-app"
      }
    }
  }
}
```

読み書き:

```json
{
  "mcpServers": {
    "bridgeui-cms": {
      "command": "npx",
      "args": ["-y", "@bridgeuidev/cms-mcp"],
      "env": {
        "CMS_PROJECT_ID": "your-firebase-project-id",
        "CMS_SPACE_UID": "your-space",
        "CMS_APP_UID": "your-app",
        "CMS_API_KEY": "your-firebase-web-api-key",
        "CMS_AUTH_EMAIL": "editor@example.com",
        "CMS_AUTH_PASSWORD": "the-account-password"
      }
    }
  }
}
```

設定を編集したらクライアントを再起動してください。

## セキュリティ注意

- read は公開。読み取りツールに認証情報は不要です。
- write は（実際の Firebase ID トークン経由で）`firestore.rules` が認可します。
  非メンバーや write 権限のないロールは、このサーバーではなくルールによって
  サーバー側で拒否されます。
- 最小権限で運用を: write 用の認証情報は owner ではなく **editor**
  （コンテンツ・アセットの CRUD のみ）アカウントを推奨します。
- 認証情報は MCP ホストの `env` に置かれます。この設定はシークレットとして扱い、
  コミットしないこと。write ツールを呼べる人は、そのアカウントとしてスペースに
  書き込めます。
- コンテンツ検証はクライアント側（admin と同じ）です。セキュリティ境界は
  `firestore.rules` です。

## リモート MCP（claude.ai）

claude.ai はローカルの stdio プロセスを起動できないため、Cloud Functions v2 の
**リモート MCP エンドポイント**も同梱しています（`functions/`、関数名 `mcp`、
リージョン `asia-northeast1`、Streamable HTTP・ステートレス）。ツールは
stdio 版と同じです。OAuth のディスカバリ文書をドメイン直下に置くため、
Firebase **Hosting** ドメイン配下で配信します（`firebase.json` が
`/mcp/**`・`/oauth/**`・`/.well-known/oauth-*` を `mcp` 関数へ rewrite）。

Firebase プロジェクトへのデプロイ（Blaze プランが必要）:

```bash
firebase deploy --only functions,firestore,hosting
# ログイン画面が使う（公開値の）Firebase Web API キーを設定:
firebase functions:secrets:set CMS_WEB_API_KEY   # または env var（後述）
```

（`firestore` は `apiKeys.tokenHash` の collection-group インデックスと更新済み
rules のため、`hosting` は rewrite の公開のために含めます）

### エンドポイント

| URL | アクセス | ツール |
| --- | -------- | ------ |
| `https://<project-id>.web.app/mcp/user` | **OAuth ログイン（推奨）** — CMS アカウントでログイン | read に加えて `create_content` / `update_content` / `delete_content` / `upload_media` / `update_media` / `delete_media`。書き込みは**あなた自身**の membership で認可。あなたの membership ロールが **owner** の場合は `create_model` / `update_model` / `delete_model` も追加で登録されます。各ツールは `spaceUid` / `appUid` 引数 |
| `https://<project-id>.web.app/mcp` | 公開（read はもともと公開） | `list_models` / `get_contents` / `get_content` — 各ツールが `spaceUid` / `appUid` 引数（マルチテナント）。`list_media` は `spaceUid` のみ |
| `https://<project-id>.web.app/mcp/t/<token>` | スペーストークン（ヘッドレス/自動化） | read に加えて write。範囲はトークンのスペースに限定。**owner** ロールのトークンの場合は `create_model` / `update_model` / `delete_model` も追加で登録されます。各ツールは `appUid` 引数（メディア系は引数なし） |

### 推奨: OAuth でログイン（`/mcp/user`）

`/mcp/user` は **MCP 仕様の OAuth 2.1** 認可フロー（PKCE・動的クライアント登録・
RFC 9728 / RFC 8414 ディスカバリ）を実装しています。URL を 1 つ貼り付けて
CMS アカウントでログインするだけで、コピー・漏えいするトークンはありません。

1. claude.ai → **Settings → Connectors → Add custom connector**
2. `https://<project-id>.web.app/mcp/user` を貼り付けて **Connect** をクリック。
3. ログイン画面が開くので、**Google** または **メール/パスワード**（admin と同じ
   CMS アカウント）でサインインし、アクセスを承認します。
4. 書き込みは**リクエストごと**に `members/{uid}` のロールで認可されます: あなたが
   **owner/editor** のスペースには書き込め、read はどこでも可能（read は公開）。
   スペースごとのトークン管理は不要です。

仕組み: claude.ai は `/mcp/user` の `401` + `WWW-Authenticate` から OAuth サーバーを
発見し、自身を登録し、`/oauth/authorize` でログインさせ、得た認可コードを
`/oauth/token` で短命のアクセストークン（1 時間）+ ローテーションするリフレッシュ
トークン（90 日）と交換します。保存されるのはトークンの sha256 **ハッシュのみ**
（`oauthTokens` / `oauthRefreshTokens`）。ログイン画面はサーバーへ Firebase の
**ID トークン**を送り、Admin SDK が検証します — パスワードは Claude に渡りません。

**デプロイ時の注意:** ログイン画面は Firebase SDK を動かすために Firebase Web の
**API キー**（秘密ではない公開識別子）を必要とします。関数へ `CMS_WEB_API_KEY`
（functions の env var / secret、または `functions/.env`）として渡してください。
`authDomain` はプロジェクト ID から導出します。`CMS_DISPLAY_NAME` を設定すると
ログイン画面の名称を変えられます。

### 代替: スペーストークン（ヘッドレス / 自動化）

非対話用途（CI・スクリプト・共有の自動化アカウント）向けに、スペース単位の
API トークンもあります（ログイン不要ですが、トークンは URL に載ります）。sha256
ハッシュのみを `spaces/{spaceId}/apiKeys/{keyId}` に保存します（クライアントからは
読み書き不可 — `firestore.rules` で全 deny。照合は Functions ランタイム（Admin
SDK）だけが行います）。発行:

```bash
cd scripts
node create-space-token.mjs --space-uid <your-space> --label "automation"
# 一覧 / 失効:
node create-space-token.mjs --space-uid <your-space> --list
node create-space-token.mjs --space-uid <your-space> --revoke <keyId>
```

スクリプトは平文トークンとコネクタ URL
（`https://<project-id>.web.app/mcp/t/<token>`）を**一度だけ**表示します（保存
されるのはハッシュのみで復元不可）。URL は安全な場所に保管してください。claude.ai
への登録は同じ手順です（トークンは URL に含まれるので追加の認証設定は不要）。

### リモート版のセキュリティ注意

- **OAuth を推奨。** `/mcp/user` なら URL に長命のシークレットは載らず、アクセスは
  アカウントと membership に紐づき、トークンは短命 + ローテーションされます。
- **スペーストークン URL はシークレットです。** claude.ai はカスタムヘッダを送れない
  ため、トークンは URL パスに載ります。URL を知っている人はそのスペースに書き込め
  ます。コネクタ設定以外に共有せず、漏えい時は `--revoke` で失効させてください
  （約 60 秒以内に反映）。
- OAuth・スペーストークンとも書き込みスコープはコードで固定されます（Admin SDK は
  `firestore.rules` をバイパスするため）: ランタイムは対象スペースを解決し、その外の
  パスには触れません。OAuth はさらに書き込みごとに `members/{uid}` のロールを確認
  します。
- write 前の検証は stdio 版・admin と同じ `validateContent` コアです。
- 読み取り専用エンドポイントが公開する情報は、もともと Firestore REST で
  公開されているものだけです。
