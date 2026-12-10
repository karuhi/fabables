#!/bin/sh
# このチェックアウトで .app をビルドし、アプリが起動中なら新しいビルドで起動し直す。
# git フック（.githooks）から main の更新時に裏で呼ばれる。手で実行してもよい。
# 結果は macOS の通知で知らせ、ログは build/deploy.log に残す。
set -u
cd "$(dirname "$0")/.."

BUNDLE_ID=dev.karuhi.fabables-desktop
LOCK=build/.deploy.lock
PENDING=build/.deploy.pending
mkdir -p build

# 連続コミットなどで重なったら、後から来たほうは「もう一度ビルドして」と印を残して抜ける。
# 先に走っているほうがビルド後に印を見て、最新の HEAD でビルドし直す（取りこぼさない）。
# 強制終了などでロックだけ残っていたら（持ち主のプロセスがいなければ）取り除く。
if [ -d "$LOCK" ] && ! kill -0 "$(cat "$LOCK/pid" 2>/dev/null || echo 0)" 2>/dev/null; then
  rm -rf "$LOCK"
fi
if ! mkdir "$LOCK" 2>/dev/null; then
  touch "$PENDING"
  echo "== $(date '+%F %T') another deploy is running; queued"
  exit 0
fi
echo $$ >"$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT

notify() {
  osascript -e "display notification \"$2\" with title \"Fabables\" subtitle \"$1\"" >/dev/null 2>&1 || true
}

deploy() {
  REV="$(git rev-parse --short HEAD)"
  echo "== $(date '+%F %T') deploy $REV"

  if ! sh scripts/bundle.sh; then
    notify "ビルド失敗" "$REV のビルドに失敗しました。build/deploy.log を確認してください"
    return 1
  fi

  # 起動中のときだけ入れ替える。kill は使わず普通に終了させる（書き込み中の DB を壊さないため）。
  if pgrep -x fabables >/dev/null; then
    osascript -e "quit app id \"$BUNDLE_ID\"" >/dev/null 2>&1 || true
    i=0
    while pgrep -x fabables >/dev/null && [ $i -lt 30 ]; do sleep 0.5; i=$((i + 1)); done
    if pgrep -x fabables >/dev/null; then
      notify "ビルド完了" "$REV をビルドしました（アプリが終了しなかったので再起動はしていません）"
      return 0
    fi
    open build/Fabables.app
    notify "更新しました" "$REV で起動し直しました"
  else
    notify "ビルド完了" "$REV をビルドしました"
  fi
}

status=0
while :; do
  rm -f "$PENDING"
  deploy; status=$?
  [ -e "$PENDING" ] || break
done
exit $status
