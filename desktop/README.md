# Fabables Desktop

Fabables のアプリ本体です（Tauri 2 + React + MUI + three.js）。

```bash
npm install
npm run app        # 開発（tauri dev）
npm run bundle     # 配布用ビルド（Quick Look 拡張は入らない）
npm run typecheck
```

Quick Look 拡張入りの Mac 用 `.app` はリポジトリ直下の `scripts/bundle.sh` で作ります。手順・構成・データの置き場所は [docs/](../docs/README.md) にまとめてあります。

## vendor/drag について

`src-tauri/vendor/drag` は `drag` 2.1.1 の Linux 依存（gtk 0.18 → 0.19）だけを上げたコピーです。Tauri 2.13 とリンクが衝突するため、`[patch.crates-io]` で差し替えています。ライセンスは同梱の `LICENSE_MIT` / `LICENSE_APACHE-2.0` に従います。
