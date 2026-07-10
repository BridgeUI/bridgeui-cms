# MCP サーバー（AI エージェントからのアクセス）

[English](mcp-server.md)

`@bridgeuidev/cms-mcp` は、AI エージェント（Claude Code / Claude Desktop や
その他の MCP クライアント）が MCP 経由で CMS のコンテンツを読み書きするための
[Model Context Protocol](https://modelcontextprotocol.io) stdio サーバーです。
ソースと詳細な API リファレンスは [`packages/mcp`](../packages/mcp/README.md)。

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
