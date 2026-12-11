# コントリビュートの手引き

Fabables に興味を持ってくれてありがとうございます。Issue も PR も歓迎です。日本語でも英語でも大丈夫です。

## Issue

- 不具合は [バグ報告](https://github.com/karuhi/fabables/issues/new?template=bug_report.yml)、要望は [機能の提案](https://github.com/karuhi/fabables/issues/new?template=feature_request.yml) から書いてください。
- 送る前に、同じ内容の Issue がないか軽く検索してもらえると助かります。
- [docs/roadmap.md](docs/roadmap.md) の「既知の制限」に載っているものも、困っているなら Issue にしてください。優先度を決める参考になります。

## PR

1. 小さな修正（誤字、ドキュメント、明らかなバグ）はいきなり PR で大丈夫です。
2. 大きめの機能や設計に関わる変更は、先に Issue で相談してもらえると手戻りが減ります。
3. 1 つの PR には 1 つの変更だけを入れてください。
4. 画面が変わる PR には、変更前後のスクリーンショットを付けてください。

### 開発環境

手順は [docs/development.md](docs/development.md) にあります。最短はこれです。

```bash
cd desktop
npm install
npm run app
```

構成の全体像は [docs/architecture.md](docs/architecture.md)、データの持ち方は [docs/data.md](docs/data.md) を見てください。

### PR を出す前に

- 画面側: `desktop/` で `npm run typecheck` が通ること
- Rust 側: `desktop/src-tauri/` で `cargo test` が通ること
- Mac なら `sh scripts/check-build.sh` でまとめて確かめられます
- 開発ビルドも普段使いの `~/Fabables` を読み書きします。試すときはバックアップを取ってください（[development.md](docs/development.md#データはビルドをまたいで共有される)）

### コミット

`feat:`・`fix:`・`docs:`・`ci:` などの接頭辞を付けた 1 行目がおすすめです（必須ではありません）。

## ライセンス

コントリビュートしたコードは、このリポジトリと同じ [MIT ライセンス](LICENSE) で公開されます。
