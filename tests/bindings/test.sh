#!/bin/sh
set -eu
cd "$(dirname "$0")"
root=$(cd ../.. && pwd -P)
state=$(mktemp -d "${TMPDIR:-/tmp}/blood-bindings.XXXXXXXX")
trap 'rm -rf "$state"' EXIT
trap 'exit 130' INT TERM
mkdir -p "$state/home" "$state/tmp" "$state/cache"

# Resolve installed tools before isolating HOME. Never acquire a toolchain here.
blood=$(command -v blood)
node=$(node -p 'process.execPath')
cli="$root/examples/catalog/node_modules/wrangler/bin/wrangler.js"
if [ ! -f "$cli" ]; then
  echo 'Missing local Wrangler; see examples/catalog/README.md' >&2
  exit 1
fi

isolated() {
  env -i HOME="$state/home" PATH="$(dirname "$node"):$PATH" TMPDIR="$state/tmp" \
    XDG_CACHE_HOME="$state/cache" XDG_CONFIG_HOME="$state/home/config" \
    BLOOD_TOOLCHAIN=local BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1 \
    BLOOD_CC="${BLOOD_CC:-clang}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld}" \
    WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH="$state/logs" CI=true \
    npm_config_registry=https://127.0.0.1:1/ \
    /usr/bin/sandbox-exec -p '(version 1)
      (allow default)
      (deny network*)
      (allow network-bind network-inbound (local ip "localhost:*") (local unix-socket))
      (allow network-outbound (remote ip "localhost:*") (remote unix-socket))' "$@"
}

case "$(isolated "$blood" --version)" in
  "blood 0.0.26 "*) ;;
  *) echo 'Expected installed Blood 0.0.26' >&2; exit 1 ;;
esac
(
  cd "$root"
  isolated "$blood" test --engine native
  isolated "$blood" build bindings.step --target wasm32-unknown-unknown --emit cdylib -o "$state/bindings.wasm"
)
# Run a disposable copy so neither Wrangler state nor generated code touches the checkout.
mkdir -p "$state/tests/bindings" "$state/workers"
cp worker.js wrangler.toml "$state/tests/bindings/"
mv "$state/bindings.wasm" "$state/tests/bindings/"
cp "$root"/workers/*.js "$state/workers/"
isolated "$node" runner.mjs "$state" "$cli"
