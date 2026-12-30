#!/bin/bash
# 由 launchd 一次性任务运行，不受旧 App 退出影响。
# 临时目录与 App 在同一卷，改名即可替换。新窗口就绪前保留旧包。
set -eu
pid=$1
app=$2
stage=$(dirname "$0")
# 只允许清理主进程为本次更新创建的相邻目录。
[[ $pid =~ ^[0-9]+$ && $stage =~ /\.tenon-[a-zA-Z0-9]{6}$ && "$app" == "$(dirname "$stage")/Tenon.app" ]] || exit 2
# 备份不带 .app 后缀，避免被系统当成应用打开。
old="$stage/previous"

# bootout 会结束本脚本，只能放在最后。
finish() {
  rm -rf "$stage"
  # 旧版可能已卡死，由独立的更新任务显示提示。文案只作为参数传给系统。
  if (( $# )); then
    /usr/bin/osascript -e 'on run argv' \
      -e 'display alert "Tenon" message (item 1 of argv) as warning giving up after 120' \
      -e 'end run' "$1" || true
  fi
  exec launchctl bootout "gui/$UID/ade.tenon.desktop.update.${stage: -6}"
}
restore() {
  if [[ -d "$old" ]]; then
    if [[ -d "$app" ]]; then mv "$app" "$stage/failed"; fi
    mv "$old" "$app"
  fi
  open -n "$app" --args --tenon-rollback || true
  finish
}

# launchd 任务里的 sleep 会被系统拉长，时限按 SECONDS 计，不按循环次数。
SECONDS=0
while ((SECONDS<30)); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
if kill -0 "$pid" 2>/dev/null; then finish "$3"; fi

# App 退出后，macOS 会立即按原路径查它能否留下后台进程。这时包不在原处，daemon 会被结束，所以等查完再换。
sleep 2
mv "$app" "$old" || restore
mv "$stage/Tenon.app" "$app" || restore
# -W 在新版退出或打不开时返回。
open -n -W --env "TENON_UPDATE_DIR=$stage" "$app" &
opener=$!
SECONDS=0
while ((SECONDS<30)); do
  if [[ -f "$stage/ready" ]]; then finish; fi
  kill -0 "$opener" 2>/dev/null || restore
  sleep 0.1
done
pkill -KILL -f "^$app/Contents/" || true
restore
