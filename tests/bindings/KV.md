# Workers KV coverage ledger

**Current scope: native Blood contract tests and freestanding Wasm builds.**
There is no live `KvHost` implementation. The [runtime explanation](README.md#runtime-boundary)
describes why the default integration command fails closed.

## Current evidence

The [SDK](../../workers/README.md) translates namespace methods into
[internal operations](../../internal/kv_host.blood).
[`KvCall.execute`](../../internal/kv_dispatch.blood) validates inputs before
dispatching through one of five Blood service methods. The native
[dispatch probe](src/dispatch_tests.blood) asserts exact arguments and
returns controlled results. It has no storage. [Case tests](src/kv_tests.blood)
exercise selection, input validation and independent result comparisons.

The [catalog](../../examples/catalog/) and dispatch probe both use
[`KvNamespace.get_text`](../../workers/kv.blood) through `KvCall.execute`.
Only a matching, unwrapped single text or null reply is accepted. Tests
cover empty text, missing keys, invalid input, unbound namespaces, provider
errors and replies with the wrong operation, key, format or wrapper.

| Public method | Native evidence | Missing runtime evidence |
|---|---|---|
| [get](https://developers.cloudflare.com/kv/api/read-key-value-pairs/) | Single and bulk request construction, default/type/options forms, text dispatch, key count and cache TTL validation | Actual reads, maps, parsing and cache effects |
| `getWithMetadata` | Single and bulk request construction, bulk JSON dispatch, rejection of stale text and altered nested metadata | Host nullability, cache status and persisted metadata |
| [put](https://developers.cloudflare.com/kv/api/write-key-value-pairs/) | Text dispatch, typed buffer/view/stream inputs, metadata and time validation | Writes, overwrite, TTL and absolute expiration |
| [delete](https://developers.cloudflare.com/kv/api/delete-key-value-pairs/) | Key forwarding and propagation of a provider rejection | Removal and idempotence |
| [list](https://developers.cloudflare.com/kv/api/list-keys/) | Prefix, cursor, limit, returned page and [empty incomplete page](../../internal/kv_host_tests.blood) | Actual ordering and pagination |

The [cases](src/kv_cases.blood) and [read variants](src/kv_reads.blood)
preserve expected outcomes for a future direct provider. Constructing a
case does not establish that the real operation works.

Native boundaries include 512/513 UTF-8 key bytes, empty and reserved keys,
1024/1025 bytes of serialized metadata, 0/100/101 bulk keys, 29/30 seconds
of cache TTL, 59/60 seconds of relative expiry, absolute expiry and list
limits. The validator rejects zero list limit. Streams use buffered byte
values. No streaming backpressure, 25 MiB payload, aggregate bulk response
size, production cache, consistency, quota or rate-limit tests are claimed.

## Reference scope

Compare the [pinned workerd declarations](https://github.com/cloudflare/workerd/blob/cc4d914a8962e383aae1397dc9090a998377b47e/src/workerd/api/kv.h)
and [public type snapshot](https://github.com/cloudflare/workerd/blob/432f5e92f0a057d2868a68558ea3238f8a93c84b/types/generated-snapshot/index.d.ts#L2133-L2295)
with [workers-rs `KvStore`](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/kv/mod.rs)
and [builders](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/kv/builder.rs).
Blood currently uses string keys, separate single/bulk formats, dynamic
JSON values and tagged results. It does not expose a JavaScript Promise,
typed key restrictions, generic result inference or a live readable stream.

Outside the ordinary runtime binding: [KV Instant private beta](https://developers.cloudflare.com/kv/platform/limits/#workers-kv-instant),
REST/CLI bulk writes and deletes, namespace administration and workerd's
experimental test-only `deleteBulk`.

## Historical results

Revision `e3a1771` used a JavaScript adapter with Wrangler 4.73.0,
Miniflare 4.20260312.0 and workerd 1.20260312.1. Its 107 HTTP checks,
CLI cross-checks, persistence and real expiry observations, and the 23
catalog HTTP checks **do not verify the current implementation**. That
adapter and the corresponding HTTP tests have been removed.

In that local runtime, single metadata misses had null value, metadata
and cache status. Bulk metadata responses included bare null for missing
or JSON-null values and a bare empty string for empty text. Wrapped bulk
entries lacked `cacheStatus`. List and single metadata responses had a
present, null `cacheStatus`. Zero list limit behaved like an omitted limit.
These observations are historical and do not establish edge behavior.
