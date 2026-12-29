# Workers KV coverage ledger

Scope: the five ordinary runtime methods on a namespace. Cross-check
[Cloudflare's public types](https://github.com/cloudflare/workerd/blob/432f5e92f0a057d2868a68558ea3238f8a93c84b/types/generated-snapshot/index.d.ts),
[pinned workerd declarations](https://github.com/cloudflare/workerd/blob/v1.20260312.1/src/workerd/api/kv.h)
and [implementation](https://github.com/cloudflare/workerd/blob/v1.20260312.1/src/workerd/api/kv.c++).
The runner pins Wrangler 4.73.0, Miniflare 4.20260312.0 and workerd 1.20260312.1.
Revisit the assertions when changing any of them.

The Rust column references
[`KvStore`](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/kv/mod.rs)
and its [builders](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/kv/builder.rs).
The Blood [operation and result types](../../workers/kv_host.blood) use
separate single and bulk formats. A bulk stream or buffer is not representable.

| Runtime API | Rust reference | Local cases |
|---|---|---|
| [get / getWithMetadata](https://developers.cloudflare.com/kv/api/read-key-value-pairs/) | `get`, text/json/bytes/stream and `_with_metadata`, `cache_ttl` | Default, cache-only, each type as string and options object; missing vs empty, literal JSON null, nested JSON, UTF-8, malformed JSON, binary, stream, metadata and nullable `cacheStatus`. |
| Same methods with key arrays | `get_bulk`, text/json with and without metadata | Default, cache-only, type and options forms, Map entries including missing, empty and JSON null, 0/100/101 keys, invalid JSON. |
| [put](https://developers.cloudflare.com/kv/api/write-key-value-pairs/) | `put`, `put_bytes`, `put_stream`, `metadata`, `expiration`, `expiration_ttl` | String including empty, ArrayBuffer, offset Uint8Array view with sentinel bytes, ReadableStream, nested metadata, overwrite clearing metadata, TTL and absolute expiration. |
| [delete](https://developers.cloudflare.com/kv/api/delete-key-value-pairs/) | `delete` | Remove an existing key, repeat after absence, verify persisted absence. |
| [list](https://developers.cloudflare.com/kv/api/list-keys/) | `list`, `prefix`, `limit`, `cursor` | Default and filtered, no matches, limits 0/1/2/1000/1001, cursor round trip, UTF-8 byte order, `list_complete`, expiration, metadata, `cacheStatus`. A native test checks the empty incomplete page case separately. |

## Evidence and bounds

Local run on macOS ARM64 with Blood 0.0.26: **107 HTTP checks passed**,
including repeated reads and 12 concurrent requests. This counts requests,
not independent API methods. The same run passed five native tests. In a
disposable copy, changing only `external`'s seeded `metadata.nested.ok` from
`true` to `false` caused `kv/meta-default` to return 422 and the runner to
exit 1.

The [suite](kv.mjs) seeds local KV with a per-run value and nested metadata via
Wrangler CLI, independently of the Worker. [Blood cases](src/kv_cases.blood)
and [overload checks](src/kv_reads.blood) inspect results across real HTTP.
The runner stops workerd before reading writes through CLI `key get` and
`key list`, restarts against persisted state, and checks a fresh store with
the same binding ID. Concurrent reads use independent Wasm instances.

[Limits](https://developers.cloudflare.com/kv/platform/limits/) exercised:
512/513 UTF-8 key bytes, empty and reserved keys, 1024/1025 serialized
metadata bytes, minimum `cacheTtl` 30 vs 29 seconds, `expirationTtl` 60 vs
59 seconds, future and too-soon absolute timestamps. The Worker checks
specific exception classes and messages. Real expiration uses one deadline
shared with other work; Wrangler dev exposes no virtual clock here.

### Observed local behavior

- Single `getWithMetadata` returned an envelope even on a miss, with
  `value`, `metadata` and `cacheStatus` all null. Stored empty text and
  parsed JSON null retained their metadata in single reads.
- Bulk maps included missing keys with a bare null. With metadata requested,
  this Miniflare returned an envelope for the populated text and nested
  object, but bare `""` for the empty value and bare null for JSON null.
  Those bare values lose their metadata. The wrapped bulk entries lacked a
  `cacheStatus` property. The SDK preserves these distinctions in `KvEntry`;
  bulk JSON null alone cannot distinguish a stored null from a miss.
- `list` and single metadata reads reported a present, null `cacheStatus`.
  A zero list limit behaved like an omitted limit; 1001 was rejected. The
  pinned workerd implementation only forwards positive limits. Use 1–1000.
- Local KV exposed both expiration timestamps before expiry. After the
  deadline, both keys were missing from reads and lists. No assertion
  depends on observing the exact second of deletion.

These are checks against this pinned local runtime. A change to a return
shape or a rejection requires review before changing the expected results.

Streams are consumed and buffered at the Wasm boundary. The suite does not
test backpressure, 25 MiB values or aggregate bulk response limits, maximum
safe integer TTLs, production cache hits or negative caching, edge replication,
rate limits (including same-key writes), quotas or billing. The tests make
fast consecutive writes only to disposable local storage.

Outside this binding: [KV Instant private beta](https://developers.cloudflare.com/kv/platform/limits/#workers-kv-instant),
REST/CLI bulk writes and deletes, namespace administration and the temporary
`deleteBulk` enabled only by `workerdExperimental`. No hosted checks.
