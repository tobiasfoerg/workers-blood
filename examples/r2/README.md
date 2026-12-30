# Local R2 example

A small Worker that uses a local R2 binding named `FILES`. It takes the
bucket from `env.FILES()`, submits typed `Step.R2` operations, and
handles their results in `fetch_resume`. The binding uses `remote: false` and
a placeholder bucket name. Use disposable data in the example and its
request URLs, which Wrangler can log.

## Run

From the workspace root with the pinned tools installed:

```sh
pnpm install
vp run r2#dev --port 18933 --inspector-port 18934
```

Wrangler runs only on loopback at `http://127.0.0.1:18933`. Its build command
runs:

```sh
blood run worker_build -- r2_demo.fetch --stream --tracing --typed
```

Wrangler persists the local R2 state under `examples/r2/.wrangler/state`; stop
Wrangler and remove that directory to start fresh.

In another terminal:

```sh
BASE=http://127.0.0.1:18933
```

## Routes

Every object route accepts `slot` in `1..8` and maps it to the fixed key
`demo/slot-$slot`.

| Route | Methods | R2 operation |
|---|---|---|
| `/r2/object?slot=1` | `PUT`, `GET`, `HEAD`, `DELETE` | `PUT` uses the live request stream via `req.stream()` when a body is present (and empty bytes when it is null); `GET` streams the object through `.Stream(move body.stream)`; `HEAD` reads metadata; `DELETE` removes the key. |
| `/r2/list` | `GET` | List with `prefix` (under `demo/`, which is the default), `limit` (1–1000), and optional opaque `cursor`. |
| `/r2/range?slot=1&offset=6&length=4` | `GET` | Range read with `offset` (default `0`) and `length` (default `5`), plus optional `etag_matches` / `etag_does_not_match`. |
| `/r2/conditional?slot=1` | `GET`, `PUT` | Conditional read or write with `etag_matches` and/or `etag_does_not_match`. Failed conditions return `412`. |
| `/r2/checksum?slot=2&sha256=...` | `PUT` | Streams the body with an expected SHA-256 checksum (64 lowercase hex characters) for R2 to verify. |
| `/r2/multipart/create?slot=5` | `POST` | Creates a multipart upload; returns JSON with `key` and `upload_id`. |
| `/r2/multipart/part?slot=5&upload_id=...&part=1` | `PUT` | Resumes the upload locally and uploads one part using `req.stream()` for live bodies (empty bytes when null). |
| `/r2/multipart/complete?slot=5&upload_id=...&part1=...` | `POST` | Completes with the `part1` ETag and, for two parts, the `part2` ETag. |
| `/r2/multipart/abort?slot=5&upload_id=...` | `DELETE` | Resumes the upload locally and aborts it. |

PUT and multipart completion return JSON object metadata. Downloads replay
the stored HTTP metadata headers through `write_http_metadata` (including
`Expires` from `cache_expiry_ms`), set `ETag` from `http_etag`, and default
`Content-Type` when omitted; range responses also include `Content-Range`.
`HEAD` returns headers without a body. Deletes and aborts return `204`,
missing objects return `404`, failed conditions return `412`, invalid input
or bad checksums return `400`, range failures return `416`, conflicts return
`409`, throttling returns `429`, internal or binding failures return `500`,
and unavailable service returns `503`. Use an upload with a known content
length, such as a file or `--data-binary`.

This example accepts at most two completion receipts. The SDK accepts up to
10,000 unique part receipts in a separate 4 MiB completion body, and
`delete_many` accepts up to 1,000 keys in a 4 MiB delete body.

## Try it

Store three text objects and an empty object:

```sh
printf 'hello from Blood R2\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=1"
printf 'second object\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=2"
printf 'third object\n' | curl -i -X PUT --data-binary @- "$BASE/r2/object?slot=3"
curl -i -X PUT "$BASE/r2/object?slot=4"
```

Download and inspect the first object:

```sh
curl -i "$BASE/r2/object?slot=1"
curl -I "$BASE/r2/object?slot=1"
```

List two objects at a time under the fixed prefix, then continue with the
returned cursor:

```sh
curl -sG "$BASE/r2/list" \
  --data-urlencode 'prefix=demo/' \
  --data-urlencode 'limit=2'
```

Copy the returned `cursor` into the next page:

```sh
curl -sG "$BASE/r2/list" \
  --data-urlencode 'prefix=demo/' \
  --data-urlencode 'limit=2' \
  --data-urlencode 'cursor=<cursor>'
```

Read four bytes starting at offset six:

```sh
curl -i "$BASE/r2/range?slot=1&offset=6&length=4"
```

Capture the object's ETag from `HEAD` and try conditional reads and writes.
Use the unquoted ETag in the query. These example URLs and native R2
traces can reveal object keys, ETags, cursors and upload IDs. Use only
disposable local values. See [R2 tracing and limits](../../worker/R2.md).

```sh
ETAG=$(curl -sI "$BASE/r2/object?slot=1" \
  | tr -d '\r' \
  | awk -F': ' 'tolower($1) == "etag" { gsub(/"/, "", $2); print $2 }')
curl -i "$BASE/r2/conditional?slot=1&etag_matches=$ETAG"
curl -i "$BASE/r2/conditional?slot=1&etag_does_not_match=$ETAG"
curl -i -X PUT --data-binary 'conditional update' \
  "$BASE/r2/conditional?slot=1&etag_matches=$ETAG"
```

The second conditional read returns `412` because the ETag matches the
excluded value. The conditional write succeeds only while the captured ETag is
current. Range reads accept the same optional ETag parameters.

Upload with a SHA-256 checksum. The returned object includes
`checksums.sha256`; an incorrect checksum is rejected.

```sh
SHA256=$(printf 'checksum payload' | shasum -a 256 | cut -d ' ' -f 1)
curl -i -X PUT --data-binary 'checksum payload' \
  "$BASE/r2/checksum?slot=2&sha256=$SHA256"
```

Create a multipart upload, then resume it from another request. These commands
use `jq` to extract the upload ID and ETags from the JSON replies:

```sh
UPLOAD_ID=$(curl -fsS -X POST "$BASE/r2/multipart/create?slot=5" | jq -r .upload_id)
```

Upload a 5 MiB first part and a small final part:

```sh
PART1=$(dd if=/dev/zero bs=1048576 count=5 2>/dev/null |
  curl -fsS -X PUT --data-binary @- --url-query "upload_id=$UPLOAD_ID" \
    "$BASE/r2/multipart/part?slot=5&part=1" | jq -r .etag)
PART2=$(curl -fsS -X PUT --data-binary 'multipart tail' --url-query "upload_id=$UPLOAD_ID" \
  "$BASE/r2/multipart/part?slot=5&part=2" | jq -r .etag)
```

Complete the upload using the returned receipts, then read the completed
object:

```sh
curl -i -X POST --url-query "upload_id=$UPLOAD_ID" \
  --url-query "part1=$PART1" --url-query "part2=$PART2" \
  "$BASE/r2/multipart/complete?slot=5"
curl -fsS "$BASE/r2/object?slot=5" | tail -c 14
```

Create another upload and abort it:

```sh
ABORT_ID=$(curl -fsS -X POST "$BASE/r2/multipart/create?slot=6" | jq -r .upload_id)
curl -i -X DELETE --url-query "upload_id=$ABORT_ID" "$BASE/r2/multipart/abort?slot=6"
```

Delete the stored objects:

```sh
for slot in 1 2 3 4 5; do
  curl -i -X DELETE "$BASE/r2/object?slot=$slot"
done
```

The Worker implementation is [src/main.blood](src/main.blood).
