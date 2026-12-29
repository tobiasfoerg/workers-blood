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
  # Compile the actual handler without the native adapter's internal dependency.
  cd "$state"
  mkdir -p consumer/catalog consumer/workers consumer/internal
  cd consumer
  cp "$root"/workers/*.blood workers/
  cp "$root"/internal/*.blood internal/
  cp "$root/checks/consumer.workspace" workspace.blood
  cp "$root/checks/consumer.package" catalog/package.blood
  cp "$root/examples/catalog/src/handler.blood" catalog/
  cp "$root/checks/consumer.blood.valid" catalog/use.blood
  isolated "$blood" check

  refuse() {
    cp "$root/checks/$1.blood.invalid" catalog/refuse.blood
    status=0
    isolated "$blood" check >diagnostic 2>&1 || status=$?
    if [ "$status" != 1 ] || ! grep -F "rejected $2" diagnostic | grep -Fq 'at catalog/refuse.blood:4:'; then
      cat diagnostic >&2
      fail "Expected $1 to be refused at the SDK reference: $2"
    fi
  }
  refuse raw_call 'undeclared_dep: `workers_internal.KvCall`'
  refuse raw_host 'undeclared_dep: `workers_internal.KvHost`'
  refuse raw_result 'undeclared_dep: `workers_internal.KvResult`'
  refuse raw_wasm 'undeclared_dep: `workers_internal.write_output`'
  refuse private_send 'unbound_name: workers.send is not bound'
  refuse private_name 'sealed_field_read: `name` is private'
  refuse wrong_binding 'type_mismatch: expected `workers.KvNamespace`, found `str`'
  refuse wrong_key 'type_mismatch: expected `str`, found `u64`'
  refuse wrong_options 'type_mismatch: expected another type, found `workers.KvBulkOptions`'
  echo 'SDK-only consumer compiled; all nine invalid references refused as expected.'
)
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
