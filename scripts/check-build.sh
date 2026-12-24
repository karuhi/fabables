#!/bin/sh
# Claude Code の Stop フックから呼ばれ、作業が終わるたびにコードがビルドできるかを確かめる。
#   desktop: TypeScript の型検査（tsc）と Rust の cargo check
#   QuickLook: swiftc の型検査
# 失敗したらエラーを Claude に返して直させる（exit 2）。直した後も失敗が続くときは、無限に回さず止める。
# 前回確かめたときからコードが変わっていなければ何もしない。手で実行してもよい。
set -u
cd "$(dirname "$0")/.."

INPUT="$(cat 2>/dev/null || true)"
case "$INPUT" in *'"stop_hook_active":true'* | *'"stop_hook_active": true'*) RETRY=1 ;; *) RETRY=0 ;; esac

PATHS="desktop/src desktop/src-tauri/src desktop/src-tauri/ai-helper desktop/src-tauri/build.rs desktop/src-tauri/Cargo.toml desktop/package.json QuickLook"
STATE="$(
  {
    git rev-parse HEAD
    git diff HEAD -- $PATHS
    git ls-files --others --exclude-standard -- $PATHS | while read -r f; do echo "$f"; cat "$f"; done
  } 2>/dev/null | shasum | cut -d' ' -f1
)"
STAMP=build/.last-good-build
[ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$STATE" ] && exit 0

LOG="$(mktemp -t fabables-build)"
ok=1
if [ -d desktop/node_modules ]; then
  (cd desktop && npx tsc --noEmit) >>"$LOG" 2>&1 || ok=0
fi
(cd desktop/src-tauri && cargo check --quiet) >>"$LOG" 2>&1 || ok=0
swiftc -typecheck -parse-as-library -target "$(uname -m)-apple-macos14.0" -sdk "$(xcrun --show-sdk-path)" \
  QuickLook/*.swift >>"$LOG" 2>&1 || ok=0

if [ "$ok" = 1 ]; then
  mkdir -p build && echo "$STATE" >"$STAMP"
  rm -f "$LOG"
  exit 0
fi

ESC="$(printf '\033')"
ERRORS="$(sed "s/${ESC}\[[0-9;]*m//g" "$LOG" | grep -E 'error' | sort -u | head -40)"
[ -n "$ERRORS" ] || ERRORS="$(tail -40 "$LOG")"
rm -f "$LOG"

if [ "$RETRY" = 1 ]; then
  echo "ビルド確認がまだ失敗しています（自動の再修正は 1 回まで）:" >&2
  echo "$ERRORS" >&2
  exit 0
fi

echo "ビルド確認が失敗しました。次のエラーを直してから終えてください:" >&2
echo "$ERRORS" >&2
exit 2
