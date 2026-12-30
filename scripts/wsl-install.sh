# 从 Windows 的安装包按需接收 Linux 运行时。发行版和 Home 都由 WSL 选定。
set -eu
umask 077
test "$(id -u)" != 0 || exit 40
test "$(uname -m)" = x86_64 || exit 41
root="$HOME/.tenon-wsl"
test ! -L "$root"
mkdir -p "$root"
test "$(stat -c '%u:%a' "$root")" = "$(id -u):700"
app="$root/$1"
if ! test -d "$app"; then
  test "$2" = install || exit 42
  tmp=$(mktemp -d "$root/.stage.XXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  cat > "$tmp/bundle.tgz"
  test "$(sha256sum "$tmp/bundle.tgz" | cut -d ' ' -f 1)" = "$1"
  mkdir "$tmp/app"
  tar -xzf "$tmp/bundle.tgz" -C "$tmp/app"
  "$tmp/app/node" -e 'process.exit(process.versions.node.startsWith("24.") ? 0 : 1)'
  mv -T "$tmp/app" "$app"
  rm -rf -- "$tmp"
  trap - EXIT
fi
exec "$app/node" "$app/wsl.mjs" prepare
