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
  # Compile the entire catalog, including its provider, with the real manifests.
  cd "$state"
  mkdir -p consumer/catalog consumer/workers
  cd consumer
  cp -R "$root/workers/package.blood" "$root/workers/src" workers/
  cp "$root/checks/consumer.workspace" workspace.blood
  cp -R "$root/examples/catalog/package.blood" "$root/examples/catalog/src" catalog/
  cp "$root/checks/consumer.blood.valid" catalog/src/use.blood
  isolated "$blood" check

  refuse() {
    cp "$root/checks/$1.blood.invalid" catalog/src/refuse.blood
    status=0
    isolated "$blood" check >diagnostic 2>&1 || status=$?
    if [ "$status" != 1 ] || ! grep -F "rejected $2" diagnostic | grep -Fq 'at catalog/src/refuse.blood:4:' ||
       ! grep -Fq "4 | $(sed -n '4p' catalog/src/refuse.blood)" diagnostic; then
      cat diagnostic >&2
      fail "Expected $1 to be refused at the SDK reference: $2"
    fi
  }
  refuse raw_call 'unbound_name: workers.KvCall.Delete'
  refuse raw_host 'unbound_name: workers.KvHost'
  refuse raw_result 'unbound_name: workers.KvResult.Done'
  refuse raw_wasm 'unbound_name: workers '
  refuse private_execute 'unbound_name: workers.execute'
  refuse private_name 'sealed_field_read: `name` is private'
  refuse direct_get 'type_mismatch: expected `workers.KvBinding`, found `workers.KvNamespace`'
  refuse direct_put 'type_mismatch: expected `workers.KvBinding`, found `workers.KvNamespace`'
  refuse forge_binding 'privacy_violation: priv struct literal is sealed'
  refuse wrong_binding 'type_mismatch: expected `workers.KvNamespace`, found `str`'
  refuse wrong_key 'type_mismatch: expected `str`, found `u64`'
  refuse wrong_options 'type_mismatch: expected another type, found `workers.KvBulkOptions`'
  refuse r2_direct 'type_mismatch: expected `workers.R2Binding`, found `workers.R2Bucket`'
  refuse r2_forge 'privacy_violation: priv struct literal is sealed'
  refuse r2_name 'sealed_field_read: `name` is private'
  refuse r2_options 'type_mismatch: expected another type, found `workers.R2PutOptions`'
  refuse r2_upload 'privacy_violation: priv struct literal is sealed'
  refuse r2_wrong_bucket 'type_mismatch: expected `workers.R2Bucket`, found `workers.KvNamespace`'
  echo 'SDK-only consumer compiled; all 18 invalid references refused as expected.'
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
  echo 'BLOCKED: workerd exposes KV and R2 through JavaScript. No direct Blood binding host is available.' >&2
  exit 2
fi
