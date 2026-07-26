# 設計方針: 汎用マルチテナント・ヘッドレスCMSへの進化

> **Note (English)**: this design document is intentionally maintained in
> Japanese as the project's source of truth and historical record. For an
> English overview, see the [README](../README.md) and the docs it links to.

> **このドキュメントの位置づけ**
> 本プロジェクト（BridgeUI CMS）を「単一ポートフォリオ専用のCMS」から「誰でも自分の
> ウェブサイト用に自由なデータ構造を定義できる汎用ヘッドレスCMS」へ進化させるための設計方針。
> 今後の実装セッションはこのドキュメントを正とし、変更する場合はまずここを更新すること。

最終更新: 2026-07-10

---

## 1. 現状（v0）と限界

v0 は Newt サービス終了（2026年10月）対応として、初期インスタンス（作者の個人サイト）の維持に必要な最小機能を実装したもの。

| 項目 | v0 の実装 | 限界 |
|---|---|---|
| モデル定義 | `packages/schema` に **コードとしてハードコード**（12モデル） | モデル追加・変更に再ビルド/デプロイが必要。他ユーザー・他サイトで使えない |
| テナント | 単一（yuji のポートフォリオ専用） | スペース/サイトの概念がない |
| コンテンツ | `contents/{modelUid}/items/{id}` | モデルUIDがグローバル名前空間で衝突する |
| 権限 | rules にメールアドレスを直書き | メンバー管理・ロールがない |
| 配信 | Firestore REST 直読み（公開read） | 下書き非公開・トークン制御ができない |

v0 の資産で汎用化後も維持するもの:

- **FieldType の語彙**（text / textarea / html / number / boolean / date / select /
  image / imageList / objectList / refList）と ImageAsset 形状
- **newt-client-js 互換の SDK 表面**（`createClient` / `getContents` / `getFirstContent`）
- 依存ゼロ・Firestore REST 直読みの配信方式（コスト最小）
- モデル定義から管理UIフォームを動的生成するアプローチ（admin は既にモデル駆動）
- エミュレータファーストの検証フロー

## 2. ゴールと非目標

### ゴール

1. **セルフサービス**: ユーザーが自分でサインアップし、スペースを作成し、
   モデル（データ構造）を GUI で自由に定義してコンテンツを入稿できる
2. **マルチテナント**: 複数ユーザー・複数サイトが同一の Firebase プロジェクトに同居できる
3. **Newt からの移行先になれる**: Newt の Space > App > Model > Field の概念に
   対応づけられ、Newt ユーザーが違和感なく移行できる
4. **既存サイトを壊さない**: 初期インスタンス（作者の個人サイト）は各フェーズを通じて動き続ける

### 非目標（明示的にやらないこと）

- Newt の完全クローン（GraphQL、Webhook連携の網羅、Appテンプレート市場などは対象外）
- WordPress のようなテーマ/レンダリング機能（ヘッドレスに徹する)
- 巨大データ（1モデル数万件〜）のスケール最適化。個人〜小規模チームのサイトが対象
- 課金・プラン管理（必要になった時点で別途設計）

## 3. 参考: Newt の構造（調査結果）

一次情報: [Newt公式ドキュメント](https://www.newt.so/docs/quick-start)、
および Newt CDN API の実測（scripts/export-newt.mjs 作成時）。

- 階層: **スペース（サイト相当）> App（コンテンツのグループ）> モデル（型）> フィールド**
- CDN API: `https://{spaceUid}.cdn.newt.so/v1/{appUid}/{modelUid}` に
  スペース単位の CDN API トークンでアクセス。`depth` で参照解決、`order` で整列
- API は2系統: **CDN API（公開コンテンツ・キャッシュあり）** と
  **Newt API（下書き含む・非キャッシュ）**
- コンテンツは `_id` と `_sys.raw.{createdAt, updatedAt, firstPublishedAt, publishedAt}`
  を持つ（= 下書き/公開ワークフローが前提の設計）
- 画像はアセットとして独立管理され、フィールドからはアセットIDで参照
  （depth により `{_id, src, fileName, width, height, altText, ...}` へ解決）
- スペースにメンバーとロール（+ Appロール）がある

この構造は本プロジェクトのドメインモデルの下敷きとする。

## 4. ドメインモデル

```
Space（= サイト/組織。テナント境界）
 ├─ Member（uid + role: owner / editor）
 ├─ ApiKey（配信用トークン。Phase 3）
 ├─ Asset（画像などのメディア。スペース内で共有）
 └─ App（コンテンツのグループ。例: "profile", "blog"）
     └─ Model（ユーザーが定義するデータ構造）
         ├─ FieldDef[]（フィールド定義）
         └─ Content（入稿データ）
```

- **Space** がテナント境界。権限・アセット・課金（将来）はスペース単位
- **spaceUid / appUid / modelUid** は Newt と同じく人間可読の識別子。
  spaceUid はグローバル一意（予約コレクションで担保）、appUid はスペース内一意、
  modelUid は App 内一意
- **モデル定義はコードではなく Firestore 上のデータ**。これが v0 からの最大の転換

## 5. Firestore データ設計

```
spaceUids/{spaceUid}                 … グローバル一意予約 { spaceId }
spaces/{spaceId}
  ├─ uid, name, createdAt
  ├─ members/{uid}                   … { role: 'owner'|'editor', email, invitedBy }
  ├─ invites/{email}                 … { role, invitedBy }（未登録ユーザー招待）
  ├─ assets/{assetId}                … ImageAsset メタデータ（Storage 実体への参照）
  └─ apps/{appId}
      ├─ uid, name, icon
      ├─ models/{modelId}
      │   ├─ uid, label, titleField, defaultOrder
      │   ├─ fields: FieldDef[]      … v0 と同じ語彙の JSON
      │   └─ schemaVersion
      └─ contents/{modelUid}/items/{contentId}
          … v0 と同じフィールド格納形式（refList=ID配列, image=ImageAsset, _sys）
```

Storage:

```
spaces/{spaceId}/assets/{assetId}/{fileName}
```

設計原則:

- **コンテンツの格納形式は v0 と同一**（refList は ID 配列、画像は ImageAsset
  オブジェクト、`_sys` は ISO 文字列）。変わるのはパスの前置きだけ。
  これにより SDK のデコード/深さ解決ロジックがそのまま使える
- モデル定義ドキュメントの `fields` は v0 の `FieldDef` と同じ JSON 語彙。
  `packages/schema` は「モデル定義の置き場」から
  「**FieldDef 型定義 + バリデータ + 並び替え等のインタープリタ**」ライブラリに役割変更
- フィールドの `uid` は作成後**変更不可**（コンテンツとの整合性のため）。
  `label` は自由に変更可。型変更は原則禁止（削除→新規作成を案内）。
  フィールド削除時は既存コンテンツのデータは残置し、表示のみされなくなる（Newt と同様の寛容さ）
- `refList` の参照先は同一 App 内のモデルに限定（v1。クロスApp参照は将来検討）

## 6. 認証・認可

- 認証: Firebase Auth（Google + メール/パスワード）。誰でもサインアップ可能
- スペース作成者が `owner`。メンバーは `members/{uid}` ドキュメントで管理
- ロール（最小2種で開始）:
  - `owner`: スペース設定・メンバー管理・モデル定義・コンテンツ全操作
  - `editor`: コンテンツとアセットの CRUD（モデル定義は不可）
- Firestore rules の骨子:

```
function member(spaceId) {
  return get(/databases/$(db)/documents/spaces/$(spaceId)/members/$(request.auth.uid));
}
match /spaces/{spaceId}/apps/{appId}/contents/{model}/items/{id} {
  allow read: if true;                        // Phase 3 までは公開read
  allow write: if member(spaceId).data.role in ['owner', 'editor'];
}
match /spaces/{spaceId}/apps/{appId}/models/{modelId} {
  allow read: if true;
  allow write: if member(spaceId).data.role == 'owner';
}
```

- rules の `get()` は 1 リクエストあたり課金・回数制限があるため、
  ホットパス（コンテンツ read）は認可不要（公開）に保つのが第一方針
- **rules で動的スキーマのバリデーションはしない**（表現力不足）。
  バリデーションは admin（クライアント）と、必要になれば Cloud Functions で行う。
  「書けるのは信頼できるメンバーだけ」なので v1 はクライアント検証で十分

## 7. コンテンツ配信（SDK）

```ts
createClient({
  projectId: string,
  spaceUid: string,      // 追加
  appUid: string,        // v0 では無視していたが意味を持つ
  host?, ssl?
})
client.getContents({ modelUid, query: { order, depth, limit, skip } })
```

- モデル定義を Firestore から読み（キャッシュ）、その `fields` を使って
  refList の深さ解決を行う（v0 はコード内スキーマ参照だった部分のみ変更）
- 互換性: v0 の「spaceUid/appUid なし」呼び出しは deprecated として
  当面 初期インスタンス（`yuji/profile`）にフォールバックさせ、既存サイトを壊さない
- **Phase 3（配信強化）**: 下書き/公開の分離が必要になった時点で
  - `_sys.status`（draft/published）を導入し、公開 SDK は published のみ返す
  - 非公開スペース・下書きプレビューには Cloud Functions の API 層 +
    スペース単位トークン（Newt の CDN API トークン相当）を導入
  - それまでは「公開read + セキュリティはwrite側のみ」で運用（個人サイト前提）

## 8. 管理UI（admin）の拡張

v0 の「モデル定義→フォーム動的生成」はそのまま活き、上に2層加わる:

1. **スペース/App管理**: スペース作成（spaceUid 予約）、メンバー招待、App 作成
2. **モデルビルダー**（このプロジェクトの核）:
   - フィールドタイプのパレットから追加、ドラッグ or 上下ボタンで並び替え
   - uid（作成時のみ）、label、required、select の options、
     objectList のサブフィールド、refList の参照先モデルを GUI で設定
   - titleField / defaultOrder の指定
   - 既存コンテンツがあるモデルの破壊的変更（uid変更・型変更）はブロック
3. コンテンツ編集画面は現行 `FieldEditor` 群を流用（スキーマの供給元が
   `@portfolio-cms/schema` の定数から Firestore 読み込みに変わるだけ）

UI 言語は日本語のまま（将来 i18n するなら文言テーブル化から）。

## 9. パッケージ構成の変更

```
packages/schema   → 型語彙（FieldDef/FieldType/ImageAsset）+
                    バリデータ + sortByOrder 等のインタープリタ。
                    ハードコードの models 配列は「yuji スペースのシードデータ」へ降格
packages/client   → spaceUid/appUid 対応 + モデル定義のランタイム取得
admin             → スペース管理・モデルビルダー追加
scripts           → seed-space.mjs（v0 の12モデル定義と contents/ 既存データを
                    spaces/yuji/apps/profile/ 配下へ移行するスクリプト）を追加
functions/        → （Phase 3 で新設）配信API・トークン検証・サーバ側バリデーション
```

## 10. 段階的ロードマップ

各フェーズ完了時に初期インスタンス（作者の個人サイト）が動作していることを受け入れ条件とする。

- **Phase 1: スキーマのデータ化（単一テナントのまま）** — ✅ 実装済み（2026-07-10）
  - モデル定義を Firestore（`spaces/yuji/apps/profile/models/*`）へ移し、
    admin/SDK がランタイムに読む構造へ変更
  - モデルビルダー UI の実装
  - シード/移行スクリプト、既存データのパス移行
  - ここまでで「自由なデータ構造」は達成（テナントは1つ）
- **Phase 2: マルチテナント化** — ✅ 実装済み（2026-07-10）
  - サインアップ、スペース作成、spaceUid 予約、メンバー招待・ロール
  - rules の membership ベース化、Storage パスのスペース分離
  - アセットのメディアライブラリ（スペース内共有・再利用）
- **Phase 3: 配信の強化**
  - draft/published ワークフロー、公開SDKの published フィルタ
  - Cloud Functions 配信API + スペーストークン（非公開コンテンツ用）
    — **MCP 用配信APIとして一部前倒し実装（2026-07-10）**: `functions/` の
    リモート MCP エンドポイント + `spaces/{spaceId}/apiKeys` のスペーストークン
    （本ドキュメント §12 の追記参照）。draft/published と汎用配信APIは未着手のまま
  - キャッシュ戦略（CDN/Hosting rewrite の検討）
- **Phase 4: 品質向上（必要に応じて）**
  - リッチテキストエディタ（html フィールドの WYSIWYG 化）
  - コンテンツのバージョン履歴、単一参照（ref）型、モデルのエクスポート/インポート
  - Webhook（ビルドトリガー）

## 11. 互換性・移行ポリシー

- コンテンツ格納形式（フィールドの JSON 形状）は**全フェーズで不変**
- v0 → Phase 1 のパス移行は一度きりのスクリプトで行い、旧パス
  `contents/{model}/items` は移行確認後に削除
- 初期インスタンスのサイト側 SDK 呼び出しは Phase 1 で `spaceUid/appUid` 明示に更新する
  （それまでは互換フォールバックで動作）
- Newt からの他ユーザー移行を見据え、scripts/export-newt.mjs を
  「任意の space/app/token を引数に取る汎用 Newt インポータ」へ一般化する（Phase 2）

## 12. 未解決の論点（実装時に判断・追記すること)

- spaceUid のグローバル一意予約のトランザクション設計（rules だけで守れるか、
  Functions を挟むか）
- Firestore の in-memory ソートの限界値の見極め（1モデル何件まで許容するか。
  超えたら defaultOrder 用の複合インデックスを動的生成できないため
  denormalized ソートキー方式を検討）
- objectList のネスト深度（v1 は1段のみ。Newt は繰り返しフィールドのネストに制限あり）
- 無料運用の範囲（Firestore/Storage 無料枠と公開readの読み取り課金の試算）

### Phase 2 実装での決着（2026-07-10 追記）

以下は Phase 2 のマルチテナント化を実装し、エミュレータ（本物の firestore.rules /
storage.rules をロード）で攻撃ケースを検証したうえで確定した結論。

**1. spaceUid のグローバル一意予約は Functions なしで rules だけで守れる（結論: クライアント batched write + getAfter）**

- 方式: 「`spaceUids/{spaceUid}` 予約 + `spaces/{spaceId}` 本体 + `members/{uid}`（owner）」
  をクライアントが**1つの batched write**で書く。rules は次で三点セットの同時成立を強制する:
  - `spaceUids/{spaceUid}`: `create` のみ許可（`update`/`delete` は常に deny なので既存予約の**横取り不可**）。
    `getAfter()` でバッチ後の `spaces/{spaceId}.uid == spaceUid` と、作成者自身が
    `members/{uid}.role == 'owner'` になることを確認。`!exists(spaces/{spaceId})` で
    既存スペースを指す予約（付け替え）を拒否。`spaceUid` は正規表現で形式も検証。
  - `spaces/{spaceId}` の `create`: `getAfter(spaceUids/{uid}).spaceId == spaceId` かつ
    owner member 同時作成を確認。`uid` は `update` で変更不可。
  - `members/{uid}` の `create`: (a) スペース作成バッチ（自分を owner、`spaces` が同バッチで
    生成されることを getAfter で確認）、(b) 招待受諾（後述）、(c) owner による追加、のみ許可。
- 検証結果（`scripts` 相当の REST 攻撃 21 ケース、全 PASS）: 既存 uid の予約横取り（create/update）、
  他人の spaceId を指す予約（単独・偽 owner 同梱バッチとも）、非メンバーの owner member 自己作成、
  editor の自己昇格、予約のみ/スペースのみの片側バッチ — すべて deny。正規の三点セットバッチのみ allow。
- **Functions は不要**。予約の一意性は Firestore の「`create` は既存ドキュメントに対して失敗する」
  性質と `getAfter()` の相互参照だけで担保できた。二重予約のレースは、負けた側の batched write が
  `create` 失敗（permission-denied ではなく already-exists 相当）になり原子的に巻き戻る。
  admin は事前に `spaceUids/{uid}` の存在チェックもするが、これは UX 用でセキュリティ境界は rules 側。

**2. 招待の発見方法（結論: `invites/{email}` + collectionGroup クエリ + token.email 一致 rules）**

- スペースの owner が `spaces/{spaceId}/invites/{email}`（doc id = 招待先メール小文字）を作成。
  表示用に `spaceUid` / `spaceName` を非正規化して持たせる。
- 招待された側はログイン後、`collectionGroup('invites')` を `where('email','==', token.email)` で
  引いて自分宛招待を発見する。rules は collectionGroup パスに対し
  `resource.data.email == request.auth.token.email` の場合のみ read を許可（他人宛は読めない）。
- 受諾は「`members/{uid}` 作成 + `invites/{email}` 削除」を**1バッチ**で。member 作成の rules は
  `request.resource.data.role == get(invites/{token.email}).data.role` を要求するため、
  **招待された role を超えた参加（editor 招待で owner 参加）は deny**。
- collectionGroup クエリ用に `firestore.indexes.json` に `members.uid` と `invites.email` の
  COLLECTION_GROUP スコープ単一フィールドインデックスを追加（同名の COLLECTION スコープと衝突するため
  fieldOverrides で明示。エミュレータは未指定でも動くが本番デプロイに必要）。
- **シード済みスペースの member doc に `uid` が無い問題**: Phase 1 の seed-space.mjs が書いた
  owner member には `uid` フィールドが無く collectionGroup に載らない。admin は SpaceLayout で
  スペースに入ったとき、自分の member doc に `uid` が欠けていれば本人権限で `{uid, email}` を
  merge 書き込みして**自己修復**する（rules は本人による uid/email のみの更新を許可）。修復後は
  スペース一覧のキャッシュを破棄して再取得する。初回だけは owner が既知の URL
  （`/s/{spaceUid}`）へ直接アクセスする必要がある。

**3. Storage rules は cross-service `firestore.get()` で membership 保護（結論: 動作確認済み）**

- 新パス `spaces/{spaceId}/assets/{assetId}/{fileName}` の write は
  `firestore.get(/databases/(default)/documents/spaces/$(spaceId)/members/$(uid)).data.role in ['owner','editor']`
  で保護。read は公開（画像配信）。サイズ上限 20MB。
- エミュレータで検証: 非メンバーの upload=403、owner の upload=200、匿名 read=200、匿名 write=403。
  cross-service get は Storage エミュレータ→Firestore エミュレータ間でも機能する。
- 旧パス `assets/**` は read のみ許可に縮退（`scripts/migrate-assets.mjs` の実体移行が済むまで残す）。
- **ホットパス（コンテンツ公開 read）には認可 get() を入れていない**（DESIGN §6 の方針を維持）。
  get() を消費するのは write と Storage の書き込みのみ。

**4. rules 全体構成（firestore.rules）**

- ヘルパ: `memberRole(spaceId)`（member doc の get）、`isOwner` / `canEdit`。
- 公開 read: `spaces` / `apps` / `models` / `contents/**/items` / `assets`（メタデータ）/ `spaceUids`。
- write: コンテンツ・アセットは `canEdit`（owner/editor）、モデル・App・スペース設定は `isOwner`。
- members: read は本人 or owner。invites: read は owner or 本人（token.email）。
- 旧 `contents/{model}/items` は read のみ残置（初期インスタンスのサイト移行完了まで）、write ルールは撤去。
  メール直書きの isAdmin は廃止。

### リモート MCP 実装での決着（2026-07-10 追記）

Phase 3「Cloud Functions 配信API + スペーストークン」を、claude.ai カスタム
コネクタ向けのリモート MCP エンドポイント（`functions/`）として一部前倒しで
実装した際の決定事項。

**スペーストークンは `spaces/{spaceId}/apiKeys/{keyId}` に sha256 ハッシュのみ保存**

- ドキュメント形状: `{ tokenHash: sha256hex, role: 'editor'|'owner', label, createdAt }`。
  平文トークン（32 バイト乱数、base64url）は発行スクリプト
  （`scripts/create-space-token.mjs`）が一度だけ表示し、どこにも保存しない。
- rules は `apiKeys` を **read/write とも全 deny**（明示 match）。照合は
  Cloud Functions（Admin SDK）だけが `collectionGroup('apiKeys')` の
  `tokenHash` 等価クエリで行う（`firestore.indexes.json` に COLLECTION_GROUP
  スコープの fieldOverride を追加）。
- **Admin SDK は rules をバイパスするため、書き込みスコープはコードで強制**:
  トークン照合で解決した `spaceId` を Store インスタンスに固定し、その配下の
  パス以外には触れない。エミュレータで「別スペースのトークンによる write が
  対象スペースに届かない（App 解決の時点で失敗し、どのスペースにも書かれない）」
  ことを確認済み。
- トークンは URL パスで受ける（`POST /mcp/t/{token}`）。claude.ai の
  カスタムコネクタがカスタムヘッダを設定できないための制約で、トークン入り
  URL はシークレット扱いとする（docs/mcp-server.md に明記）。
- 読み取り専用エンドポイント（`POST /mcp`）は認証なし・`spaceUid`/`appUid` を
  ツール引数で受けるマルチテナント構成。公開 read の範囲を一切広げない。
- 検証（Functions エミュレータ + 本物の rules/indexes）: read-only の
  list_models/get_contents、正トークンでの create/update/delete と
  validateContent 拒否、誤トークン 401、失効（--revoke）後 401、
  別スペーストークンの write 不達 — すべて確認済み。

### リモート MCP の OAuth 2.1 認可での決着（2026-07-10 追記）

claude.ai の「Connect」ボタン → CMS アカウントでログイン → 本人の membership で
read/write、を実現するため、`mcp` 関数内に **MCP 仕様の OAuth 2.1 認可サーバー**を
同居させた（`functions/src/oauth.ts`）。推奨アクセスは `POST /mcp/user`。既存 2 系統
（未認証 read-only `POST /mcp`、スペーストークン `POST /mcp/t/{token}`）は互換維持し、
スペーストークンは「ヘッドレス/自動化用」に位置づけを変更。

**Hosting 配下で配信**（`firebase.json` の rewrites）:
- cloudfunctions.net のパス構造では RFC 9728/8414 の well-known をドメイン直下に
  置けないため、`/mcp`・`/mcp/**`・`/oauth/**`・`/.well-known/oauth-*` を（catch-all
  `**` より前に）`mcp` 関数へ rewrite。正規の MCP URL は
  `https://<project-id>.web.app/mcp/user`。関数は Hosting 経由（`/mcp/...`）でも
  直叩き（`/...`）でもパスを正規化して同じルートに解決する（`oauth.mcpPath`）。

**トークン・コード設計**:
- access token（32B 乱数、TTL 1h）と refresh token（同 90 日、**ローテーション**:
  使用時に旧を失効し新規発行）は **sha256 ハッシュのみ**をドキュメント ID として
  `oauthTokens/{hash}` / `oauthRefreshTokens/{hash}` に保存。Bearer 検証はハッシュで
  直接 get（60 秒インメモリキャッシュ）。
- 認可コード（`oauthCodes/{code}`、10 分・ワンタイム）は使用時に delete して単回性を
  担保。**PKCE S256 必須**（`code_verifier` の sha256 base64url が `code_challenge`
  と一致することを検証）。
- DCR（`POST /oauth/register`、RFC 7591、認証不要）は **public client**（secret なし・
  `token_endpoint_auth_method: none`）。`redirect_uris` は https または
  `http://localhost` / `http://127.0.0.1`（任意ポート）のみ許可。
- コレクション `oauthClients` / `oauthCodes` / `oauthTokens` / `oauthRefreshTokens`
  はルートに置き、`firestore.rules` で **read/write とも全 deny**（Admin SDK のみが
  触る）。TTL ポリシーはなく、期限切れは都度チェック + 遭遇時 delete で済ませる。

**ログイン画面**（`GET /oauth/authorize` が HTML を直接返す）:
- Firebase Web SDK（compat CDN）で **Google ポップアップ + メール/パスワード**
  サインイン。Web 設定のうち apiKey は公開値だが、関数 env `CMS_WEB_API_KEY` で
  受ける（`authDomain` はプロジェクト ID から導出）。日本語 + 英語併記の承認 UI。
- サインイン成功で得た Firebase **ID トークン**を `POST /oauth/approve` に送り、
  Admin SDK（`verifyIdToken`）で uid を確定 → 認可コードを発行して
  `redirect_uri?code=...&state=...` を JSON で返し、画面 JS が遷移する。

**認可モデル（write ツール）**:
- `/mcp/user` は read（公開・`RestContentStore`）と write（`AdminContentStore`）を
  多テナントで登録。write は呼び出しごとに `spaceUid` → `spaceId` を解決し、
  `spaces/{spaceId}/members/{uid}.role` が owner/editor のときのみ許可（非メンバーは
  isError で「あなたはこのスペースのメンバーではありません」）。解決結果は 60 秒
  キャッシュ。Bearer 無し/無効は **401 + `WWW-Authenticate: Bearer resource_metadata=...`**
  を返し、claude.ai がここから OAuth フローを開始する。

**検証（Functions + Firestore + Auth エミュレータ、疑似 claude.ai クライアント）**:
31 項目すべて PASS。素の `/mcp/user` 401 + resource_metadata、protected-resource →
authorization-server ディスカバリ、DCR（不正 redirect_uri 拒否含む）、authorize の
HTML、PKCE トークン交換、Bearer 付き initialize/tools/list/create→delete、拒否系
（不正 code_verifier / code 再利用 → invalid_grant、不正 Bearer 401、非メンバーの
write → isError、refresh ローテーション + 旧 refresh 再利用 → invalid_grant）、
既存 `/mcp`・`/mcp/t/{token}` の回帰。

### MCP モデル管理ツールでの決着（2026-07-26 追記）

`create_model` / `update_model` / `delete_model` を `packages/mcp/src/core.ts` の
`registerModelTools()` に追加し、stdio サーバーとリモート MCP（`functions/`）で共有した。

- **権限はコンテンツ書き込み（owner/editor）と異なり owner 専用**:
  - stdio 経路: firestore.rules（モデルの write は `isOwner` のみ許可済み）に委ねる。
  - リモート経路（Admin SDK、rules バイパス）: `functions/src/index.ts` に
    `MODEL_WRITE_ROLES = ['owner']` を追加し、コードで明示チェックする。
    - `POST /mcp`（未認証・読み取り専用）: モデルツールは登録しない。
    - `POST /mcp/t/{token}`: `token.role` が `owner` のときだけ `registerModelTools`
      を追加登録（`editor` トークンにはツール自体を見せない）。
    - `POST /mcp/user`（OAuth）: 常にツールを登録し、呼び出しごとに
      `spaceUid` → `spaceId` → `members/{uid}.role` を解決して `owner` 以外は
      isError（「モデル操作には owner 権限が必要です」）。既存の write 用
      `getStore` と同じ構造で、閾値だけ owner にしている。
- 業務ルール（モデル uid・フィールド type の不変性、コンテンツが残っているモデルの削除禁止）は
  `packages/schema`（`validateModelUpdate`）と `registerModelTools` 側の
  `countContents` ガードで共通実装し、MCP 経路すべてでサーバー側強制される。
- `functions/src/store.ts` の `AdminContentStore` は `ModelStore`
  （`findModel` / `writeModel` / `deleteModel` / `countContents`）も実装する。
  インターフェースは `spaceUid`/`appUid` を毎回引数に取るが、`AdminContentStore`
  自体はコンストラクタで既に単一の space/app に固定されている（呼び出しごとに
  `getStore(args)` が作り直す）ため、実装は渡された uid を使わず既存の
  `this.spaceId` / `getAppId()`（コンテンツ側と同じキャッシュ付き解決）を再利用している。
