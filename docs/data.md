# データ

Fabables のデータは 3 か所に分かれています。

| 何 | 場所 | 中身 |
|---|---|---|
| ライブラリ | `~/Fabables`（Windows は `%USERPROFILE%\Fabables`） | モデル・G-Code・画像などのファイルの実体 |
| DB | アプリのデータフォルダの `fabables.sqlite` | モデルの情報、タグ、コレクション、印刷記録、プリンター、フィラメントなど |
| キャッシュ | アプリのキャッシュフォルダ | 一覧のサムネイル（消しても作り直される） |

このほか、Anthropic の API キーは OS の資格情報ストアに（[integrations.md](integrations.md#anthropic-api)）、画面の表示設定は WebView の `localStorage` に置きます。

## 置き場所

アプリのデータフォルダとキャッシュフォルダは、Tauri の `app_data_dir()` / `app_cache_dir()` が bundle ID（`dev.karuhi.fabables-desktop`）から決めます。

| | Mac | Windows |
|---|---|---|
| DB | `~/Library/Application Support/dev.karuhi.fabables-desktop/fabables.sqlite` | `%APPDATA%\dev.karuhi.fabables-desktop\fabables.sqlite` |
| キャッシュ | `~/Library/Caches/dev.karuhi.fabables-desktop/` | `%LOCALAPPDATA%\dev.karuhi.fabables-desktop\` |

アプリ内の「設定」→「ライブラリ」でも `~/Fabables` の場所を確かめ、Finder / エクスプローラーで開けます。DB のパスは `app_info` コマンドが返しますが、今の画面には出していません。

ライブラリの場所は `~/Fabables` 固定で、変更できません。例外として、環境変数 `FABABLES_HOME` を指定して起動すると、ライブラリ（`library/`）・DB・キャッシュ（`cache/`）をすべてその下に置きます（スクショ用のデモ向け。[development.md](development.md#デモ用ライブラリスクショ用)）。

### `~/Fabables` の構成

```
~/Fabables/
  Raspberry Pi 4 case/        ← モデルのフォルダ（models.folder_name）
    models/                   ← STL / 3MF / OBJ / STEP / STP / AMF / PLY
    gcode/                    ← .gcode / .gx / .g / .bgcode / .gcode.3mf
    images/                   ← PNG / JPEG / GIF / WebP / HEIC
    files/                    ← それ以外
  _gcode/                     ← どのモデルにも属さない G-Code
```

- モデルのフォルダ名は、モデルを作ったときの名前から作ります。`/ \ : * ? " < > |` と制御文字は `-` に、先頭の `.` は `_` に置き換え、80 文字までに切ります。同名のフォルダがあれば `名前 2` のように番号を付けます。
- あとでモデルの名前を変えても、フォルダ名は変わりません。
- ファイルの絶対パスは DB に持たず、`~/Fabables` + `folder_name` + 種類のサブフォルダ + `file_name` から毎回組み立てます（`library::file_path`）。

### キャッシュの構成

```
<キャッシュフォルダ>/
  images/<ハッシュ>.jpg       ← 画像の縮小版（image_thumb）
  models/<ハッシュ>.png       ← 3D ファイルを three.js で描いたサムネイル
```

ハッシュは元ファイルのパスと更新時刻などから作るので、元が変わると別のファイルになります。古いものは消しません。フォルダごと消しても、必要になったときに作り直されます。

## DB

素の SQLite で、Mac と Windows で同じファイル形式です。接続を開くたびに `PRAGMA journal_mode = WAL` と `PRAGMA foreign_keys = ON` を設定するので、横に `fabables.sqlite-wal` / `fabables.sqlite-shm` ができます。スキーマは `desktop/src-tauri/src/db.rs` の先頭の `SCHEMA` にあります。

日時の列はすべて UNIX エポックからのミリ秒（`INTEGER`）です。

### テーブルの関係

```mermaid
erDiagram
  models ||--o{ files : "model_id（NULL は作品なし）"
  models ||--o{ model_tags : ""
  tags ||--o{ model_tags : ""
  models ||--o{ collection_models : ""
  collections ||--o{ collection_models : ""
  collections ||--o{ collections : "parent_id"
  models ||--o{ models : "parent_id（派生バージョン）"
  models ||--o{ records : ""
  files ||--o{ records : "gcode_id"
  printers ||--o{ records : ""
  filaments ||--o{ records : ""
```

### `models`

1 件のモデル（作品）。`~/Fabables` のフォルダ 1 つに対応します。

| 列 | 型 | 説明 |
|---|---|---|
| `id` | INTEGER | 主キー |
| `name` | TEXT | 表示名 |
| `url` | TEXT | 配布ページの URL（既定 `''`） |
| `designer` | TEXT | 作者名 |
| `notes` | TEXT | メモ |
| `nozzle` | TEXT | 推奨ノズル径（自由入力。例: `0.4mm`） |
| `layer_height` | TEXT | 推奨積層ピッチ |
| `infill` | TEXT | 推奨インフィル（例: `15%`）。見積もりに使う |
| `perimeters` | TEXT | 推奨外周数。見積もりに使う |
| `material` | TEXT | 推奨素材。見積もりの密度の推定に使う |
| `supports` | TEXT | サポートの要否 |
| `folder_name` | TEXT | `~/Fabables` 直下のフォルダ名（必須） |
| `created_at` | INTEGER | 追加日時 |
| `status` | TEXT | `todo`（未印刷）/ `sliced`（スライス済み）/ `printed`（印刷済み）/ `NULL` |
| `printed_at` | INTEGER | 印刷日 |
| `rating` | INTEGER | 評価（1〜5、`NULL` は未評価） |
| `thumbnail_file_name` | TEXT | 表紙にする画像のファイル名（`images/` の中） |
| `preview_color` | TEXT | 3D プレビューとサムネイルの色（`#RRGGBB`） |
| `parent_id` | INTEGER | 元のモデル（派生バージョンのとき）。元を消すと `NULL` |
| `version_label` | TEXT | バージョン名（例: `v2`） |

`status` が `NULL` のときは、G-Code があれば「スライス済み」、無ければ「未印刷」とみなします（`domain.ts` の `effectiveStatus`）。`status` は次のときにも自動で変わります。

- `todo` のモデルに G-Code を取り込んだり移したりしたとき → `sliced`
- 成功した印刷を記録したとき → `printed`。`printed_at` は記録の日時と元の値の新しい方

### `files`

ライブラリのファイル 1 つ。

| 列 | 型 | 説明 |
|---|---|---|
| `id` | INTEGER | 主キー |
| `model_id` | INTEGER | 属するモデル。`NULL` は作品なし（`_gcode/` に置く）。モデルを消すと一緒に消える |
| `file_name` | TEXT | ディスク上のファイル名 |
| `kind` | TEXT | `model` / `gcode` / `image` / `other`。置くサブフォルダを決める |
| `size` | INTEGER | バイト数（取り込み時の値） |
| `added_at` | INTEGER | 追加日時 |
| `note` | TEXT | メモ（G-Code に付ける） |
| `print_time` | TEXT | G-Code ヘッダから読んだ印刷時間（例: `1h 7m 46s`） |
| `filament` | TEXT | G-Code ヘッダから読んだフィラメント量（例: `22.14 g`、Cura は `1.2m`） |

`print_time` と `filament` は取り込み時と起動時の登録時に、ファイルの先頭と末尾 256KB ずつからスライサーのコメント（Orca / Prusa / Bambu / Cura の形式）を拾って入れます。

### `tags` と `model_tags`

| テーブル | 列 | 説明 |
|---|---|---|
| `tags` | `id`、`name`、`created_at` | タグ。`name` に一意制約は無く、表記ゆれの寄せは画面側で行う |
| `model_tags` | `model_id`、`tag_id` | モデルとタグの対応（複合主キー）。どちらかを消すと一緒に消える |

### `collections` と `collection_models`

| テーブル | 列 | 説明 |
|---|---|---|
| `collections` | `id`、`name`、`created_at`、`parent_id` | コレクション。`parent_id` で入れ子にする。親を消すと子も消える |
| `collection_models` | `collection_id`、`model_id` | コレクションとモデルの対応（複合主キー） |

### `printers`

| 列 | 型 | 説明 |
|---|---|---|
| `id` | INTEGER | 主キー |
| `name` | TEXT | 名前 |
| `nozzle` | TEXT | ノズル径（既定 `0.4mm`） |
| `volumetric_speed` | REAL | 実効の体積速度（mm³/s、既定 10）。G-Code の無いモデルの印刷時間の見積もりに使う |
| `notes` | TEXT | メモ（ひな形から作ると造形サイズが入る） |
| `created_at` | INTEGER | 登録日時 |

### `filaments`

スプール 1 つ。

| 列 | 型 | 説明 |
|---|---|---|
| `id` | INTEGER | 主キー |
| `brand` | TEXT | メーカー |
| `material` | TEXT | 素材（既定 `PLA`） |
| `color_name` | TEXT | 色名 |
| `color_hex` | TEXT | 色（既定 `#FF8C40`） |
| `spool_grams` | REAL | スプールの量（既定 1000） |
| `remaining_grams` | REAL | 残量（既定 1000）。印刷記録の保存・削除で増減する |
| `density` | REAL | 密度 g/cm³（既定 1.24）。見積もりに使う |
| `notes` | TEXT | メモ |
| `created_at` | INTEGER | 登録日時 |

### `records`

印刷 1 回分の記録。

| 列 | 型 | 説明 |
|---|---|---|
| `id` | INTEGER | 主キー |
| `date` | INTEGER | 印刷日時 |
| `model_id` | INTEGER | 印刷したモデル。モデルを消すと記録も消える |
| `gcode_id` | INTEGER | 使った G-Code（`files.id`）。ファイルを消すと `NULL` |
| `printer_id` | INTEGER | プリンター。消すと `NULL` |
| `filament_id` | INTEGER | フィラメント。消すと `NULL` |
| `grams` | REAL | 使用量（g）。0 以下は `NULL` で保存 |
| `seconds` | INTEGER | 印刷時間（秒）。0 以下は `NULL` で保存 |
| `succeeded` | INTEGER | 成功なら 1 |
| `note` | TEXT | メモ |

`save_record` は 1 つのトランザクションで、編集なら元の使用量をいったんフィラメントの残量に戻してから、新しい使用量を引きます。`delete_records` も使用量を残量に戻します。ただし、モデルを消して記録が連鎖で消えたときは残量を戻しません。

### `mesh_cache`

3D ファイルの寸法・体積のキャッシュ（`mesh_stats`）。

| 列 | 型 | 説明 |
|---|---|---|
| `path` | TEXT | ファイルの絶対パス（主キー） |
| `size` | INTEGER | 計算したときのファイルサイズ |
| `mtime` | INTEGER | 計算したときの更新時刻（秒） |
| `volume` | REAL | 体積（mm³） |
| `sx`、`sy`、`sz` | REAL | 外接箱の寸法（mm） |
| `triangles` | INTEGER | 三角形数 |

`path`・`size`・`mtime` がすべて一致したときだけ使います。古い行は消さないので、消しても問題ありません。

## 画面の設定（`localStorage`）

DB ではなく WebView の `localStorage` に置く表示設定です。

| キー | 中身 |
|---|---|
| `appearance.theme` | `system` / `light` / `dark` |
| `library.mode` | ライブラリの表示形式（`grid` / `detail` / `list`） |
| `library.sort` | ライブラリの並び順 |
| `collection.include` | コレクションでサブコレクションの中身も表示するか |
| `ledger.tab` | 印刷台帳で最後に開いたタブ |
| `ledger.hideEmpty` | 使い切ったフィラメントを隠すか |

## バックアップ

ライブラリ全体を残すには、`~/Fabables` と DB の両方が要ります。DB はファイルのパスを `folder_name` 経由で指しているので、片方だけを戻すと食い違います。

1. アプリを終了する（Mac なら `osascript -e 'quit app id "dev.karuhi.fabables-desktop"'`）。
2. `fabables.sqlite` をコピーする。`fabables.sqlite-wal` / `-shm` が残っていれば一緒にコピーする。
3. `~/Fabables` をコピーする。

アプリを動かしたまま取るなら、`sqlite3 fabables.sqlite ".backup backup.sqlite"` で一貫したコピーを作れます。

キャッシュフォルダはバックアップしなくてかまいません。

削除したモデルやファイルは OS のゴミ箱に入るので、ゴミ箱を空にするまではファイルを取り戻せます。DB の行は戻りませんが、フォルダを `~/Fabables` に戻しても、モデルとしては登録されません（起動時の登録は既存のモデルのフォルダだけが対象）。

## スキーマ変更の注意

- マイグレーションの仕組みはありません。起動のたびに `SCHEMA` を実行し、`CREATE TABLE IF NOT EXISTS` で足りないテーブルを作るだけです。スキーマのバージョンも記録していません。
- そのため、既存のテーブルに列を足しても、すでにある DB には反映されません。列を足すときは、`db::open` で `ALTER TABLE ... ADD COLUMN` を（列が無いときだけ）実行する処理を一緒に書いてください。
- 使わなくなったテーブルは `DROP TABLE IF EXISTS` で消しています（例: 以前の `settings` テーブル）。
- ファイルの種類の判定規則（`library::kind_of`）を変えたときは、起動時の `reclassify` が既存のファイルを正しいサブフォルダへ移します。
- `update_models` / `update_row` で変更できる列は `lib.rs` の `MODEL_COLS` と `editable()` で決めています。列を足したら、画面から変えたいものはここにも足します。
- 開発ビルドも普段使いのデータを読み書きします（[development.md](development.md#データはビルドをまたいで共有される)）。スキーマを変える前に必ずバックアップを取ってください。
- 旧 SwiftUI 版（SwiftData）のデータを取り込む機能は削除済みです。
