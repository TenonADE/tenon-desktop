# 从 Windows 的安装包按需接收 Linux 运行时。发行版和 Home 都由 WSL 选定。
set -eu
umask 077
test "$(id -u)" != 0 || exit 40
test "$(uname -m)" = x86_64 || exit 41
# 不捆绑或安装 Node。先查 WSL 现有的 PATH，再查登录 shell 中 nvm 等管理的版本。
node24() {
  "$1" -p 'process.platform === "linux" && process.arch === "x64" && process.versions.node.startsWith("24.") ? process.execPath : ""' </dev/null 2>/dev/null || :
}
node=$(node24 node)
if test -z "$node"; then
  shellNode=$("${SHELL:-/bin/bash}" -ilc 'command -v node' </dev/null 2>/dev/null | tail -n 1)
  if test -x "$shellNode"; then node=$(node24 "$shellNode"); fi
fi
test -n "$node" && test -x "$node" || exit 44
root="$HOME/.tenon-wsl"
app="$root/$1"
if test "$2" = connect; then exec "$node" "$app/wsl.mjs" connect "$3"; fi
test ! -L "$root"
mkdir -p "$root"
test "$(stat -c '%u:%a' "$root")" = "$(id -u):700"
if ! test -d "$app"; then
  test "$2" = install || exit 42
  tmp=$(mktemp -d "$root/.stage.XXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  cat > "$tmp/bundle.tgz"
  test "$(sha256sum "$tmp/bundle.tgz" | cut -d ' ' -f 1)" = "$1"
  mkdir "$tmp/app"
  tar -xzf "$tmp/bundle.tgz" -C "$tmp/app"
  test ! -e "$tmp/app/node"
  mv -T "$tmp/app" "$app"
  rm -rf -- "$tmp"
  trap - EXIT
fi
exec "$node" "$app/wsl.mjs" prepare
