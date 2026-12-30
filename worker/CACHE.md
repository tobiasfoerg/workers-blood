# Workers Cache API

## What Cloudflare stores

The [Workers Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)
is local to a data center. Writes do not populate tiered caching and a delete
does not purge every location. Wrangler's local cache is separate from deployed
caches. Use a URL on your own hostname and include every dimension that affects
the representation in the key. Never cache personalized data under a shared key.

Use a GET key and explicit freshness, for example `Cache-Control: public,
max-age=60`. A completed put means the host promise fulfilled. It does not
guarantee a hit. Cache policy, expiration and size still apply. In particular,
avoid `Set-Cookie`: it normally prevents storage. Pinned workerd silently
discards a 304 put and can resolve a put even when storage declines it.
Non-GET puts, status 206 and `Vary: *` are rejected.

Only match and delete support `ignoreMethod`. Neither `ignoreSearch` nor
`ignoreVary` is supported. Preserve `Range`, `If-None-Match` and
`If-Modified-Since` when you want the host to evaluate them. A hit can be
partial (206) or conditional (304). An expired or missing entry is a miss.

## Blood API

`worker.caches.default()` and `worker.caches.open(name)` return a `worker.Cache`.
Named caches are opened by the host on use. `Cache.name` is `Option<str>`
(`None` is the default cache). A name of 1,024 UTF-8 bytes or more is rejected
by pinned workerd when the operation runs. Build operations with
the cache methods:

- `Cache.get(key, options = CacheQueryOptions {})` builds `.Match` (Workers'
  `cache.match`, named `get` as in workers-rs).
- `Cache.put(key, move response)` builds `.Put`; the response is consumed.
- `Cache.delete(key, options = CacheQueryOptions {})` builds `.Delete`.

A key is a URL `str` or a `worker.Request` (`CacheKeyInput`). A request key
snapshots URL, method and headers without reading or disturbing its body.
Incoming `cf` metadata is omitted. Pass an explicit `CacheKey` for cache-specific `cf` options.
The host adapter removes the reserved `cf-cache-namespace` header so that
the chosen cache controls namespace selection.
`CacheKey { url, method = "GET", headers, cf }` can also be supplied directly.
`CacheQueryOptions` supports `ignore_method` and `stream_response` (both default to `false`).

A `@derive(worker.Fetch)` handler may return `worker.CacheStep`. `.Reply(response)`
finishes the request. `.Run(operation, state)` performs one cache operation and
resumes the sibling `pub fn fetch_cache(move result: worker.CacheResult, state: [u8]) -> worker.CacheStep`
in the same namespace (optional `needs { std.Log }`). Results are `.Hit(response)`,
`.Miss`, `.Put`, `.Deleted(bool)` or `.Error(error)`, with `CacheError` variants
`.Invalid(str)`, `.Host(str)`, `.BodyUsed`, `.UnsupportedStream` and `.LimitExceeded`.
`Invalid` and `Host` carry a message; `Deleted(true)` means an entry was removed;
`.Put` means the put settled, not that a later request will hit. Hit responses
have immutable headers.

The builder recognizes `<fetch handler name>_cache` in the same namespace.
Reserve this name for the continuation. Ordinary `worker.Response` handlers
need no changes. Either Fetch signature can start a cache operation. Each
continuation gets the result and its own state; it cannot borrow the original
request, `Env` or `Context`. Carry any needed data in `state`. The native wait
holds no Wasm stack, so other invocations can run while the cache is busy.

For example, after authorizing a DELETE request, a handler can return
`.Run(worker.caches.open("articles").delete(req, worker.CacheQueryOptions { ignore_method: true }), [])`.
Without `ignore_method`, a DELETE request key resolves to `.Deleted(false)`.
Use an absolute URL string when you want a plain GET key without headers.

```blood
namespace app

@derive(worker.Start)
pub fn start() {}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request) -> worker.CacheStep {
    if req.inner.method != "GET" {
        return .Reply(worker.Response.ok("GET only"))
    }
    .Run(worker.caches.default().get(req), std.bytes.of_str(req.inner.url))
}

pub fn fetch_cache(move result: worker.CacheResult, state: [u8]) -> worker.CacheStep needs { std.Log } {
    match move result {
        .Hit(response) => {
            std.Log.info("cache hit with ${state.len()} state bytes")
            .Reply(move response)
        },
        .Miss => {
            let .Ok(key) = try std.text.from_utf8_slice(state) else { return .Reply(worker.Response.error()) }
            let response = worker.Response.ok("hello")
            let .Ok(_) = try response.inner.headers.set("Cache-Control", "public, max-age=60")
                else { return .Reply(move response) }
            .Run(worker.caches.default().put(key, move response), [])
        },
        .Put => .Reply(worker.Response.ok("hello")),
        .Deleted(_) => .Reply(worker.Response.ok("done")),
        .Error(_) => {
            std.Log.warn("cache operation failed")
            .Reply(worker.Response.ok("hello"))
        }
    }
}
```

## SDK limits

These limits are separate from Cloudflare's cache policy and storage limits.

- At most 16 cache operations per invocation.
- Opaque state passed in `.Run` and back to `fetch_cache` is limited to 64 KiB.
  Oversized state is discarded and the error callback receives empty state.
- Buffered cache bodies are limited to 4 MiB.
- `Cache.put` accepts a live response. `CacheQueryOptions { stream_response: true }`
  requests a live hit. Transfer it on the next turn or return it directly.
  An already-used body returns `.Error(.BodyUsed)`. Terminal `.Store` needs a
  buffered response because it serves the same bytes after the write.
- Exceeding the state, body or max-turn limit yields `.Error(.LimitExceeded)`.
  At the max-turn limit it is terminal: `fetch_cache` must return `.Reply(...)`,
  not another `.Run(...)`.
