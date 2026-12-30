#!/bin/sh
# 在发布时写入版本和安装逻辑。只用系统自带的 sh、curl、tar 和 SHA-256。
set -eu
umask 077

tenon_download() {
  if [ -n "${TENON_INSTALL_DIR:-}" ]; then
    cp "$TENON_INSTALL_DIR/${1##*/}" "$2"
  else
    curl -q -fsSL --retry 2 --connect-timeout 20 --speed-limit 1024 --speed-time 60 \
      --proto '=https' --proto-redir '=https' -o "$2" "$1"
  fi
}

tenon_install() {
  if [ "$(id -u)" = 0 ]; then echo '请使用需要运行 Tenon 的普通用户安装。' >&2; exit 1; fi
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      platform=darwin-arm64
      bundle=daemon-arm64.tgz
      hash=39189dab4eeb15706c424af0ac08a3044c9e48f7db12a7d77f6b7aafc7dd5df6 ;;
    Linux-x86_64)
      platform=linux-x64
      bundle=daemon-linux-x64.tgz
      hash=2faf6a387e9b62b888e21c54f01249fb27537ffecf1842f29f4c919d0a59a0ff ;;
    *) echo '需要 Apple Silicon Mac 或 Linux x64（glibc）。' >&2; exit 1 ;;
  esac
  version='@TENON_VERSION@'
  base=https://github.com/TenonADE/tenon-releases/releases/download/v$version
  node=node-v24.16.0-$platform
  stage=$(mktemp -d "${TMPDIR:-/tmp}/tenon-install.XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  trap 'exit 1' HUP INT TERM
  echo "正在准备 Tenon $version ($platform)…"
  tenon_download "$base/manifest.json" "$stage/manifest.json"
  tenon_download "$base/$bundle" "$stage/daemon.tgz"
  tenon_download "https://nodejs.org/dist/v24.16.0/$node.tar.gz" "$stage/node.tgz"
  if command -v sha256sum >/dev/null 2>&1; then
    sum=$(sha256sum "$stage/node.tgz")
  else
    sum=$(shasum -a 256 "$stage/node.tgz")
  fi
  [ "${sum%% *}" = "$hash" ] || { echo '运行环境校验失败' >&2; exit 1; }
  tar -xzf "$stage/node.tgz" -C "$stage" "$node/bin/node" "$node/LICENSE"
  cat > "$stage/setup.mjs" <<'TENON_SETUP'
# @TENON_SETUP@
TENON_SETUP
  unset NODE_OPTIONS NODE_PATH ELECTRON_RUN_AS_NODE
  "$stage/$node/bin/node" "$stage/setup.mjs" "$version" "$bundle"
}
tenon_install
