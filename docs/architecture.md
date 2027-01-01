# アーキテクチャ

## 全体像

Fabables は Tauri 2 のデスクトップアプリです。画面は WebView の中の React、ファイル操作・DB・3D ファイルの解析・外部 API 呼び出しは Rust が受け持ちます。Mac 版には、Finder で 3MF のサムネイルとプレビューを出す Quick Look 拡張（Swift）が埋め込まれます。

```mermaid
flowchart LR
  subgraph WebView["画面（desktop/src）"]
    F[features/ 各画面] --> A[actions.ts]
    F --> S[store.tsx<br/>Snapshot と索引]
    A --> API[api.ts]
    S --> API
    T[three/<br/>Viewer・サムネイル] --> API
  end
  API -- invoke --> L
  subgraph Rust["バックエンド（desktop/src-tauri/src）"]
    L[lib.rs<br/>コマンド・起動処理] --> DB[db.rs]
    L --> LIB[library.rs]
    L --> M[mesh.rs]
    L --> TO[tools.rs]
    L --> SI[sites.rs]
    L --> AI[ai.rs]
  end
  DB --> SQL[(fabables.sqlite)]
  LIB --> FS[(~/Fabables)]
  TO --> CACHE[(キャッシュ<br/>サムネイル)]
  SI --> EXT1[Printables / MakerWorld]
  AI --> EXT2[Anthropic API]
  AI -- Mac --> HELPER[ai-helper/<br/>Apple Intelligence]
  TO --> FSU[Flash Studio]
  QL[QuickLook/<br/>Swift 拡張] -. 3MF を読む .-> FS
```

| フォルダ | 中身 |
|---|---|
| `desktop/src/` | 画面（React 18 + MUI 6 + three.js） |
| `desktop/src-tauri/src/` | Rust のバックエンド |
| `desktop/src-tauri/ai-helper/` | Apple Intelligence を呼ぶ補助プログラムの Swift ソース（Mac だけ。`tauri.macos.conf.json` で同梱） |
| `desktop/src-tauri/tauri.conf.json` | ウィンドウ、asset プロトコルの範囲、バンドルの設定 |
| `desktop/src-tauri/capabilities/default.json` | 画面に許す Tauri の権限（`core:default`・`dialog:default`・`drag:default`） |
| `desktop/src-tauri/Info.plist` | アプリの Info.plist に混ぜる 3MF の型宣言（`org.3mfconsortium.3mf`）。Quick Look 拡張が 3MF を受け取るために要る |
| `QuickLook/` | Quick Look 拡張の Swift ソース |
| `scripts/` | ビルド・確認・ローカル CI のスクリプト（[development.md](development.md)） |

### なぜ Tauri + React か

もとは SwiftUI + SwiftData の Mac 専用アプリでした。Windows でも使うために作り直すとき、Flutter と比べて Tauri + React を選びました。

- 中心機能の 3D プレビューを three.js で作れる。Flutter には実用的な 3D 表示の部品がなかった。
- `.app` が小さい（約 11MB。Flutter 版の試作は約 45MB）。
- Quick Look 拡張は Apple の仕組みなので、どの技術を選んでも Swift のまま残る。

## 画面（`desktop/src`）

### データの流れ

画面は DB の中身を 1 回で丸ごと読み、それを描きます。

1. `store.tsx` の `StoreProvider` が起動時に `api.snapshot()` を呼び、全テーブルの内容（`Snapshot`）を受け取る。
2. `buildLibrary()` が「モデル ID → ファイル」「タグ → モデル」「コレクションの親子」などの索引を作り、`useLib()` で配る。
3. 変更はすべて `run(fn)` を通す。`fn` で Rust のコマンドを呼び、終わったら `snapshot` を読み直す。失敗はトースト（Snackbar）で知らせ、例外は投げない。
4. ウィンドウにフォーカスが戻るたびに読み直す（Finder など別のアプリでの変更を拾うため）。

DB が正で、画面側に二重の状態は持ちません。表示の好み（テーマ、一覧の表示形式・並び順など）だけは `localStorage` に置きます（[data.md](data.md#画面の設定localstorage)）。

### ファイル構成

| ファイル | 役割 |
|---|---|
| `main.tsx` | MUI のテーマ（ライト / ダーク / システム）、`DialogsProvider`・`StoreProvider` の組み立て |
| `App.tsx` | 骨組み。サイドバー、本体の切り替え（`View`）、ウィンドウへのファイルのドロップ |
| `api.ts` | Rust コマンドの型付き呼び出し口。画面からはここ以外で `invoke` しない |
| `store.tsx` | `Snapshot` と索引、`run` / `reload` / `notify`、今の画面（`View`）と開いているモデル |
| `actions.ts` | 複数の画面から呼ぶ操作（タグの付け外し、取り込み、削除の確認、外部アプリ連携、ZIP 書き出し） |
| `domain.ts` | 画面に依存しない決まりごと（ステータス、拡張子、タグの表記ゆれ判定、見積もりの式、プリンターのひな形、書式） |
| `dragout.ts` | ファイルの行をスライサーや Finder / エクスプローラーへドラッグして渡す（`@crabnebula/tauri-plugin-drag`） |
| `themeColors.ts` | テーマの基本色 |
| `components/ui.tsx` | 確認・入力ダイアログ、`ModelThumb`、ステータスチップ、星、タグ入力、欄の枠 |
| `components/fields.tsx` | 入力が止まってから（600ms）か、フォーカスが外れたときに保存する欄 |
| `features/` | 画面ごとの部品（下表） |
| `three/` | 3D プレビューとサムネイル |

`features/` の中身です。

| ファイル | 画面 |
|---|---|
| `Library.tsx` | ライブラリ一覧（グリッド / 詳細 / リスト）、検索・絞り込み・並べ替え |
| `shared.tsx` | 一覧系で共有するカード、選択、右クリックの一括操作、体積と印刷時間の予測 |
| `ModelDetail.tsx` | モデル詳細（プレビュー、ファイル、ステータス、タグ、コレクション、推奨設定、AI のタグ提案） |
| `DetailParts.tsx` | 詳細の部品（バージョン、配布ページからの取り込み、共有カード） |
| `ModelPreview.tsx` | 3D プレビューの操作 UI |
| `Records.tsx` | 印刷記録の入力、詳細の「印刷ログ」「見積もり」、プリンター追加 |
| `Ledger.tsx` | 印刷台帳（履歴・プリンター・フィラメント） |
| `GCode.tsx` | G-Code 一覧 |
| `Tags.tsx` | タグ一覧、タグごとのモデル、表記ゆれの整理、AI での一括タグ付け |
| `Collections.tsx` | コレクションの中身 |
| `Duplicates.tsx` | 重複ファイルと似た名前のモデル |
| `Discover.tsx` | 「モデルを探す」ダイアログ |
| `Settings.tsx` | 設定ダイアログ |

### 画面と Rust コマンドの対応

`api.ts` のメソッドは `lib.rs`（AI 関係は `ai.rs`）の `#[tauri::command]` と 1 対 1 で対応します。引数は camelCase で渡し、Tauri が snake_case に直します。

| 分類 | コマンド |
|---|---|
| 読み出し | `snapshot`、`app_info` |
| モデル | `create_model`、`update_models`、`delete_models`、`create_variant` |
| タグ | `create_tag`、`attach_tag`、`detach_tag`、`rename_tag`、`merge_tags`、`delete_tags` |
| コレクション | `create_collection`、`collection_models`、`export_collection` |
| 汎用の行操作 | `insert_row`、`update_row`、`delete_rows`、`filament_action` |
| 印刷記録 | `save_record`、`delete_records` |
| ファイル | `import_paths`、`move_files`、`delete_files` |
| 3D | `load_mesh`、`mesh_stats` |
| 重複 | `scan_duplicates` |
| Web から取り込み | `fetch_page`、`import_page_image` |
| サムネイル | `image_thumb`、`model_thumb`、`save_model_thumb` |
| OS 連携 | `reveal`、`open_path`、`open_url`、`flash_studio_status`、`flash_studio_open` |
| AI | `ai_status`、`ai_set_key`、`ai_suggest_tags`、`ai_tag_cleanup` |

更新系のコマンドは、変えてよい列を Rust 側で決めています。`update_models` は `MODEL_COLS`、`update_row` / `insert_row` は `editable()` に挙げた列だけを受け付け、それ以外はエラーにします（`db::patch`）。

## 言語（i18n）

画面の文言は react-i18next で日本語 / 英語を切り替える。

- 文言は `desktop/src/i18n/en.ts`（キーの形の正）と `ja.ts`。`ja.ts` は型で `en.ts` と同じ形を強制するので、キーの漏れは `tsc` で落ちる。数で変わる英文は `_one` / `_other`（日本語は `_other` だけ）。
- 言語は OS の言語（Rust の `system_locale` コマンド）に合わせ、設定画面で固定もできる（`localStorage` の `appearance.language`）。
- Rust から画面に出すエラーは文言ではなくコードで返す（`src-tauri/src/err.rs` の `err!`）。`api.ts` の `invoke` が `errors.<code>` で訳してから投げる。OS・SQLite 由来のエラーと開発者向けの内部エラーは文字列のまま。
- AI へのプロンプト（`ai.rs`）と Quick Look 拡張は日本語のまま。

## バックエンド（`desktop/src-tauri/src`）

| ファイル | 役割 |
|---|---|
| `main.rs` | エントリポイント（`fabables_lib::run()` を呼ぶだけ） |
| `lib.rs` | 全コマンドの定義、起動処理（`setup`）、`AppState`（DB 接続・ライブラリの場所・キャッシュの場所）、トランザクションの補助、コレクションの ZIP の構成 |
| `db.rs` | スキーマ、接続を開く処理（WAL）、`snapshot` の全件読み出し、許可した列だけを更新する `patch` |
| `library.rs` | `~/Fabables` 以下のファイル操作。取り込み（ZIP・フォルダの展開）、移動、ゴミ箱への削除、種類の判定、起動時の再分類と未登録ファイルの登録、G-Code ヘッダの解析 |
| `mesh.rs` | STL（バイナリ / ASCII）・OBJ・PLY・3MF を三角形の列にする。体積・寸法の計算と、画面へ渡すバイナリ形式への変換 |
| `tools.rs` | 重い処理の寄せ集め。重複検出（SHA-256）、ZIP 書き出し、画像サムネイル、3D サムネイルの保存先、Flash Studio 連携 |
| `sites.rs` | Printables（GraphQL）と MakerWorld（公開 API）からのモデル情報の取得、画像のダウンロード |
| `ai.rs` | Apple Intelligence（Mac）か Anthropic API でのタグ提案とタグ整理、API キーの保存 |

DB 接続は 1 本で、`Mutex` で守っています。重い処理（取り込み、メッシュの読み込み、重複検出、ZIP 書き出し、サムネイル）は `spawn_blocking` で別スレッドに逃がし、メッシュの統計と重複のハッシュ計算は `rayon` で並列にしています。

## ディスクと DB の同期

ファイルの実体は `~/Fabables`、メタデータは SQLite に置きます。置き場所の詳細は [data.md](data.md) にあります。

### フォルダ構成

```
~/Fabables/
  <モデルのフォルダ>/          ← models.folder_name
    models/                    ← kind = model（STL / 3MF / OBJ / STEP / AMF / PLY）
    gcode/                     ← kind = gcode（.gcode / .gx / .g / .bgcode / .gcode.3mf）
    images/                    ← kind = image（PNG / JPEG / GIF / WebP / HEIC）
    files/                     ← kind = other（それ以外）
  _gcode/                      ← どのモデルにも属さない G-Code（作品なし）
```

ファイルの種類は拡張子で決めます（`library::kind_of`）。`.gcode.3mf` は Orca 系スライサーのスライス済みプロジェクトなので、3MF でも G-Code として扱います。

### アプリ経由の操作

ディスクと DB は Rust のコマンドが同時に更新します。

- **取り込み**（`import_paths`）: ZIP は一時フォルダに展開し、フォルダは再帰で中身を集めます（隠しファイルと `__MACOSX` は除く）。同名のファイルがあれば `名前 2.stl` のように番号を付けてコピーし、`files` に行を足します。G-Code はこのときヘッダから印刷時間とフィラメント量を読みます。取り込み全体は 1 つのトランザクションです。
- **取り込み先**（`ImportTarget`）: `auto` は G-Code だけなら作品なし、それ以外は新しいモデルを作ります。`model` は指定したモデルに、`loose` は G-Code だけを作品なしで取り込みます。`auto` のとき、モデル名は最初のパスの名前から付け、`名前 - 1234567` の形なら Printables の URL も設定します。
- **移動**（`move_files`）: ディスク上も移動します。`rename` できない（別ボリューム）ときはコピーしてから消します。
- **削除**: ファイルもモデルのフォルダも OS のゴミ箱に移します（`trash` クレート）。見つからないファイルは DB からだけ消します。

### 起動時の処理

`lib.rs` の `setup` が、DB を開いた直後に 2 つの処理を走らせます。

1. `library::reclassify`: 判定規則が変わって種類が合わなくなったファイルを、正しいサブフォルダへ移して付け直す（例: GIF を画像として扱うようにしたとき）。
2. `library::adopt_untracked`: 既存のモデルのフォルダの `models/`・`gcode/`・`images/`・`files/` 直下にあって DB に無いファイルを登録する（Finder やエクスプローラーで直接入れたもの）。ファイルの種類とサブフォルダが合わないものは無視します。

どちらも失敗しても起動は続けます。次のものは拾いません。

- `~/Fabables` に新しく作ったフォルダ（モデルとしては登録されない）
- `_gcode/` に直接置いたファイル
- ディスクから消えたファイル（DB には残り、プレビューやサイズ計算で見つからない扱いになる）

ウィンドウにフォーカスが戻ったときは `snapshot` を読み直すだけで、ディスクの走査はしません。

## 3D プレビューとサムネイル

### プレビュー

```
three/Viewer.tsx ──api.loadMesh(path)──▶ lib.rs load_mesh ──▶ mesh::load ──▶ mesh::encode
       ▲                                                                       │
       └──────────── three/mesh.ts decode（ArrayBuffer → BufferGeometry）◀───────┘
```

- 3D ファイルの解析は Rust（`mesh.rs`）で行います。対応は STL（バイナリ / ASCII）・3MF・OBJ・PLY です。`.gcode.3mf` は対象外です。
- 3MF はメッシュ、コンポーネント（Production 拡張の `p:path` による別ファイル参照を含む）、build の transform に対応します。ビルドアイテムが 1 つで中身が複数のコンポーネントなら、コンポーネントごとにパーツとして分けます。色とマテリアルは読みません。
- 結果は JSON ではなくバイナリで返します（`tauri::ipc::Response`）。形式は「パーツ数 u32」に続けて、パーツごとに「名前の長さ u32・名前（UTF-8）・4 バイト境界までの 0 埋め・三角形数 u32・f32 × 9 × 三角形数」（リトルエンディアン）です。
- 画面側（`three/mesh.ts`）はこれを `BufferGeometry` にし、150 万三角形未満なら頂点を結合してから法線を計算します。直近 6 件をメモリに持ちます。
- `Viewer.tsx` は描画器を 1 つだけ作り、カメラが動いているときか表示が変わったときだけ描きます。視点（斜め・上・正面・横）、表示モード（ソリッド・ワイヤー・透過）、グリッド、パーツの切り替え、寸法と頂点数・三角形数の表示があります。モデルは Z-up として読み、底面を床に置きます。

### 体積と寸法

`mesh_stats` が複数のパスをまとめて受け取り、寸法・三角形数・体積（原点との符号付き四面体体積の和の絶対値）を返します。結果はファイルのパス・サイズ・更新時刻をキーに `mesh_cache` テーブルにキャッシュします。閉じていないメッシュでは体積が不正確になります。

画面側（`features/shared.tsx` の `useMeshStats`）は 30ms の間に来た問い合わせをまとめて 1 回で投げ、結果をメモリに持ちます。

### 一覧のサムネイル

`components/ui.tsx` の `ModelThumb` は、画面に入ったときに次の順で表紙を決めます。

1. モデルの `thumbnail_file_name` に指定した画像、無ければ最初の画像 → `image_thumb` が縮小した JPEG をキャッシュフォルダの `images/` に作る（パス・更新時刻・サイズ・最大辺からのハッシュがファイル名）。
2. 画像が無ければ、最初の 3D ファイル → `three/thumbs.ts` が画面側で three.js を使って 256px の PNG を描き、`save_model_thumb` で Rust に渡してキャッシュフォルダの `models/` に保存する。次回からはファイルを読むだけです。キーはパス・更新時刻・プレビュー色。
3. どちらも無ければアイコン。

3D のサムネイルは描画器 1 つで順番に描きます。`save_model_thumb` はバイト列をそのまま受け取り（保存先は `x-path` ヘッダ）、キャッシュフォルダの外へは書かせません。

画面はローカルファイルを Tauri の asset プロトコル（`convertFileSrc`）で読みます。許可している範囲は `$HOME/Fabables/**` と `$APPCACHE/**` だけです（`tauri.conf.json`）。

## Quick Look 拡張（Mac）

`QuickLook/` の Swift ソースから、2 つの App Extension を作ります。

| 拡張 | 拡張ポイント | 主クラス | ソース |
|---|---|---|---|
| `FabablesQLThumbnail` | `com.apple.quicklook.thumbnail` | `ThumbnailProvider` | `Thumbnail.swift` |
| `FabablesQLPreview` | `com.apple.quicklook.preview` | `PreviewViewController` | `Preview.swift` |

共通のソースは次の 3 つです。

- `ThreeMF.swift`: 3MF を SceneKit のノードにする最小実装（メッシュ・コンポーネント・transform。色は無視）
- `SceneStage.swift`: 色・カメラ・光の設定とスナップショット
- `Shared.swift`: 埋め込みサムネイルの取り出し（`/usr/bin/unzip -p`）と描画

サムネイルは、3MF に埋め込まれた画像（`Metadata/thumbnail.png`・`Metadata/plate_1.png` など）があればそれを使い、無ければ形状を描きます。プレビュー（スペースキー）は形状を回して見られる `SCNView` で、読めなければ埋め込み画像を出します。

`scripts/build-quicklook.sh` は Xcode プロジェクトを使わず、`swiftc` で直接ビルドします（`-application-extension`、ターゲットは今の CPU の `macos14.0`）。拡張ごとに Info.plist を書き、App Sandbox の entitlements を付けてアドホック署名し、`.app` の `Contents/PlugIns/` に置きます。拡張の bundle ID は `dev.karuhi.fabables.FabablesQLThumbnail` / `dev.karuhi.fabables.FabablesQLPreview` です。対象の型は `org.3mfconsortium.3mf` で、アプリ側の Info.plist でこの型を宣言しています。
