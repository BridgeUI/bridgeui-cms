# セットアップガイド（セルフホスト）

[English](SETUP.md)

BridgeUI CMS を自分の Firebase プロジェクト上に立てる手順です。
**推奨は同梱のプロビジョニングスクリプト（Infrastructure as Code）**。
何をしているか理解したい場合や失敗時のリカバリのために、手動手順も併記します。

## 前提

| ツール | 用途 | 確認コマンド |
|---|---|---|
| Node.js 18+ | ビルド・スクリプト実行 | `node -v` |
| firebase CLI | プロジェクト作成・デプロイ | `npx firebase login:list` |
| gcloud CLI | API 有効化・Auth 設定 | `gcloud config get-value account` |

両 CLI に**同じ Google アカウント**でログインしてください
（`npx firebase login` / `gcloud auth login`）。

**課金について**: 新規プロジェクトの Cloud Storage バケット作成には Blaze
（従量課金）プランが必要です。Google アカウント/組織にデフォルトの請求先が
あればプロジェクト作成時に自動適用されます。個人サイト規模なら実際の課金は
ほぼ無料枠に収まります（Firestore 読み取り 5万/日、Storage 5GB など）。

## 方法A: プロビジョニングスクリプト（推奨）

```bash
git clone <this-repo> && cd <repo>
npm install

npm run setup:firebase -w scripts -- --project <プロジェクトID> --create
# 既存プロジェクトを使う場合は --create を外す
# 東京以外に置くなら --location <ロケーション>（既定: asia-northeast1）
# 何が実行されるか見るだけ: --dry-run
```

スクリプトが行うこと（各ステップは再実行安全）:

1. Firebase プロジェクト作成（`--create` 時）
2. 必要 API の有効化（Firestore / Rules / Hosting / Identity Toolkit / Storage）
3. Firestore データベース作成（Native モード）
4. デフォルト Storage バケット作成（`<プロジェクトID>.firebasestorage.app`）
5. Firebase Auth 初期化 + メール/パスワード有効化
6. Web アプリ登録 → `admin/.env.production` を自動生成
7. `.firebaserc` をプロジェクトに向ける
8. ビルドして rules・インデックス・Hosting をデプロイ

完了後、`https://<プロジェクトID>.web.app` を開いてサインアップしてください。
最初のユーザーがスペースを作成して owner になります。

**Google サインイン（任意）**: [Firebase コンソールの Authentication > Sign-in method](https://console.firebase.google.com/)
で Google を有効化（1クリック、OAuth クライアントは自動生成）。

## 方法B: 手動セットアップ

スクリプトと同じことをコンソール/CLI で行う場合:

1. https://console.firebase.google.com で新規プロジェクト作成
2. **Firestore**（Native モード）と **Storage** を有効化（ロケーションは後から変更不可）
3. **Authentication** で メール/パスワード（+必要なら Google）を有効化
4. Web アプリを追加し、構成値を `admin/.env.production` に記入
   （`admin/.env.example` の形式で、`VITE_USE_EMULATORS=false`）
5. `.firebaserc` の `default` をプロジェクト ID に変更（`npx firebase use <id>`）
6. デプロイ:

```bash
npm run build
npx firebase deploy --only firestore,storage,hosting
```

   初回の Storage デプロイで「Cloud Storage for Firebase needs an IAM Role to use
   cross-service rules. Grant the new role?」と聞かれたら **Yes** を選んでください。
   `storage.rules` は Firestore の membership を `firestore.get()` で参照するため、
   Storage のサービスエージェントに「Firebase Rules Firestore Service Agent」ロールが必要です
   （エミュレータでは不要なので、ローカルでは問題が出ません）。

## トラブルシューティング

- **`Cloud Firestore API has not been used ... or it is disabled`**:
  API 有効化の伝播待ち。1〜2分待って再実行（スクリプトは自動リトライします）
- **Storage バケット作成が 403/400**: Blaze プラン未設定。
  `https://console.firebase.google.com/project/<ID>/usage/details` で請求先をリンクして再実行
- **`gs://<ID>.appspot.com` を自分で作ろうとして「ドメイン所有確認」エラー**:
  新規プロジェクトのデフォルトバケットは `.firebasestorage.app` です。
  スクリプト（または Firebase コンソールの Storage 有効化）を使ってください
- **エミュレータが起動しない（macOS）**: システム Java 8 が原因。
  `brew install openjdk` して `PATH="/opt/homebrew/opt/openjdk/bin:$PATH"` を通す
- **admin にログインできたがスペースが作れない**: rules が未デプロイの可能性。
  `npx firebase deploy --only firestore` を再実行
- **画像アップロードで `storage/unauthorized`（owner でも失敗する）**:
  cross-service rules 用の IAM ロールが未付与です。Firebase コンソールの
  Storage → ルールに「ルールはサービス間のデータベース呼び出しを使用していますが、
  プロジェクトはこれらの呼び出しを実行するようには構成されていません」と出ていれば、
  「問題を修正」を押してロールを付与してください（反映まで数分かかることがあります）。
  手動で付ける場合は IAM で
  `service-<プロジェクト番号>@gcp-sa-firebasestorage.iam.gserviceaccount.com` に
  `roles/firebaserules.firestoreServiceAgent` を付与します

## 運用のヒント

- **ローカル検証**: `firebase emulators:start` + `VITE_USE_EMULATORS=true npm run dev`。
  本番に触らずすべての機能を試せます
- **管理 UI の更新**: リポジトリを pull → `npm run build` →
  `npx firebase deploy --only hosting`
- **rules の更新**: `npx firebase deploy --only firestore,storage`
- **バックアップ**: Firestore は `gcloud firestore export`（要 Blaze）、
  もしくは小規模なら管理 UI からモデルごとに確認できる程度のデータ量を推奨（DESIGN.md の非目標参照）
