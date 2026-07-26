# BridgeUI CMS

**Firebase 上にセルフホストできる、オープンソースのマルチテナント・ヘッドレス CMS。**

[English README](README.md)

サインアップしてスペースを作り、GUI のモデルビルダーでデータ構造を定義して、
コンテンツを入稿する。サイト側は依存ゼロの SDK（または素の REST）で公開読み取り。
サーバーの運用は不要で、Firebase（Firestore / Storage / Hosting / Auth）だけで完結します。

## Newt へのリスペクト

このプロジェクトは、国産ヘッドレス CMS **[Newt](https://www.newt.so/)**（2026年10月サービス終了）から
大きな影響を受けて生まれました。Space > App > モデル > フィールドという構造、
アセットの扱い、`depth` による参照解決といった Newt の優れた設計をそのまま踏襲し、
**Newt ユーザーがそのまま移行できる受け皿のひとつ**であることを目指しています。

- **[newt-client-js](https://github.com/Newt-Inc/newt-client-js) 互換の SDK** —
  サイト側の書き換えは import と `createClient` の数行だけ
- **Newt からのワンコマンド移行** — CDN API から全コンテンツ・全画像をエクスポートし、
  モデル定義ごと Firebase に取り込むスクリプトを同梱（[docs/newt-migration.ja.md](docs/newt-migration.ja.md)）
- コンテンツの格納形式は Newt の depth=0 表現と互換

Newt チームが築いたものへの感謝を込めて。

## 特徴

- **セルフサービス**: メール/パスワード or Google でサインアップ → スペース作成
  （spaceUid はグローバル一意）→ App 作成 → モデル定義 → 入稿
- **モデルビルダー**: 11 種のフィールドタイプ（text / textarea / html / number / boolean /
  date / select / image / imageList / objectList / refList）、titleField・既定ソート指定。
  既存コンテンツがあるモデルの破壊的変更（uid・型変更）はブロック
- **マルチテナント**: 1つの Firebase プロジェクトに複数ユーザー・複数スペースが同居。
  owner / editor の 2 ロール、メール招待
- **メディアライブラリ**: スペース内共有のアセット管理、画像フィールドから再利用
- **配信はトークンレス公開読み取り**: Firestore REST 直読みでランニングコスト最小。
  セキュリティルールは membership ベース（書き込みのみ認可、読み取りホットパスに課金される
  `get()` を置かない設計）
- **管理 UI に「設定・連携」画面**: 接続情報・コピー用 SDK スニペット・REST エンドポイントを表示
- **AI エージェント向け MCP サーバー**: Claude Code / Claude Desktop 向けの stdio
  [MCP](https://modelcontextprotocol.io) サーバー
  （[`@bridgeuidev/cms-mcp`](packages/mcp/README.md)）に加え、**claude.ai** に登録
  できるリモート Cloud Functions エンドポイントも同梱 — CMS アカウントで OAuth
  ログインし、本人の membership で書き込めます（write は membership ルールで保護。
  コンテンツの書き込み（create/update/delete_content）は owner/editor、
  モデル管理（create/update/delete_model）は **owner 専用**。
  [docs/mcp-server.ja.md](docs/mcp-server.ja.md)）

## 構成

```
├── packages/schema/   FieldDef 型語彙 + バリデータ + インタープリタ（+ ポートフォリオ用サンプルモデル）
├── packages/client/   newt-client-js 互換の読み取り SDK → npm: @bridgeuidev/cms-client
├── packages/mcp/      AI エージェント向け MCP stdio サーバー（読み書き）→ npm: @bridgeuidev/cms-mcp
├── admin/             Vue 3 + Vite + Tailwind の管理UI（スペース管理・モデルビルダー・入稿）
├── scripts/           Firebase プロビジョニング / Newt 移行スクリプト
├── docs/              設計方針・セットアップ・移行・メンテナンス方針
├── firestore.rules    membership ベース（コンテンツ read は公開、write は owner/editor）
└── storage.rules      spaces/{spaceId}/assets/** を membership で保護
```

設計方針・データ設計・ロードマップは **[docs/DESIGN.md](docs/DESIGN.md)** を正とします
（Phase 1: スキーマのデータ化、Phase 2: マルチテナント化 まで実装済み）。

## セルフホスト（セットアップ）

前提: Node.js 18+、[firebase CLI](https://firebase.google.com/docs/cli) と
[gcloud CLI](https://cloud.google.com/sdk/docs/install) にログイン済みであること。

```bash
git clone <this-repo> && cd <repo>
npm install

# Firebase プロジェクトの作成からデプロイまで一括プロビジョニング
npm run setup:firebase -w scripts -- --project <あなたのプロジェクトID> --create
```

完了すると `https://<プロジェクトID>.web.app` で管理 UI が動きます。
サインアップした最初のユーザーがスペースを作成し、owner になります。
手動セットアップ手順・トラブルシューティングは **[docs/SETUP.ja.md](docs/SETUP.ja.md)** へ。

## サイト側（コンテンツの読み取り）

```bash
npm install @bridgeuidev/cms-client
```

```ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: '<firebase-project-id>',
  spaceUid: '<your-space>',
  appUid: '<your-app>'
})
const { items } = await client.getContents({ modelUid: 'article', query: { depth: 2 } })
```

各値は管理 UI の「App > 設定・連携」からコピーできます。
詳細は **[docs/website-integration.ja.md](docs/website-integration.ja.md)**（つなぎ込みガイド）と
[packages/client/README.md](packages/client/README.md)（API リファレンス）へ。

## Newt からの移行

```bash
npm run export:newt -w scripts -- --space <spaceUid> --app <appUid> --token <CDN APIトークン>
npm run import:firebase -w scripts
npm run seed:space -w scripts -- --owner-email <you@example.com> \
  --space-uid <spaceUid> --app-uid <appUid> --models-from-manifest
npm run migrate:assets -w scripts -- --space-uid <spaceUid>
```

モデル定義（フィールド型は自動推定）・全コンテンツ・全画像が移行されます。
詳しくは **[docs/newt-migration.ja.md](docs/newt-migration.ja.md)**。

## ローカル開発（エミュレータ）

```bash
firebase emulators:start        # auth:9099 / firestore:8080 / storage:9199 / UI:4000
VITE_USE_EMULATORS=true npm run dev
```

macOS でシステム Java 8 のままだと起動に失敗します。Homebrew の OpenJDK を
`PATH="/opt/homebrew/opt/openjdk/bin:$PATH"` のように通してください。

## コントリビュート / メンテナンス方針

バージョニング・サポート範囲・セキュリティ報告・公開ポリシーは
**[docs/MAINTENANCE.ja.md](docs/MAINTENANCE.ja.md)** にまとめています。

## ライセンス

[MIT](LICENSE)
