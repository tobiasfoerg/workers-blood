# Local KV example

A small Worker that exercises a local-only Workers KV binding named `STORE`.
It uses fixed `demo:*` keys, a scoped `Env` handle, and one typed KV resume.
No Cloudflare account, real namespace ID or secrets are needed.
The binding uses `remote: false` and an intentionally invalid placeholder ID,
so it cannot target a real Cloudflare namespace.

Use disposable data. Wrangler logs request URLs, and native KV spans can
record keys and prefixes. See [SDK limits and tracing](../../worker/KV.md).

## Run

From the workspace root with the pinned tools installed:

```sh
pnpm install
vp run kv#dev --port 18931 --inspector-port 18932
```

Wrangler runs only on loopback at `http://127.0.0.1:18931`. Its build command
runs `blood run worker_build -- kv_demo.fetch --tracing --typed`. Wrangler persists the
local KV state under `examples/kv/.wrangler/state`; stop Wrangler and remove
that directory to start fresh.

In another terminal:

```sh
BASE=http://127.0.0.1:18931
```

## Routes

| Route | Methods | KV operation |
|---|---|---|
| `/kv/text` | `GET`, `PUT`, `DELETE` | Text `demo:text`; `PUT` stores the UTF-8 body. |
| `/kv/binary` | `GET`, `PUT`, `DELETE` | Bytes `demo:binary`; `PUT` stores raw body bytes and `GET` returns them unchanged. |
| `/kv/json` | `GET`, `PUT`, `DELETE` | JSON `demo:json`; `PUT` strictly validates JSON and stores it with metadata `{"kind":"example","version":1}`. |
| `/kv/metadata` | `GET` | `get_with_metadata` for `demo:json`; returns `{"value":..., "metadata":...}`. |
| `/kv/stream` | `GET`, `PUT`, `DELETE` | Streaming `demo:stream`; `PUT` uses `put_stream` for live input or `put_bytes([])` for an empty body and stores metadata `{"kind":"stream","version":1}`; `GET` streams raw bytes via `stream`, or via `stream_with_metadata` with `?metadata`, which adds `X-KV-Metadata`. |
| `/kv/many` | `GET` | `get_many` for the fixed keys `demo:text` and `demo:json`. |
| `/kv/ttl` | `GET`, `PUT` | Text `demo:ttl`; `PUT` uses `?seconds=60` (default `60`). Invalid TTL options return `400`. |
| `/kv/list` | `GET` | Lists keys as JSON. Optional query: `prefix` (default `demo:`), `limit` (1–1000), `cursor`. |

Missing reads return `404`; writes and deletes return `204`. Invalid keys,
options, TTLs and strict JSON (including unsafe metadata numbers) return
`400`; oversized values, metadata or buffered limits return `413`; throttling
returns `429` with `Throttled`; an unavailable binding returns `503`.
Streaming uploads require a known `Content-Length`; unknown-length streams
return `400`. Live streams bypass the 4 MiB buffered value limit.

## Try it

Store text, binary data and JSON:

```sh
curl -i -X PUT --data 'hello from Blood' "$BASE/kv/text"
printf '\x00\xff\x10AB' | curl -i -X PUT --data-binary @- "$BASE/kv/binary"
curl -i -X PUT --data '{"ok":true,"name":"blood"}' "$BASE/kv/json"
```

Read them back:

```sh
curl -i "$BASE/kv/text"
curl -s "$BASE/kv/binary" | xxd
curl -i "$BASE/kv/json"
```

`xxd` shows the same five bytes: `00 ff 10 41 42`.

Read the JSON entry with metadata, then read the fixed keys together:

```sh
curl -i "$BASE/kv/metadata"
curl -i "$BASE/kv/many"
```

Store a value with a relative TTL and trigger an invalid TTL option:

```sh
curl -i -X PUT --data 'expires soon' "$BASE/kv/ttl?seconds=60"
curl -i "$BASE/kv/ttl"
curl -i -X PUT --data 'rejected' "$BASE/kv/ttl?seconds=59"
```

The last request returns `400` because the minimum TTL is 60 seconds.

Read and write the streaming route, including its metadata header:

```sh
curl -i -X PUT --data 'streamed text' "$BASE/kv/stream"
curl -i "$BASE/kv/stream"
curl -i "$BASE/kv/stream?metadata"
```

For a larger live value, send a file or include a known `Content-Length`;
a local 6 MiB round trip preserved every byte. Delete it when finished:

```sh
curl -i -X DELETE "$BASE/kv/stream"
```

List keys with a prefix and a cursor. With four stored `demo:*` keys, the first
page has two keys and a cursor:

```sh
curl -sG "$BASE/kv/list" \
  --data-urlencode 'prefix=demo:' \
  --data-urlencode 'limit=2'
```

Copy the returned `cursor` into the next request:

```sh
curl -sG "$BASE/kv/list" \
  --data-urlencode 'prefix=demo:' \
  --data-urlencode 'limit=2' \
  --data-urlencode 'cursor=<cursor>'
```

Delete the persistent CRUD entries (`demo:ttl` expires on its own):

```sh
curl -i -X DELETE "$BASE/kv/text"
curl -i -X DELETE "$BASE/kv/binary"
curl -i -X DELETE "$BASE/kv/json"
```

The Worker implementation is [src/main.blood](src/main.blood).
