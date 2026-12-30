# Local R2 example

The [handler](src/main.blood) uses [env.FILES()](src/ext/bindings.blood)
with a local bucket. Use disposable data: logs and traces can reveal URLs,
keys, ETags and upload IDs. See [R2 limits](../../worker/README.md#r2).

From the workspace root:

```sh
pnpm install
vp run r2#dev --port 18933 --inspector-port 18934
```

Slots 1–8 map to `demo/slot-1` through `demo/slot-8`. Uploads need a known
content length. In another terminal:

```sh
BASE=http://127.0.0.1:18933
```

Store three text objects and an empty one, then inspect the first and read a range:

```sh
printf 'hello from Blood R2\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=1"
printf 'second object\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=2"
printf 'third object\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=3"
curl -i -X PUT "$BASE/r2/object?slot=4"
curl -i "$BASE/r2/object?slot=1"
curl -I "$BASE/r2/object?slot=1"
curl -i "$BASE/r2/range?slot=1&offset=6&length=4"
```

List under the fixed prefix, then continue with the returned cursor:

```sh
curl -sG "$BASE/r2/list" --data-urlencode 'prefix=demo/' --data-urlencode 'limit=2'
curl -sG "$BASE/r2/list" --data-urlencode 'prefix=demo/' --data-urlencode 'limit=2' --data-urlencode 'cursor=<cursor>'
```

Capture the unquoted ETag (the excluded-ETag read returns `412`), try a conditional write, and upload with a verified SHA-256:

```sh
ETAG=$(curl -sI "$BASE/r2/object?slot=1" | tr -d '\r' | awk -F': ' 'tolower($1) == "etag" { gsub(/"/, "", $2); print $2 }')
curl -i "$BASE/r2/conditional?slot=1&etag_matches=$ETAG"
curl -i "$BASE/r2/conditional?slot=1&etag_does_not_match=$ETAG"
curl -i -X PUT --data-binary 'conditional update' "$BASE/r2/conditional?slot=1&etag_matches=$ETAG"
SHA256=$(printf 'checksum payload' | shasum -a 256 | cut -d ' ' -f 1)
curl -i -X PUT --data-binary 'checksum payload' "$BASE/r2/checksum?slot=2&sha256=$SHA256"
```

Multipart flow (`jq` extracts the upload ID and ETags), then clean up:

```sh
UPLOAD_ID=$(curl -fsS -X POST "$BASE/r2/multipart/create?slot=5" | jq -r .upload_id)
PART1=$(dd if=/dev/zero bs=1048576 count=5 2>/dev/null | curl -fsS -X PUT --data-binary @- --url-query "upload_id=$UPLOAD_ID" "$BASE/r2/multipart/part?slot=5&part=1" | jq -r .etag)
PART2=$(curl -fsS -X PUT --data-binary 'multipart tail' --url-query "upload_id=$UPLOAD_ID" "$BASE/r2/multipart/part?slot=5&part=2" | jq -r .etag)
curl -i -X POST --url-query "upload_id=$UPLOAD_ID" --url-query "part1=$PART1" --url-query "part2=$PART2" "$BASE/r2/multipart/complete?slot=5"
curl -fsS "$BASE/r2/object?slot=5" | tail -c 14
ABORT_ID=$(curl -fsS -X POST "$BASE/r2/multipart/create?slot=6" | jq -r .upload_id)
curl -i -X DELETE --url-query "upload_id=$ABORT_ID" "$BASE/r2/multipart/abort?slot=6"
for slot in 1 2 3 4 5; do curl -i -X DELETE "$BASE/r2/object?slot=$slot"; done
```

To reset the bucket, stop Wrangler and remove `examples/r2/.wrangler/state`.
