# メンテナンス方針

[English](MAINTENANCE.md)

このプロジェクトを OSS として公開・維持するためのポリシー。
設計そのもののロードマップは [DESIGN.md](DESIGN.md) を正とする。

最終更新: 2026-07-10

## プロジェクトの位置づけ

- **対象**: 個人〜小規模チームのウェブサイト。巨大データのスケール最適化は非目標（DESIGN.md §2）
- **提供形態**: セルフホストのみ。ホスティング付きの SaaS は提供しない
- **メンテナンス体制**: 個人メンテナのベストエフォート。SLA はない

## バージョニングとリリース

- **npm パッケージ `@bridgeuidev/cms-client`**: semver。
  0.x の間はマイナーで破壊的変更があり得る（変更時は README に移行メモを書く）。
  リリース手順: バージョン更新 → `npm publish -w packages/client`
  （`prepublishOnly` がビルドする。2FA の OTP が必要）
- **npm パッケージ `@bridgeuidev/cms-mcp`**: semver、0.x の方針は同じ。
  `@bridgeuidev/cms-client`（公開パッケージ）に依存し、`@portfolio-cms/schema` を同梱する。
  リリース手順: バージョン更新 → `npm publish -w packages/mcp`
  （`prepublishOnly` がビルドする。2FA の OTP が必要）
- **管理 UI / rules**: リポジトリの main が最新安定。セルフホスト各位が
  任意のタイミングで `git pull` → `npm run build` → `firebase deploy`
- **Cloud Functions（`functions/`、リモート MCP エンドポイント）**: npm 公開はしない。
  セルフホスト各位が `firebase deploy --only functions,firestore` でデプロイ
  （predeploy フックが workspace 依存をバンドルしてビルドする）
- **`packages/schema`**: 内部パッケージ（client の dist に同梱）。単体公開しない

## ドキュメント言語

- README と `docs/` の各ドキュメントは**英語が正・日本語ミラー（`*.ja.md`）併設**。
  どちらかを変更したら両方を更新すること
- **DESIGN.md は意図的に日本語のみ** — 設計の歴史的記録であり、
  実装セッションの「正」であるため

## 互換性ポリシー（最重要）

1. **コンテンツの格納形式（フィールドの JSON 形状）は不変**（DESIGN.md §11）。
   これを壊す変更は本プロジェクトでは行わない
2. **Firestore レイアウト**（`spaces/{spaceId}/apps/{appId}/...`）の変更は
   メジャー扱いとし、移行スクリプトを必ず同梱する
3. **SDK の表面**は newt-client-js 互換を維持する
4. rules の変更はセルフホスト側の再デプロイが必要なため、CHANGELOG/リリースノートに明記する

## 個人情報・インスタンス固有情報の扱い（公開リポジトリの衛生）

- **コミット禁止**: `scripts/export/`（実データ・画像）、`admin/.env*`（`.env.example` 除く）、
  サービスアカウント鍵。これらは .gitignore 済み — **gitignore を緩めないこと**
- `.firebaserc` はインスタンス固有だがシークレットではない（プロジェクト ID のみ）。
  fork 利用者は `firebase use` で自分の ID に置き換える
- ドキュメントにはインスタンス固有の値（プロジェクト ID・スペース名・個人のURL等）を書かない。
  接続値の案内は「管理 UI の設定・連携画面を見る」へ誘導する
- 例外: `packages/schema` のサンプルモデル（ポートフォリオ用テンプレート）と
  SDK の deprecated フォールバック（`yuji/profile`）は初期インスタンス由来の
  歴史的経緯として残っている。**v1 でフォールバックは削除予定**（下記 Known cleanups）
- DESIGN.md は設計の歴史的経緯（v0 が特定の個人サイトの移行として始まったこと）を
  記録として保持する。これは意図的

## セキュリティ

- 脆弱性の報告は **公開 Issue にせず**、リポジトリの Security Advisories
  （GitHub の Private vulnerability reporting）またはメンテナへの直接連絡で
- 特に対象: firestore.rules / storage.rules の認可バイパス、
  spaceUid 予約の横取り、招待フローのなりすまし
- rules の変更 PR は、エミュレータでの攻撃ケーステスト
  （DESIGN.md §12 に記録された 21 ケース相当）を通すこと

## Issue / PR の受け入れ基準

- **歓迎**: バグ修正、rules の堅牢化、Newt 移行の互換性向上、ドキュメント改善、
  DESIGN.md のロードマップ（Phase 3: draft/published・配信トークン、Phase 4: WYSIWYG 等）に沿う機能
- **原則受け入れない**: ヘッドレスから外れるテーマ/レンダリング機能、
  大規模スケール対応、課金・プラン管理（DESIGN.md §2 の非目標）
- 設計に関わる変更は、まず DESIGN.md の更新を含めて提案すること
  （「実装セッションはこのドキュメントを正とする」運用のため）

## Known cleanups（既知の負債）

- SDK / admin の `yuji/profile` 互換フォールバックと旧 URL リダイレクト:
  初期インスタンスの移行猶予のためのもの。**v1.0 で削除**
- `packages/schema` の npm スコープ名（`@portfolio-cms/schema`）:
  内部専用のため実害はないが、いずれ `@bridgeuidev/cms-schema` へ改名
- html フィールドはサニタイズなしの `v-html` 描画（書けるのは信頼済みメンバーのみ、
  という前提。DESIGN.md §6）。公開範囲を広げる場合は Phase 4 で要再検討

## リポジトリ公開前チェックリスト

- [x] `scripts/export/`・`.env*`・デバッグログが untracked かつ git 履歴に存在しない
      （2026-07-10 に `git log --all` で確認済み — 履歴書き換え不要）
- [ ] GitHub リポジトリを public に変更し、Private vulnerability reporting を有効化
- [x] リポジトリの Description / Topics を設定（2026-07-10 に gh CLI で設定済み）
- [ ] npm パッケージの `repository` URL が公開リポジトリと一致していることを確認
