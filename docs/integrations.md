# 外部サービスとの連携

Fabables は基本的にローカルで完結します。ネットワークに出るのは、次の操作をしたときだけです。

| 連携先 | いつ通信するか | 実装 |
|---|---|---|
| Anthropic API | AI でタグを提案・整理したとき（Mac で Apple Intelligence が使えるときは通信しない） | `desktop/src-tauri/src/ai.rs` |
| Printables | モデルの URL から情報や画像を取り込んだとき | `desktop/src-tauri/src/sites.rs` |
| MakerWorld | 同上 | `desktop/src-tauri/src/sites.rs` |
| Google 検索 | 「モデルを探す」で検索したとき（既定のブラウザで開くだけ） | `desktop/src/features/Discover.tsx` |

Flash Studio との連携はローカルのアプリを開くだけで、通信はしません。

## Apple Intelligence（Mac）

Mac で Apple Intelligence が使えるとき（macOS 26 以降・対応機種・システム設定でオン）は、タグの提案と整理をオンデバイスのモデル（FoundationModels）で行います。通信も API キーも要りません。使えないときは下の Anthropic API に切り替わります（キーがあれば）。Windows は常に Anthropic API です。

Rust からは Swift のフレームワークを直接呼べないので、小さな補助プログラム `desktop/src-tauri/ai-helper/main.swift` をアプリに同梱しています。

- ビルド: `build.rs` が Mac でだけ `swiftc` でビルドし、`binaries/fabables-ai-<target>` に置く。`tauri.macos.conf.json` の `externalBin` で `.app` の `Contents/MacOS/fabables-ai` に入る（開発時は `target/debug/` に置かれる）。
- 呼び方: `ai.rs` の `apple::call()` が `fabables-ai <status|suggest|cleanup>` を起動し、標準入力に JSON を渡して標準出力の JSON を受け取る。
- 提案は Claude と同じ指示文を使い、文脈が短い（約 4000 トークン）ので渡す量を減らす（メモ 600 文字、ファイル名 20 件、既存タグ 200 件）。
- 整理は、オンデバイスのモデルが一度に全体を判断すると外れが多いので、候補を出す → 1 組ずつ向きを入れ替えて 2 回確かめる → 1 件だけのタグの品詞を聞く、と分けている。タグが多いと時間がかかる。

## Anthropic API

### 何に使うか

タグの提案と整理に Claude を使います。機能の説明は [features.md](features.md#ai-でタグを提案整理) にあります。

| コマンド | 用途 | 送る内容 |
|---|---|---|
| `ai_suggest_tags` | 1 モデルのタグを 3〜6 個提案 | モデル名、作者、推奨素材、ファイル名（30 件まで）、メモ（1500 文字まで）、付いているタグ、既存のタグ一覧（使用数の多い順に 400 件まで） |
| `ai_tag_cleanup` | 統合できるタグの組と、曖昧なタグを挙げる | すべてのタグ名と使用数 |

モデルのファイルそのものや画像は送りません。

### 呼び出し方

`ai.rs` の `ask()` が、Messages API（`POST https://api.anthropic.com/v1/messages`）を `reqwest` で直接呼びます。SDK は使っていません。

- モデル: `claude-opus-5-5`（定数 `MODEL`）
- `max_tokens`: 16000
- `output_config`: `effort: "low"`（分類程度の作業なので浅く考えさせて速く返す）と、JSON Schema による構造化出力（`format.type: "json_schema"`）
- `fallbacks: "default"`（安全側の判定で断られたとき、API 側で別のモデルに回す）
- ヘッダ: `x-api-key`、`anthropic-version: 2026-10-21`、`anthropic-beta: server-side-fallback-2026-07-01`
- タイムアウト: 180 秒

応答のテキストを JSON として読み、Rust 側でも結果を絞ります。タグ提案は 20 文字以下のものを 6 個まで、タグ整理は一覧に無い表記（AI が書き換えたもの）を捨てます。画面側では、提案を既存のタグの表記に寄せ、付いているものを除きます。

エラーは日本語のメッセージにして画面に出します（401 は「API キーが正しくありません」、429 は利用上限、503 / 529 は混雑、`stop_reason` が `refusal` / `max_tokens` のときもそれぞれ）。

### API キーの渡し方（今の実装）

キーは次の順に探します（`ai.rs` の `api_key()`）。

1. OS の資格情報ストア（`keyring` クレート）。サービス名 `dev.karuhi.fabables`、アカウント名 `anthropic-api-key`。
   - Mac: キーチェーン
   - Windows: 資格情報マネージャー
2. 環境変数 `ANTHROPIC_API_KEY`

アプリの「設定」→「AI（タグの提案・整理）」で入力したキーは 1 の資格情報ストアに保存します（`ai_set_key`）。空にして保存すると削除します。キーは DB やファイルには書きません。

`ai_status` は使えるかどうか、実際に使うもの（`provider`: `apple` / `claude`）、Mac で Apple Intelligence が使えない理由（`appleReason`）、環境変数から読んでいるか（資格情報ストアに無く環境変数にある）を返します。Apple Intelligence を使っているときは、設定画面はキーの入力欄を出しません（保存済みのキー（`keyStored`）の削除だけできます）。環境変数を使っているときは、設定画面は入力欄の代わりにその旨を出します。

どちらも使えないときは、AI の機能のボタンの代わりに「設定画面で AI を使えるようにすると使える」という案内を出します。

キーは [Claude Console](https://platform.claude.com/settings/keys) で作れます（設定画面からもリンクしています）。API の利用料はキーの持ち主にかかります。

### 今後の方向

API キーは、キーチェーンや環境変数に頼らず、アプリ内の設定画面で設定・管理する形に寄せていく予定です。今も設定画面から入力はできますが、保存先が OS の資格情報ストアであること、環境変数が優先されると画面から変えられないことなど、利用者から見えにくい部分があります。[roadmap.md](roadmap.md) も見てください。

## Printables

`sites.rs` の `printables()` が、Printables の GraphQL エンドポイント（`POST https://api.printables.com/graphql/`）に、次のクエリを送ります。

```graphql
query Print($id: ID!) {
  print(id: $id) {
    id name summary
    user { publicUsername handle }
    image { filePath }
    tags { name }
    category { name }
    nozzleDiameters layerHeights
    materials { name }
  }
}
```

- 対応する URL: `printables.com/model/<数字>`（`printables.com/de/model/...` のような言語付きも可）。
- 取り込む情報: 名前、作者（`publicUsername`、無ければ `handle`）、概要、カテゴリ、タグ、ノズル径と積層ピッチ（`0.15 / 0.28mm` のように整形）、素材。
- 画像: `https://media.printables.com/` の上の縮小版（`<dir>/thumbs/inside/1280x960/jpg/<stem>.jpg`。Web 版と同じ規則）を先に試し、取れなければ原寸を使います。
- 非公開や削除済みのモデルは「見つかりません」のエラーにします。

ZIP の名前が `名前 - 1234567` の形のときに、この番号を Printables の ID とみなして URL を作る処理もあります（取り込み時とモデル詳細）。この処理は通信しません。

## MakerWorld

`sites.rs` の `makerworld()` が、`GET https://makerworld.com/api/v1/design-service/design/<ID>` を呼びます。

- 対応する URL: `makerworld.com/models/<数字>`（言語付きも可。`#profileId-...` は無視）。
- 取り込む情報: 名前（`title`）、作者（`designCreator.name`、無ければ `handle`）、概要（HTML から段落と改行だけを残したテキスト）、最初のカテゴリ、タグ、ノズル径、素材。
- ノズル径と素材は、既定のプロファイル（`defaultInstanceId` の instance）から読み、無ければ全プロファイルから集めます。
- 積層ピッチは構造化された形で取れないので、空のままにします。
- 画像は `coverUrl` を使います。
- 404 や `id` の無い応答は「見つかりません」のエラーにします。

### 共通

- どちらも User-Agent は `Fabables/1.0 (+https://github.com/karuhi/fabables)` です。ブラウザを装わず、アプリ名と連絡先を名乗ります（ブラウザ風の UA は Cloudflare に弾かれます）。タイムアウトは 20 秒です。
- 実際に取れるかは `desktop/src-tauri` で `cargo test --lib sites::tests::live_fetch -- --ignored` を実行すると確かめられます。各サイトに 1 件ずつ取りに行きます。
- 画像は一時フォルダにダウンロードしてから、通常の取り込みと同じ処理でモデルの `images/` に入れ、一時フォルダを消します。
- 取得はユーザーが「ページの情報を取り込む」を押したときに 1 件ずつ行うだけで、定期的な取得や一括の取得はしません。

### 利用規約について

Printables と MakerWorld の API は、どちらも公式に公開・文書化されたものではありません。Web サイト自身が使っているエンドポイントを呼んでいるため、予告なく変わったり使えなくなったりすることがあります。利用する人は、各サイトの利用規約と各モデルのライセンスに従ってください。

2026-12 時点での規約の確認結果です。

- **Printables**: [利用規約](https://www.prusa3d.com/page/printables-com-terms-of-service_231249/)に API やスクレイピングを直接扱う条項はありません。ただし、あわせて適用される [Prusa の Web サイト共通規約](https://prusa3d.com/page/general-terms-and-conditions-of-use-of-the-prusa-websites_231226)の Art. 9 は、手動・自動を問わない無断の抽出と、サービスに不当な負荷をかけるツールを禁じています。コンテンツは個人利用とコミュニティ内での共有のためのもので、再配布や商用利用はできません。
- **MakerWorld**: 公開 API はありません。Terms of Use の原文は自動取得では読めなかったため、未確認です。Bambu Lab の関連規約には自動手段でのアクセスを禁じる条項があり、運営は無断転載や自動アクセスに厳しい姿勢をとっています。投稿モデルの標準ライセンスは CC ではなく、独自の「Standard Digital File License」です。

これを踏まえて、Fabables は次の方針で作っています。機能を足すときもこの範囲を守ります。

- 取得はユーザーが URL を貼って操作したときに 1 件ずつ行う。巡回、一括の再取得、バックグラウンドでの更新はしない
- 取るのは個人のライブラリに要るメタデータとカバー画像 1 枚だけ。モデルファイルやギャラリー全体は取らない
- ブラウザを装ったり、bot 対策を回避したりしない。取れなくなったら手入力で補う
- 取得した情報や画像を他人に渡す機能（共有、同期、エクスポートでの同梱）は作らない

## Google 検索（モデルを探す）

「モデルを探す」ダイアログは、次の形の URL を作って既定のブラウザで開くだけです（`open_url` コマンド。`http://` / `https://` 以外は開かない）。

```
https://www.google.com/search?q=<キーワード> (site:makerworld.com OR site:printables.com OR site:thingiverse.com)
```

1 サイトを選んだときは、そのサイトの `site:` だけを付けます。API キーや検索エンジン ID は使わず、アプリが検索結果を読むこともありません。各サイトのトップページを開くボタンもあります。

## Flash Studio

FLASHFORGE のスライサー Flash Studio（Orca-Flashforge）と連携します（`tools.rs`）。

| | Mac | Windows |
|---|---|---|
| インストールの検出 | `mdfind "kMDItemCFBundleIdentifier == 'com.flashforge.orca-flashforge'"` | `%ProgramFiles%\Flashforge\Flash Studio\flash-studio.exe` か `%ProgramFiles%\Orca-Flashforge\orca-flashforge.exe` があるか |
| ファイルを開く | `open -b com.flashforge.orca-flashforge <ファイル…>` | 見つけた exe にファイルを渡して起動 |
| 書き出し先 | `~/Library/Application Support/Orca-Flashforge/Orca-Flashforge.conf` | `%APPDATA%\Orca-Flashforge\Orca-Flashforge.conf` |

書き出し先は、設定ファイル（JSON）の `app.last_export_path` を読みます。スライス結果を取り込むときのファイル選択ダイアログの初期フォルダに使います。

Mac / Windows 以外ではインストールされていない扱いになります。ほかのスライサーとは専用の連携はなく、ファイルの行をドラッグして渡します。

## OS との連携

外部サービスではありませんが、次の OS の機能を使います。

| 機能 | 使っているもの |
|---|---|
| ファイル / フォルダを開く、Finder / エクスプローラーで表示、URL を開く | `tauri-plugin-opener`（Rust 側から呼ぶ） |
| ファイル選択・保存ダイアログ | `tauri-plugin-dialog` |
| ファイルをアプリの外へドラッグ | `@crabnebula/tauri-plugin-drag` |
| ゴミ箱への移動 | `trash` クレート |
| API キーの保存 | `keyring` クレート（macOS Keychain / Windows 資格情報マネージャー） |
| 共有カードのコピー | WebView の Clipboard API |
