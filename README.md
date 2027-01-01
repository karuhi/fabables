<p align="center">
  <img src="docs/images/icon.png" width="96" alt="">
</p>

<h1 align="center">Fabables</h1>

<p align="center">
  <b>3Dプリントのためのモデル管理アプリ</b><br>
  STLも、3MFも、G-Codeも。モデルごとにひとまとめ。
</p>

<p align="center">
  <a href="https://github.com/karuhi/fabables/releases/latest"><img src="https://img.shields.io/github/v/release/karuhi/fabables?include_prereleases&sort=semver" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/karuhi/fabables" alt="License: MIT"></a>
  <a href="https://github.com/karuhi/fabables/stargazers"><img src="https://img.shields.io/github/stars/karuhi/fabables?style=social" alt="Stars"></a>
</p>

<p align="center">
  <a href="https://fabables.app/?lang=ja">公式サイト</a> ·
  <a href="#インストール">ダウンロード</a> ·
  <a href="https://github.com/karuhi/fabables/issues/new?template=feedback.yml">感想を送る</a> ·
  <a href="README.en.md">English</a>
</p>

![15秒の操作デモ。関連ファイルと評価を確認し、予想印刷時間から次のモデルを選ぶ](docs/images/demo.gif)

## できること

- **もう、散らからない** — ダウンロードした STL に、スライサーの 3MF や G-Code、完成品の写真までモデルごとにまとめる
- **今から何作る？** — 未印刷・スライス済み・印刷済みで絞り込み、評価順に並べて印刷時間を比較。スライス前でも体積から時間とフィラメント量を予測
- **印刷の記録** — 成功も失敗も印刷台帳に残し、プリンターとフィラメントの残量を管理
- **整理と取り込み** — タグ（表記ゆれの統合、AI による整理）、入れ子のコレクション、重複の検出。Printables / MakerWorld の URL からモデル情報を取得
- **Mac の Quick Look** — Finder で 3MF のサムネイルとプレビューを表示

| ライブラリ | モデル詳細 | 印刷台帳 |
|---|---|---|
| ![ステータス・評価・予想印刷時間の一覧](docs/images/library.png) | ![3D プレビューと STL・G-Code](docs/images/detail.png) | ![印刷の記録とフィラメントの残量](docs/images/ledger.png) |

機能の詳細は [docs/features.md](docs/features.md) へ。スクショのモデルはすべて [scripts/make-demo.py](scripts/make-demo.py) で生成したデモデータです。

## インストール

[Releases](https://github.com/karuhi/fabables/releases/latest) から OS に合ったファイルをダウンロードします。無料・オープンソース（MIT）です。

| OS | ファイル |
|---|---|
| Mac（Apple Silicon、macOS 14 以降） | `Fabables_<バージョン>_mac_arm64.dmg` |
| Windows（64bit） | `Fabables_<バージョン>_x64-setup.exe` |

どちらも開発者証明書で署名していないため、初回だけ OS の警告が出ます。

**Mac**: `.dmg` を開いて `Fabables.app` を「アプリケーション」へドラッグし、起動します。「開けません」と出たら、システム設定 →「プライバシーとセキュリティ」の下の方にある「このまま開く」を押してください。「壊れているため開けません」と出る場合は、ターミナルで次を実行してから開き直します。

```bash
xattr -cr /Applications/Fabables.app
```

**Windows**: インストーラーを実行して「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」を押してください。

表示言語は OS に合わせて選ばれ、「設定」→「言語」で日本語・英語を切り替えられます。Intel Mac 向けのビルドはまだありませんが、[ソースから動かす](#開発)ことはできます。

### サンプルで試す

1. [歯車のサンプル](docs/fabables-gear.stl)を開き、GitHub の「Download raw file」で保存します。
2. STL をライブラリの一覧にドロップします。元のファイルはそのままで、コピーが `~/Fabables` に入ります。
3. 歯車を開いて星を付けます。スライスしたら、詳細画面に G-Code をドロップすると STL と一緒に管理できます。

## 開発

必要なもの: Node.js、Rust（バージョンは `desktop/src-tauri/rust-toolchain.toml` で固定）。Mac で Quick Look 拡張まで作るなら Xcode Command Line Tools も。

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

| フォルダ | 中身 |
|---|---|
| `desktop/` | アプリ本体（Tauri 2 + React + MUI + three.js） |
| `QuickLook/` | 3MF の Quick Look 拡張（Swift / SceneKit） |
| `scripts/` | ビルド・アイコン生成・ローカル CI のスクリプト |
| `docs/` | 開発者向けドキュメント（[目次](docs/README.md)） |

ビルドの詳しい手順は [docs/development.md](docs/development.md)、構成と技術選定の理由は [docs/architecture.md](docs/architecture.md) にあります。

## 外部サービスについて

- Fabables は非公式のツールで、Printables（Prusa Research）や MakerWorld（Bambu Lab）とは関係ありません。各名称は各社の商標です。
- URL を貼ったときだけ、その 1 件のモデル情報とカバー画像 1 枚を取得します。巡回や一括取得はせず、モデルファイルもダウンロードしません。「モデルを探す」は既定のブラウザで Google 検索を開くだけです。
- 取得には公式ドキュメントの無い API を使っているため、予告なく動かなくなることがあります。
- 使うときは各サイトの利用規約と各モデルのライセンスに従ってください。取得した情報や画像の権利は作者とサイトにあります。再配布はしないでください。
- AI によるタグの提案・整理は、Apple Intelligence が使える Mac（macOS 26 以降）なら API キーなしで動きます。それ以外では Anthropic API キーが必要です。

詳しくは [docs/integrations.md](docs/integrations.md) を見てください。

## フィードバック・コントリビュート

Issue も PR も歓迎です。日本語でも英語でも大丈夫です。

- **不具合を見つけた**: [バグ報告](https://github.com/karuhi/fabables/issues/new?template=bug_report.yml)
- **こんな機能がほしい**: [機能の提案](https://github.com/karuhi/fabables/issues/new?template=feature_request.yml)
- **使ってみた感想**: [フィードバック](https://github.com/karuhi/fabables/issues/new?template=feedback.yml)
- **コードで手伝いたい**: [CONTRIBUTING.md](CONTRIBUTING.md) に進め方があります。手を付けやすい題材は [roadmap.md](docs/roadmap.md) の「既知の制限」にもあります

## ライセンス

[MIT](LICENSE)
