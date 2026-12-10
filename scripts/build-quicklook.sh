#!/bin/sh
# Quick Look 拡張（3MF のサムネイルとプレビュー）を作って $1 の .app に埋め込む。
# usage: scripts/build-quicklook.sh path/to/Fabables.app
set -eu
cd "$(dirname "$0")/.."
APP="$1"
SDK="$(xcrun --show-sdk-path)"
UTI=org.3mfconsortium.3mf
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' desktop/package.json)"
ENT="$(mktemp -t fabables-ql).plist"
cat > "$ENT" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.app-sandbox</key><true/>
</dict></plist>
PLIST

# build_appex <モジュール名> <拡張ポイント> <主クラス> <フレームワーク> <ソース...>
build_appex() {
  NAME="$1"; POINT="$2"; CLASS="$3"; FW="$4"; shift 4
  EX="$APP/Contents/PlugIns/$NAME.appex"
  rm -rf "$EX"
  mkdir -p "$EX/Contents/MacOS"
  swiftc -O -parse-as-library -application-extension -swift-version 5 \
    -module-name "$NAME" -target "$(uname -m)-apple-macos14.0" -sdk "$SDK" \
    -framework "$FW" -Xlinker -e -Xlinker _NSExtensionMain \
    "$@" QuickLook/Shared.swift QuickLook/ThreeMF.swift QuickLook/SceneStage.swift \
    -o "$EX/Contents/MacOS/$NAME"
  cat > "$EX/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>dev.karuhi.fabables.$NAME</string>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundlePackageType</key><string>XPC!</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>$POINT</string>
    <key>NSExtensionPrincipalClass</key><string>$NAME.$CLASS</string>
    <key>NSExtensionAttributes</key><dict>
      <key>QLSupportedContentTypes</key><array><string>$UTI</string></array>
      <key>QLSupportsSearchableItems</key><false/>
      <key>QLThumbnailMinimumDimension</key><integer>0</integer>
    </dict>
  </dict>
</dict></plist>
PLIST
  codesign --force --sign - --entitlements "$ENT" "$EX" >/dev/null
}

build_appex FabablesQLThumbnail com.apple.quicklook.thumbnail ThumbnailProvider QuickLookThumbnailing QuickLook/Thumbnail.swift
build_appex FabablesQLPreview com.apple.quicklook.preview PreviewViewController QuickLookUI QuickLook/Preview.swift
rm -f "$ENT"
