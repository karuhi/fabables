#!/bin/sh
# Mac 用の build/Fabables.app を作る（Tauri のリリースビルド + Quick Look 拡張の埋め込み）。
set -eu
cd "$(dirname "$0")/.."

cd desktop
[ -d node_modules ] || npm ci
npx tauri build --bundles app
cd ..

APP=build/Fabables.app
mkdir -p build
rm -rf "$APP"
cp -R desktop/src-tauri/target/release/bundle/macos/Fabables.app "$APP"
scripts/build-quicklook.sh "$APP"
codesign --force --sign - "$APP" >/dev/null
echo "built $APP"
