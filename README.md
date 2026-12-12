# Fabables

[![Latest release](https://img.shields.io/github/v/release/karuhi/fabables?include_prereleases&sort=semver)](https://github.com/karuhi/fabables/releases/latest)
[![License: MIT](https://img.shields.io/github/license/karuhi/fabables)](LICENSE)
[![Stars](https://img.shields.io/github/stars/karuhi/fabables?style=social)](https://github.com/karuhi/fabables/stargazers)

[English](README.en.md) | 日本語

**Fabables は、STL・3MF・G-Code をモデルごとにまとめて管理できる Mac / Windows アプリです。**

気に入った STL をダウンロードするたびに Downloads フォルダにファイルがたまり、スライスすると今度は 3MF や G-Code が別の場所に散らばる。どれがどのモデルのファイルか、あとから整理するのが面倒で Fabables を作りました。

次に印刷するものを決めるときは、スライス済み・印刷済みの表示や星評価を見ながら、空き時間に収まるモデルを予想印刷時間で選べます。

[公式サイト](https://karuhi.github.io/fabables/?lang=ja) · [ダウンロード](#インストール) · [サンプルの歯車を見る](docs/fabables-gear.stl) · [感想を送る](https://github.com/karuhi/fabables/issues/new?template=feedback.yml)

![15秒の操作デモ。関連ファイルと評価を確認し、予想印刷時間から次のモデルを選ぶ](docs/images/demo.gif)

## サンプルで試す

1. [歯車のサンプル](docs/fabables-gear.stl)を開き、GitHub の「Download raw file」で保存します。
2. STL をライブラリの一覧にドロップします。元のファイルはそのままで、コピーが `~/Fabables` に入ります。
3. 歯車を開いて星を付けます。スライスしたら、歯車の詳細画面に G-Code をドロップすると、元の STL と一緒に管理できます。
4. 一覧に戻って印刷時間を確認します。G-Code がない段階でも、モデルの体積からおおよその時間を予測します。

[整理に困っているファイルや、使っているスライサーを教えてください。](https://github.com/karuhi/fabables/issues/new?template=feedback.yml)

## できること

- **モデルと関連ファイル** — サムネイルからモデルを開き、3D プレビューとファイル、G-Code をまとめて確認
- **次に印刷するものを選ぶ** — 未印刷・スライス済み・印刷済みで絞り込み、評価順に並べて印刷時間を比較
- **整理**: タグ（表記ゆれの統合、AI による整理）、入れ子のコレクション、重複の検出
- **取り込み**: ファイルのドラッグ & ドロップ、Printables / MakerWorld の URL からモデル情報を取得
- **印刷の記録**: 印刷ログ、プリンター / フィラメントの台帳
- **Mac の Quick Look**: Finder で 3MF のサムネイルとプレビューを表示

| ライブラリ | モデル詳細 |
|---|---|
| ![ステータス・評価・予想印刷時間の一覧](docs/images/library.png) | ![3D プレビューと STL・G-Code](docs/images/detail.png) |

機能の詳細は [docs/features.md](docs/features.md) にあります。

スクショのモデルはすべて [scripts/make-demo.py](scripts/make-demo.py) で生成したデモ用のデータです。

## インストール

表示言語はOSに合わせて自動で選ばれます。「設定」→「言語」で日本語・英語を切り替えられます。

[Releases](https://github.com/karuhi/fabables/releases/latest) から入れられます。

| OS | ファイル |
|---|---|
| Mac（Apple Silicon、macOS 14 以降） | `Fabables_<バージョン>_mac_arm64.dmg` |
| Windows（64bit） | `Fabables_<バージョン>_x64-setup.exe` |

どちらも開発者証明書で署名していないので、初回だけ OS の警告が出ます。

**Mac**: `.dmg` を開いて `Fabables.app` を「アプリケーション」へドラッグし、起動します。「開けません」と出たら、システム設定 →「プライバシーとセキュリティ」の下の方にある「このまま開く」を押してください。「壊れているため開けません」と出る場合は、ターミナルで次を実行してから開き直します。

```bash
xattr -cr /Applications/Fabables.app
```

**Windows**: インストーラーを実行して「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」を押してください。

Intel Mac 向けのビルドはまだありません。[ソースから動かす](#動かす)ことはできます。

## 動かす

ソースからビルドして動かす手順です。必要なもの: Node.js、Rust（バージョンは `desktop/src-tauri/rust-toolchain.toml` で固定）、Mac で Quick Look 拡張まで作るなら Xcode Command Line Tools。

```bash
cd desktop
```

```bash
npm install
```

```bash
npm run app
```

Mac 用の `.app`（Quick Look 拡張入り）はリポジトリ直下で作れます。`build/Fabables.app` ができます。

```bash
sh scripts/bundle.sh
```

ビルドや開発の詳しい手順は [docs/development.md](docs/development.md) にあります。

## リポジトリの構成

| フォルダ | 中身 |
|---|---|
| `desktop/` | アプリ本体（Tauri 2 + React + MUI + three.js） |
| `QuickLook/` | 3MF の Quick Look 拡張（Swift / SceneKit） |
| `scripts/` | ビルド・アイコン生成・ローカル CI のスクリプト |
| `docs/` | 開発者向けドキュメント（[目次](docs/README.md)） |

## なぜ Tauri + React か

もとは SwiftUI + SwiftData の Mac 専用アプリでした。Windows でも使うために作り直すとき、Flutter と比べてこちらを選びました。

- 中心機能の 3D プレビューを three.js の既製ローダーでそのまま作れる。Flutter には実用的な 3D 表示の部品がなかった
- `.app` が小さい（約 11MB。Flutter は約 45MB）
- Quick Look 拡張は Apple の仕組みなので、どの技術でも Swift のまま残る

## 外部サービスについて

- Fabables は非公式のツールで、Printables（Prusa Research）や MakerWorld（Bambu Lab）とは関係ありません。各名称は各社の商標です。
- URL を貼ったときだけ、その 1 件のモデル情報とカバー画像 1 枚を取得します。巡回や一括取得はせず、モデルファイルもダウンロードしません。「モデルを探す」は既定のブラウザで Google 検索を開くだけです。
- 取得には公式ドキュメントの無い API を使っているため、予告なく動かなくなることがあります。
- 使うときは各サイトの利用規約と各モデルのライセンスに従ってください。取得した情報や画像の権利は作者とサイトにあります。再配布はしないでください。
- AI によるタグ整理には Anthropic API キーが必要です。

詳しくは [docs/integrations.md](docs/integrations.md) を見てください。

## フィードバック・コントリビュート

Issue も PR も歓迎です。日本語でも英語でも大丈夫です。

- **不具合を見つけた**: [バグ報告](https://github.com/karuhi/fabables/issues/new?template=bug_report.yml)から教えてください
- **こんな機能がほしい**: [機能の提案](https://github.com/karuhi/fabables/issues/new?template=feature_request.yml)へどうぞ
- **コードで手伝いたい**: [CONTRIBUTING.md](CONTRIBUTING.md) に進め方があります。手を付けやすい題材は [roadmap.md](docs/roadmap.md) の「既知の制限」にもあります

使ってみた感想だけでもとても励みになります。

## ライセンス

[MIT](LICENSE)
