# 開発ガイド

Fabables をビルドして動かすまでの手順と、日々の開発で使う道具をまとめます。構成の全体像は [architecture.md](architecture.md) を見てください。

## 必要なもの

| 道具 | 用途 | 備考 |
|---|---|---|
| Node.js と npm | 画面（React + Vite）のビルド、Tauri CLI | Vite 6 が動く版（18 / 20 / 22 以降） |
| Rust（rustup） | バックエンド（`desktop/src-tauri`） | 版は `desktop/src-tauri/rust-toolchain.toml` で `1.94.0` に固定。rustup が入っていれば、そのフォルダで初めて `cargo` を動かしたときに自動で入る。グローバルの toolchain は変えない |
| Xcode Command Line Tools（Mac） | Quick Look 拡張と Apple Intelligence の補助プログラムのビルド（`swiftc`・`xcrun`・`codesign`）、`scripts/check-build.sh` の Swift 型検査 | `xcode-select --install`。Quick Look 拡張は macOS 14 以降向け。補助プログラムのビルドには macOS 26 以降の SDK（Xcode 26 以降）が要る |
| Tauri 2 の前提ソフト | WebView とネイティブのビルド | Mac は Xcode CLT で足りる。Windows は Microsoft C++ Build Tools と WebView2（Windows 10/11 には通常入っている）。詳しくは Tauri の Prerequisites を参照 |

### Windows で開発するとき

- `scripts/` のシェルスクリプト（`bundle.sh`・`build-quicklook.sh`・`check-build.sh`・`deploy-local.sh`）は Mac 専用です（`swiftc`・`xcrun`・`osascript`・`codesign` を使う）。
- Windows では `desktop/` の npm スクリプトだけを使います。Quick Look 拡張は Mac だけの仕組みなので、Windows 版にはありません。
- API キーの保存先は Windows 資格情報マネージャーになります（[integrations.md](integrations.md#anthropic-api)）。

## セットアップ

```bash
git clone <このリポジトリ>
cd fabables/desktop
npm install
```

Rust の依存は初回の `npm run app` か `cargo check` で取ってきます。

`desktop/src-tauri/vendor/drag` は `drag` クレート 2.1.1 の写しで、Linux 向けの依存（gtk 0.18 → 0.19）だけを上げています。Tauri 2.13 とのリンク衝突を避けるため、`Cargo.toml` の `[patch.crates-io]` で差し替えています。Mac / Windows のコードは元のままです。

## 開発ループ（`npm run app`）

```bash
cd desktop
npm run app
```

`tauri dev` が動き、次のことが起きます。

1. `beforeDevCommand`（`npx vite --port 5180 --strictPort`）で Vite の開発サーバーが `http://localhost:5180` に立つ。
2. Rust 側がデバッグビルドされ、ウィンドウがその URL を開く。
3. 画面（`desktop/src`）の変更は HMR でその場で反映される。Rust（`desktop/src-tauri/src`）の変更は自動で再ビルド・再起動される。

ポート 5180 は `--strictPort` なので、ほかのプロセスが使っているとエラーで止まります。

`npm run dev` は Vite だけを立ち上げます。ブラウザで開いても Tauri のコマンド（`invoke`）が無いため、データは読み込めません。

開発ビルドも配布ビルドも同じ bundle ID（`dev.karuhi.fabables-desktop`）を使うので、普段使っている DB と `~/Fabables` をそのまま読み書きします。[データはビルドをまたいで共有される](#データはビルドをまたいで共有される)を読んでから始めてください。

## npm スクリプト

`desktop/package.json` に定義されています。

| コマンド | 中身 | 用途 |
|---|---|---|
| `npm run app` | `tauri dev` | 開発（上記） |
| `npm run bundle` | `tauri build` | 配布用ビルド。Quick Look 拡張は入らない |
| `npm run typecheck` | `tsc` | TypeScript の型検査だけ |
| `npm run build` | `tsc && vite build` | 画面だけをビルドして `desktop/dist` に出す |
| `npm run dev` | `vite` | Vite だけ（単体では使いにくい） |
| `npm run tauri` | `tauri` | Tauri CLI を直接呼ぶ（例: `npm run tauri -- info`） |

## Mac の `.app` を作る

リポジトリ直下で実行します。

```bash
sh scripts/bundle.sh
```

`scripts/bundle.sh` は次の順に動きます。

1. `desktop/node_modules` が無ければ `npm ci`。
2. `npx tauri build --bundles app` でリリースビルド（`desktop/src-tauri/target/release/bundle/macos/Fabables.app`）。
3. それを `build/Fabables.app` にコピー。
4. `scripts/build-quicklook.sh build/Fabables.app` で Quick Look 拡張を 2 つ（サムネイルとプレビュー）ビルドし、`Contents/PlugIns/` に埋め込む。
5. `.app` 全体をアドホック署名（`codesign --sign -`）。

できた `build/Fabables.app` を `open build/Fabables.app` で起動します。開発者証明書での署名や公証はしていません（[roadmap.md](roadmap.md)）。

`npm run bundle` でも `.app` と `.dmg` はできますが、Quick Look 拡張は入りません。

リリースプロファイルは `lto = true`・`codegen-units = 1`・`strip = true` です。ビルドに時間はかかりますが、`.app` は小さくなります。

### アイコンを作り直す

```bash
swift scripts/make-icon.swift
```

AppKit で 1024px の元画像を描き、`npx tauri icon` で `desktop/src-tauri/icons/` の各サイズを作り直します。

## デモ用ライブラリ（スクショ用）

README のスクショは、普段のデータではなくデモ用のライブラリで撮ります。モデルの形はスクリプトで生成するので、権利の心配なく公開できます。

```bash
python3 scripts/make-demo.py
```

`build/demo` にライブラリと DB ができます。英語版 README（`README.en.md`）のスクショは `--en` を付けて作ったデータで撮ります。モデル名・タグ・コレクション・印刷メモなどが英語になり、ファイル名は `docs/images/*.en.png` です（アプリの言語は設定で English に切り替えます）。環境変数 `FABABLES_HOME` を指定して起動すると、ライブラリ・DB・キャッシュをすべてその下から読み書きし、`~/Fabables` と普段の DB には触れません。

```bash
FABABLES_HOME="$PWD/build/demo" npm --prefix desktop run app
```

画面操作ツールでウィンドウを撮るときは、普段使いの Fabables を終了しておきます（同じ bundle ID のため区別できません）。

## Windows のインストーラーを作る

```bash
cd desktop
npm run bundle
```

`tauri.conf.json` の `bundle.targets` は `["app", "dmg", "nsis"]` で、Windows では NSIS インストーラーが `desktop/src-tauri/target/release/bundle/nsis/` にできます。コード署名はしていません。

## リリースする

GitHub Actions（[.github/workflows/release.yml](../.github/workflows/release.yml)）が、`v*` タグの push でビルドして Release の下書きを作ります。

1. バージョンを上げる。バージョンは `desktop/package.json` にだけ書きます（`tauri.conf.json` と Quick Look 拡張の Info.plist はここを読む）。

   ```bash
   npm --prefix desktop version 0.2.0 --no-git-tag-version
   ```

2. コミットして main に入れ、タグを push する。タグは `v` + package.json のバージョンにします（合っていないとワークフローが止まる）。

   ```bash
   git tag v0.2.0 && git push origin v0.2.0
   ```

3. Actions が終わると Release の下書きに `Fabables_<バージョン>_mac_arm64.dmg`（Quick Look 拡張入り）と `Fabables_<バージョン>_x64-setup.exe` が付きます。ダウンロードして起動を確かめ、リリースノートを直してから公開します。

Actions の画面から release ワークフローを手で動かすと、ビルドだけして成果物を Actions に残します（Release は作りません）。タグを打つ前の確認に使えます。

Mac 版は `macos-latest`（Apple Silicon）でビルドするので arm64 だけです。署名はアドホック、Windows は署名なしです（[roadmap.md](roadmap.md)）。

## テスト

Rust の単体テストがあります。

```bash
cd desktop/src-tauri
cargo test
```

| 場所 | 確かめていること |
|---|---|
| `library.rs` | G-Code ヘッダの読み取り（Orca / Cura）、拡張子からの種類判定、ZIP 名からのモデル名と Printables ID の推定、フォルダ名の安全化 |
| `sites.rs` | Printables / MakerWorld の URL の判定、寸法の書式、HTML の概要をテキストにする処理 |
| `tools.rs` | 重複ファイルの検出 |
| `mesh.rs` | OBJ の立方体の体積、3MF の変換行列の合成 |

`lib.rs` には、実データで読み込みを確かめるテストがあります（普段は動かない）。

```bash
cargo test -- --ignored --nocapture
```

アプリの DB を一時フォルダにコピーしてから開き、`~/Fabables` の全 3D ファイルの読み込みと G-Code ヘッダの解析を試して結果を出力します。元の DB は書き換えません。

画面側（TypeScript）の自動テストはありません。

## 型検査（`scripts/check-build.sh`）

```bash
sh scripts/check-build.sh
```

`.app` を作らずに、ビルドが通るかだけを確かめます（Mac 専用）。

- `desktop/`: `npx tsc --noEmit`（`desktop/node_modules` が無ければ飛ばす）と `cargo check`
- `QuickLook/`: `swiftc -typecheck`

前回成功したときからコードが変わっていなければ、何もせずに終わります。判定には `HEAD`、`git diff HEAD`、未追跡ファイルの中身（対象は `desktop/src`・`desktop/src-tauri/src`・`Cargo.toml`・`package.json`・`QuickLook`）のハッシュを使い、成功したら `build/.last-good-build` に書きます。

失敗すると、エラー行（最大 40 行）を標準エラーに出して終了コード 2 で終わります。

### Claude Code の Stop フックとして使う（任意）

Claude Code で作業するなら、応答が終わるたびにこのスクリプトを走らせ、ビルドが壊れていたら Claude にその場で直させられます。`.claude/` はリポジトリに含めていないので、使う人が自分で設定します。`.claude/settings.json`（または `.claude/settings.local.json`）に次を書きます。

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "sh \"$CLAUDE_PROJECT_DIR/scripts/check-build.sh\"",
            "timeout": 600
          }
        ]
      }
    ]
  }
}
```

- 終了コード 2 のとき、Claude Code はエラーを Claude に返して作業を続けさせます。
- 直した後もまだ失敗していたら（フックの入力に `"stop_hook_active": true` があるとき）、エラーを出すだけで終了コード 0 にし、無限に回さないようにしています。
- 起動中のアプリには触りません。

## ローカル CI（任意）

`main` が進んだら、裏で `.app` を作り直して入れ替える git フックが `.githooks/` にあります（Mac 専用）。

```bash
git config core.hooksPath .githooks   # クローンごとに 1 回
```

- `post-commit`・`post-merge`・`post-rewrite` が `.githooks/deploy-if-main` を呼びます。main でのコミット、worktree からのマージ、rebase / amend が対象です。
- 今のブランチが `main` でなければ何もしません。worktree の作業ブランチでのコミットではビルドしません。
- `scripts/deploy-local.sh` を `nohup` で裏で走らせるので、git は待たされません。ログは `build/deploy.log` です。
- `deploy-local.sh` は `scripts/bundle.sh` で `build/Fabables.app` を作り直し、アプリが起動中なら `osascript` で普通に終了させてから新しいビルドで起動し直します。結果は macOS の通知で知らせます。15 秒待っても終了しなければ、再起動はせずにその旨を通知します。
- ビルド中にまた main が進んだら、ロック（`build/.deploy.lock`）と印（`build/.deploy.pending`）で順番待ちにし、今のビルドが終わってから最新の main でもう一度ビルドします。
- 一時的に止めるには `FABABLES_NO_DEPLOY=1 git merge ...` のように環境変数を付けます。
- `deploy-local.sh` は手で実行してもかまいません。

## トラブルシューティング

### 変更したのにアプリに反映されない

たいてい、起動しているアプリが別の場所でビルドされたものです。git worktree で作業していると特に起きやすくなります。

```bash
pgrep -fl "MacOS/fabables"
```

出てきたパスで、どのビルドかがわかります。

| パス | どのビルドか |
|---|---|
| `<メインのチェックアウト>/build/Fabables.app` | `scripts/bundle.sh` かローカル CI の出力（main の内容） |
| `.../desktop/src-tauri/target/debug/...` | `npm run app`（`tauri dev`）やデバッグビルド |
| `.../desktop/src-tauri/target/release/bundle/...` | `npm run bundle` の出力 |

作業中のコードを見るなら `desktop/` で `npm run app` を使います。Quick Look 拡張まで含めた `.app` が要るときは、作業中のチェックアウトの直下で `sh scripts/bundle.sh` を実行し、起動中のアプリを終了してから開き直します。

```bash
osascript -e 'quit app id "dev.karuhi.fabables-desktop"'
open build/Fabables.app
```

アプリは `kill` ではなく `osascript` で普通に終了させます。DB への書き込み途中で止めないためです。

### Finder で直接置いたファイルが出てこない

ディスクにあって DB に無いファイルは、アプリの起動時にだけ登録されます（ウィンドウに戻ったときは DB を読み直すだけ）。また、対象は既存のモデルのフォルダの `models/`・`gcode/`・`images/`・`files/` の直下だけです。新しいフォルダを `~/Fabables` に作っても、モデルとしては登録されません。詳しくは [architecture.md](architecture.md#ディスクと-db-の同期) を見てください。

### Quick Look でサムネイルが出ない

- `npm run bundle` の `.app` には Quick Look 拡張が入りません。`scripts/bundle.sh` の `build/Fabables.app` を使ってください。
- 対象は `.3mf` だけです（`.gcode.3mf` も拡張子は `.3mf` なので対象になる）。
- Finder のサムネイルはキャッシュされます。`qlmanage -r` と `qlmanage -r cache` でリセットできます。

### 確認用のデータを用意する

DB は素の SQLite です。場所とスキーマは [data.md](data.md) にあります。

1. アプリを終了する（上の `osascript`）。
2. DB をバックアップする（`-wal` / `-shm` があればそれも）。
3. `sqlite3` で書き換える。ファイル付きのモデルが要るなら、`models` に行を足し、その `folder_name` と同じ名前のフォルダを `~/Fabables/` に作って、`models/` などのサブフォルダにファイルを置く（起動時に見つけて登録される）。
4. アプリを起動して確かめる。

確認が終わったら、追加したデータを消すか、バックアップから戻してください。

### データはビルドをまたいで共有される

どのビルドも bundle ID は `dev.karuhi.fabables-desktop` なので、DB もファイル置き場の `~/Fabables/` も、メインのチェックアウトと worktree、開発ビルドとリリースビルドで共通です。作業中のビルドでデータを壊すと、普段使っているデータも壊れます。スキーマを変える作業の前には、[data.md](data.md#バックアップ) の手順でバックアップを取ってください。
