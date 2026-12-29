#!/bin/sh
set -eu

case "$1" in
  seed) set -- kv bulk put seed.json --binding PRODUCTS ;;
  dev|unbound)
    mode=$1
    set -- dev --ip 127.0.0.1 --inspector-ip 127.0.0.1 --port 8787 --no-show-interactive-dev-session
    if [ "$mode" = unbound ]; then set -- "$@" --env unbound; fi ;;
  *) exit 2 ;;
esac

# Fail closed on hosts without the macOS sandbox. Keep CLI state local and
# don't pass through account credentials, proxy settings or registry tokens.
state="$PWD/.wrangler/catalog"
mkdir -p "$state/home" "$state/tmp"
exec env -i PATH="$PATH" HOME="$state/home" TMPDIR="$state/tmp" CI=true \
  XDG_CONFIG_HOME="$state/home/config" XDG_CACHE_HOME="$state/home/cache" \
  WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH="$state/logs" \
  npm_config_registry=https://127.0.0.1:1/ \
  /usr/bin/sandbox-exec -p '(version 1)
    (allow default)
    (deny network*)
    (allow network-bind network-inbound (local ip "localhost:*") (local unix-socket))
    (allow network-outbound (remote ip "localhost:*") (remote unix-socket))' \
  ./node_modules/.bin/wrangler "$@" --local --persist-to "$state/data"
