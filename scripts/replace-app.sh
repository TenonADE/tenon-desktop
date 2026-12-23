#!/bin/bash
# 临时目录与 App 在同一卷，改名即可替换。新窗口就绪前保留旧包。
set -eu
pid=$1
app=$2
stage=$(dirname "$0")
# 只允许清理主进程为本次更新创建的相邻目录。
[[ $pid =~ ^[0-9]+$ && $stage =~ /\.tenon-[a-zA-Z0-9]{6}$ && "$app" == "$(dirname "$stage")/Tenon.app" ]] || exit 2
old="$stage/previous.app"
exe=Contents/MacOS/Tenon

for ((i=0; i<300 && pid>0; i++)); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
if ((pid>0)) && kill -0 "$pid" 2>/dev/null; then rm -rf "$stage"; exit 1; fi

restore() {
  if [[ -d "$old" ]]; then
    if [[ -d "$app" ]]; then mv "$app" "$stage/failed.app"; fi
    mv "$old" "$app"
  fi
  rm -rf "$stage"
  exec "$app/$exe" --tenon-rollback
}
mv "$app" "$old" || restore
mv "$stage/Tenon.app" "$app" || restore
TENON_UPDATE_DIR="$stage" "$app/$exe" &
child=$!
for ((i=0; i<300; i++)); do
  kill -0 "$child" 2>/dev/null || restore
  if [[ -f "$stage/ready" ]]; then
    rm -rf "$stage"
    exit 0
  fi
  sleep 0.1
done
kill -KILL "$child" 2>/dev/null || true
wait "$child" || true
restore
