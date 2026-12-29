#!/bin/sh
set -eu

fail() { echo "bindings: $*" >&2; exit 1; }

# Resolve before changing directories or isolating HOME. Invalid overrides
# are errors, never a request to silently switch tools.
executable() {
  path=$(command -v "$1") && [ -f "$path" ] && [ -x "$path" ] || fail "$2"
  case "$path" in
    /*) printf '%s\n' "$path" ;;
    *) printf '%s\n' "$PWD/$path" ;;
  esac
}

[ -x /usr/bin/sandbox-exec ] || fail 'Run on macOS with sandbox-exec available.'
blood=$(executable blood 'Put the installed Blood 0.0.26 executable on PATH.')
cc=$(executable "${BLOOD_CC:-clang}" 'Set BLOOD_CC to an executable Wasm-capable Clang.')
linker=${BLOOD_WASM_LD:-}
if [ -z "$linker" ]; then
  linker=$(command -v wasm-ld || true)
  if [ -z "$linker" ] && [ "$(uname -sm)" = "Darwin arm64" ]; then
    linker="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld"
  fi
fi
wasm_ld=$(executable "${linker:-wasm-ld}" 'Set BLOOD_WASM_LD to an executable wasm-ld or put it on PATH.')
cd "$(dirname "$0")"
root=$(cd ../.. && pwd -P)
case "${1:-}" in
  ""|--offline) ;;
  *) fail 'Usage: sh tests/bindings/test.sh [--offline]' ;;
esac
sh guard.sh
state=$(mktemp -d "${TMPDIR:-/tmp}/blood-bindings.XXXXXXXX")
trap 'rm -rf "$state"' EXIT
trap 'exit 130' INT TERM
mkdir -p "$state/home" "$state/tmp" "$state/cache"

isolated() {
  env -i HOME="$state/home" PATH="$PATH" TMPDIR="$state/tmp" \
    XDG_CACHE_HOME="$state/cache" XDG_CONFIG_HOME="$state/home/config" \
    BLOOD_TOOLCHAIN=local BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1 \
    BLOOD_CC="$cc" BLOOD_WASM_LD="$wasm_ld" \
    /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' "$@"
}

case "$(isolated "$blood" --version)" in
  "blood 0.0.26 "*) ;;
  *) echo 'Expected installed Blood 0.0.26' >&2; exit 1 ;;
esac
(
  cd "$root"
  isolated "$blood" test --engine native
  isolated "$blood" build catalog.main -o "$state/catalog"
  isolated "$state/catalog"
  isolated "$blood" build catalog.wasm_fetch --target wasm32-unknown-unknown --emit cdylib -o "$state/catalog.wasm"
  isolated "$blood" build bindings.fetch --target wasm32-unknown-unknown --emit cdylib -o "$state/bindings.wasm"
)
echo 'Native tests and freestanding Wasm builds passed. No runtime binding was exercised.'
if [ "${1:-}" != --offline ]; then
  echo 'BLOCKED: workerd exposes KV through JavaScript. No direct Blood binding host is available.' >&2
  exit 2
fi
