# Workers KV

Run [examples/kv](../examples/kv/README.md) with local Wrangler. Declare each
namespace in the selected `kv_namespaces` array in `wrangler.jsonc` or
`wrangler.json` next to the app. Rebuild when declarations change. The builder
uses only the binding names. See [target selection](TYPES.md) for `--env`. TOML is unsupported.

```blood
namespace app

@derive(std.Json)
pub struct State { pub key: str }

@derive(worker.Start)
pub fn start() {}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request, env: worker.Env, ctx: worker.Context) -> worker.Step<State> {
    let kv = env.kv("STORE")
    let state = State { key: "welcome" }
    .Kv(kv.get(state.key), move state)
}

pub fn fetch_resume(move event: worker.ResourceEvent, state: State, ctx: worker.Context) -> worker.Step<State> {
    let .Kv(result) = move event else { return .Reply(worker.Response.error()) }
    match move result {
        .Found(value) => .Reply(worker.Response.ok(value.text() ?? "Invalid text")),
        .Missing => {
            let kv = ctx.env().kv("STORE")
            .Kv(kv.put_text(state.key, "Hello"), state.clone())
        },
        .Stored => .Reply(worker.Response.ok("Hello")),
        _ => .Reply(worker.Response.error()),
    }
}
```

This example initializes a missing value. Concurrent writes can race; KV
doesn't offer an atomic read-modify-write operation. Use fixed, trusted binding
names. `env.kv` does no I/O. The private target carries its invocation ID
and name into the operation. Only the generated entrypoint resolves a live
resource. After each wait, get a new handle from `ctx.env()`; keep only owned
JSON data in `State` (64 KiB). The same 16-operation budget covers KV, Fetch
and Cache. `worker.ResourceEvent` adds `.Kv` to the existing HTTP and Cache
cases in one `fetch_resume`. Existing `worker.Event` handlers remain valid
for HTTP and Cache. A KV step requires `ResourceEvent`.

## Operations and results

| `worker.Kv` method | `worker.KvResult` on success |
|---|---|
| `get(key, read)`, `get_with_metadata(key, read)` | `.Found(KvValue)` or `.Missing` |
| `stream(key, read)`, `stream_with_metadata(key, read)` | `.Body(KvBody)` or `.Missing` |
| `get_many(keys, read)`, `get_many_with_metadata(keys, read)` | `.Many(Vec<KvEntry>)` |
| `put(key, value, options)`, `put_text`, `put_bytes`, `put_json<T>`, `put_stream` | `.Stored` |
| `delete(key)` | `.Deleted` (also for an absent key) |
| `list(options)` | `.Page(KvPage)` |

Options are optional. Keys must be nonempty, at most 512 UTF-8 bytes and
different from `.` and `..`.

- `KvRead { format: .Bytes }` preserves all bytes. `.Text` (default) decodes
  UTF-8 with replacement for malformed sequences. `.Json` requires strict
  UTF-8 and valid JSON and preserves the original text, including literal
  `null`. Malformed bytes (including a bad sequence inside a JSON string) or
  a leading BOM return `.InvalidJson`. Use `value.bytes`, `value.text()` or
  `value.json<T>()`. An empty value is present. `cache_ttl: .Some(30)` sets
  the minimum allowed edge cache TTL in seconds. Local Wrangler cannot
  verify distributed staleness.
- `stream` and `stream_with_metadata` ignore `.format` and return raw value
  bytes in `KvBody.stream`, with optional `metadata` and `cache_status`.
  Move the stream into a response `.Stream` body or a
  [reader operation](STREAMING.md); keep it out of serialized state. Use
  `body.metadata_json<T>()` to decode returned metadata. A missing key has no
  stream and returns `.Missing`.
- Bulk reads accept 1–100 keys and text or JSON. Look up entries by `key`;
  the native Map collapses duplicate keys. `.None` means missing.
- `KvWrite` accepts `.Text`, `.Bytes`, `.Json` (strictly validated JSON
  text) or `.Stream`. `put_json` encodes a `std.Json` value and stores it
  through the validated JSON path. `put_stream` takes a known-length
  invocation-owned stream, normally `req.stream()` with `Content-Length`.
  Declare the output size of a transform with `source.with_length(n)`.
  `KvPut` accepts either `expiration` (Unix seconds at least 60
  seconds ahead) or `expiration_ttl` (at least 60 seconds). The pinned
  runtime accepts times through 2147483647.
  Supply `metadata: .Some(std.json.encode(record))` as raw JSON text. The
  host checks JSON number tokens before parsing, so unsafe integers and
  non-finite or underflowing/overflowing numbers return `.InvalidJson`
  instead of being silently rounded; use strings for identifiers outside the
  safe range. After parsing, the compacted metadata must be at most 1024
  bytes or the write returns `.LimitExceeded`. A write replaces the previous
  metadata; JSON `null` reads back as absent metadata.
  Reads also reject unsafe integral or non-finite numbers in native metadata,
  including nested list and bulk entries. Native metadata uses JavaScript
  numbers: decimal precision and the sign of zero may change. Store exact
  decimals as strings. Already rounded values cannot be reconstructed.
- For `KvList`, pass `prefix` (up to 512 bytes), `limit` (1–1000) and
  `cursor` as options. Keep the same prefix and pass the opaque cursor
  until `list_complete`, even on an empty page. Each key has a name,
  optional expiration and optional JSON metadata. Decode metadata with
  `metadata_json<T>()` on a key, entry, value or streaming body.
  `cache_status` is optional on pages, entries and values; local observations
  can be absent.

## Large values and limits

Buffered single reads consume a bounded native stream and are capped at
4 MiB per value or encoded result envelope. Buffered writes are also capped
at 4 MiB before reaching KV. Exceeding either limit returns `.LimitExceeded`.
Live single-key streams bypass that buffered envelope: `put_stream` forwards
the known-length upload directly, and `stream`/`stream_with_metadata` return
the native body after reading its metadata. A local Wrangler round trip
preserved a 6 MiB streaming value byte for byte. Unknown-length uploads are
still rejected.

Bulk reads materialize the native Map before checking the 4 MiB result cap;
a bulk result can fail below 4 MiB of raw value bytes once JSON escaping is
included. There is no bulk write or experimental bulk delete. The SDK also
allows 128 KiB per encoded command and the shared 16-operation turn budget.

## Errors and privacy

Handle `.Kv(.Error(err))` separately from `.Kv(.Missing)`. `KvError` is
`MissingBinding` for an absent name, `WrongBinding` for an undeclared or
wrong-kind resource, `Scope` for a stale invocation, `Invalid` for bad
keys/options or native 400/414 failures, `InvalidJson` for strict JSON,
metadata-number or result-decoding failures, `LimitExceeded` for size or
turn limits, `Throttled` for a native 429, and `Unavailable` for other host
failures. Raw host messages are not returned. A later typed decode can still
fail if the JSON doesn't match your schema.

Migration: exhaustive `KvResult` matches need the new `.Body(KvBody)` case,
and exhaustive `KvError` matches need `.Throttled`.
Previously a 429 fell through to `.Unavailable`; treat it as its own
rate-limit outcome. Strict JSON and metadata-number validation can turn
inputs that previously rounded or decoded into `.InvalidJson`.

With `--tracing`, SDK spans use fixed `worker.kv.*` names and outcomes.
They omit names of bindings, keys, values, metadata, cursors and raw errors.
**Native workerd tracing can include keys and prefixes.** Local Explorer
showed `kv_get`, `kv_getWithMetadata`, `kv_put`, `kv_delete` and `kv_list`
under `blood.handler`. The SDK adds no duplicate native operation spans.
Keep sensitive data out of keys, prefixes, URLs and application logs.

References: Cloudflare [reads](https://developers.cloudflare.com/kv/api/read-key-value-pairs/),
[writes](https://developers.cloudflare.com/kv/api/write-key-value-pairs/),
[listing](https://developers.cloudflare.com/kv/api/list-keys/) and
[workers-rs KV](https://github.com/cloudflare/workers-rs/tree/main/worker/src/kv).
