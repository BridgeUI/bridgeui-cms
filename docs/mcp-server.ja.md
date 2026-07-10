# MCP サーバー（AI エージェントからのアクセス）

[English](mcp-server.md)

この CMS は [Model Context Protocol](https://modelcontextprotocol.io) を
2 つの形で提供します（ツールとバリデーションのコアは共通）:

- **ローカル（stdio）**: `@bridgeuidev/cms-mcp`。Claude Code / Claude Desktop が
  手元で起動します。ソースと詳細な API リファレンスは
  [`packages/mcp`](../packages/mcp/README.md)。
- **リモート（Streamable HTTP）**: Cloud Functions のエンドポイント（`functions/`）。
  **claude.ai のカスタムコネクタ**として登録できます — 後述の
  [リモート MCP](#リモート-mcpclaudeai-カスタムコネクタ) を参照。

## できること

- **読み取り**（認証不要 — `firestore.rules` で read は公開）:
  - `list_models` — App のモデル一覧とフィールド（uid・type・required・refList の
    参照先・select の options・objectList のサブフィールド）
  - `get_contents` — モデルのアイテム一覧。Newt 互換の `order` と
    `depth` による `refList` 参照解決に対応
  - `get_content` — id を指定して 1 件取得
- **書き込み**（Firebase Auth の認証情報が設定されているときのみ登録）:
  - `create_content` — アイテム作成（モデル定義で検証）
  - `update_content` — 部分更新（マージ → 検証 → 全体を書き戻し）
  - `delete_content` — アイテム削除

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

## リモート MCP（claude.ai カスタムコネクタ）

claude.ai はローカルの stdio プロセスを起動できないため、Cloud Functions v2 の
**リモート MCP エンドポイント**も同梱しています（`functions/`、関数名 `mcp`、
リージョン `asia-northeast1`、Streamable HTTP・ステートレス）。ツールは
stdio 版と同じです。

Firebase プロジェクトへのデプロイ（Blaze プランが必要）:

```bash
firebase deploy --only functions,firestore
```

（`firestore` を含めるのは、エンドポイントが `apiKeys.tokenHash` の
collection-group インデックスと本リポジトリの更新済み rules を必要とするためです）

### エンドポイント

| URL | アクセス | ツール |
| --- | -------- | ------ |
| `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp` | 公開（read はもともと公開） | `list_models` / `get_contents` / `get_content` — 各ツールが `spaceUid` / `appUid` 引数を取る（マルチテナント） |
| `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp/t/<token>` | スペーストークン | read に加えて `create_content` / `update_content` / `delete_content`。書き込み範囲はトークンのスペースに限定。各ツールは `appUid` 引数を取る |

### スペーストークン

write 用のスペース単位 API トークンは、sha256 ハッシュのみを
`spaces/{spaceId}/apiKeys/{keyId}` に保存します（クライアントからは読み書き
不可 — `firestore.rules` で全 deny。照合は Functions ランタイム（Admin SDK）
だけが行います）。発行:

```bash
cd scripts
node create-space-token.mjs --space-uid <your-space> --label "claude.ai"
# 一覧 / 失効:
node create-space-token.mjs --space-uid <your-space> --list
node create-space-token.mjs --space-uid <your-space> --revoke <keyId>
```

スクリプトは平文トークンとコネクタ URL を**一度だけ**表示します（保存されるのは
ハッシュのみで復元不可）。URL は安全な場所に保管してください。

### claude.ai への登録

1. claude.ai → **Settings → Connectors → Add custom connector**
2. URL を貼り付け:
   - 読み取り専用: `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp`
   - 読み書き: `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp/t/<token>`
3. 追加の認証設定は不要です（トークンは URL に含まれます）。

### リモート版のセキュリティ注意

- **トークン URL はシークレットです。** claude.ai のカスタムコネクタはカスタム
  ヘッダを送れないため、トークンは URL パスに載ります。URL を知っている人は
  そのスペースに書き込めます。コネクタ設定以外に共有せず、漏えい時は
  `--revoke` で失効させてください（約 60 秒以内に反映）。
- トークンのスコープは**1 スペース**にコードで固定されます: Functions は
  トークンからスペースを解決し、その外側のパスには一切触れません。
- write 前の検証は stdio 版・admin と同じ `validateContent` コアです。
- 読み取り専用エンドポイントが公開する情報は、もともと Firestore REST で
  公開されているものだけです。
