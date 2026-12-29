#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

check() {
  body="$dir/$1"
  status=$(curl -q --noproxy '*' -sS --max-time 10 -X "$2" -o "$body" -w '%{http_code}' \
    "http://127.0.0.1:8787$3")
  if [ "$status" != "$4" ]; then
    echo "$2 $3: expected $4, got $status" >&2
    exit 1
  fi
  printf %s "$5" | cmp - "$body"
}

if [ "${1:-}" = unbound ]; then
  check unbound GET /products/tea 500 'Configuration error'
  check route GET /other 404 'Unknown route'
  echo 'Missing binding and route checks passed'
  exit 0
fi

large=$(node -p 'require("./seed.json").find(item => item.key === "large").value')
[ "$(printf %s "$large" | wc -c)" -gt 256 ]
check tea GET '/products/tea?ignored' 200 'Green tea'
check blank GET /products/blank 200 ''
check coffee GET /products/coffee 200 'Café ☕'
check large GET /products/large 200 "$large"
check absent GET /products/missing 404 'Product not found'
check method POST /products/tea 405 'GET only'
check route GET /other/tea 404 'Unknown route'
check empty GET /products/ 404 'Unknown route'
check failed GET "/products/$(printf '%0513d' 0)" 503 'Read failed'

# Each background request gets a distinct body file. Check every exit code.
for round in 1 2 3; do
  check a GET /products/tea 200 'Green tea' & a=$!
  check b GET /products/large 200 "$large" & b=$!
  check c GET /products/blank 200 '' & c=$!
  check d GET /products/missing 404 'Product not found' & d=$!
  wait "$a" && wait "$b" && wait "$c" && wait "$d" || exit 1
done
echo '9 HTTP checks and 12 concurrent requests passed'
