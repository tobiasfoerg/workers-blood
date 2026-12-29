# Public Blood SDK

Applications depend on one package, `workers`. Declare `needs { workers.Kv }` for KV
access. `put` also needs `std.sys.Clock` for absolute expiry validation.
The [catalog handler](../examples/catalog/src/handler.blood) uses
only that API. The provider is supplied by the program running the handler.
Only native test and example providers exist. **Live KV and R2 are blocked.**

```blood
pub fn product(products: workers.KvNamespace, key: str) -> Option<str>
    needs { workers.Kv } fails { workers.KvError } {
    products.get_text(key)?
}
```

## KV namespaces

- [Fetch](src/fetch.blood): `Request { method, path }` and `Response { status, body }`
  model a pre-parsed path and a text response.
- [KV](src/kv/namespace.blood): `Kv` is a typed service. `KvNamespace.named("PRODUCTS")`
  constructs an opaque handle. It resolves the binding on use. Keys are `str`.
  `KvError` distinguishes `InvalidInput`, `Unbound`, `Rejected` and
  `InvalidResponse`. The provider's raw error details stay internal.

| Namespace method | Return |
|---|---|
| `get_text(key)` | `Option<str>` |
| `get(key, KvReadOptions)` | `Option<KvValue>` |
| `get_with_metadata(key, KvReadOptions)` | `KvRecord` |
| `get_many(keys, KvBulkOptions)` | `Map<str, Option<KvValue>>` |
| `get_many_with_metadata(keys, KvBulkOptions)` | `Map<str, Option<KvRecord>>` |
| `put(key, KvWrite, KvPutOptions)` | `()` |
| `delete(key)` | `()` |
| `list(KvListOptions)` | `KvPage` |

Both [read options](src/kv/read.blood) specify `format` and optional `cache_ttl` in seconds.
`KvFormat` and `KvValue` support `Text`, `Json` (`std.json.Value`), `Bytes`
and `BufferedStream` (both `Vec<u8>`). `KvBulkFormat` supports only `Text`
and `Json`. Bulk keys are `Vec<str>`. There is no live streaming support.

`KvRecord` has optional `value`, `metadata` (JSON) and `cache_status`.
A bare bulk null leaves the requested key in the map with `None`. A wrapped
null is `Some(record)` with `record.value` set to `None`. Empty text stays
present, even for an unwrapped bulk response. Bare JSON null and a missing
value cannot be distinguished when the provider supplies the same null.
Absent and null cache status both become `None` in the SDK. The typed
service has no separate presence flag that could contradict the value.

[Writes](src/kv/write.blood): `KvWrite` accepts `Text`, `Bytes`,
`BufferedStream` or `View { bytes, offset, length }`. `KvPutOptions` holds
optional JSON metadata and `KvExpiry` (`Never`, `At` Unix seconds, or
`After` seconds). The caller must supply `std.sys.Clock` for any `put`.
Only `At` reads the clock. Validation uses whole Unix seconds, rejects
pre-epoch clocks and requires at least 60 seconds. A caller-supplied clock
cannot establish the storage provider's actual time.

[Listing](src/kv/list.blood): `KvListOptions` holds optional `prefix`, `limit` and
`cursor`. `KvPage` returns `keys`, `cache_status` and an optional next
`cursor`. Stop on `list_complete`. An incomplete page needs a nonempty
cursor even when no keys were returned; a complete page clears any stale
cursor. `KvKey` holds `name`, optional
expiration and optional JSON metadata.

## R2 buckets

Declare `needs { workers.R2 }` and `fails { workers.R2Error }`. Construct
an opaque bucket with `workers.R2Bucket.named("FILES")`. As with KV, naming
a binding does not contact the host. See the [R2 coverage ledger](../tests/bindings/R2.md)
for limits, examples of supported inputs and provider responsibilities.

| Bucket method | Return |
|---|---|
| `head(key)` | `Option<R2Object>` |
| `get(key, R2GetOptions)` | `R2GetResult`: `Missing`, `ConditionFailed(R2Object)` or `Found(R2ObjectBody)` |
| `put(key, R2Data, R2PutOptions)` | `R2PutResult`: `Stored(R2Object)` or `ConditionFailed` |
| `delete(key)` / `delete_many(keys)` | `()` |
| `list(R2ListOptions)` | `R2Page` with objects, delimited prefixes, truncation and cursor |
| `create_multipart_upload(key, R2MultipartOptions)` | `R2MultipartUpload` |
| `resume_multipart_upload(key, upload_id)` | `R2MultipartUpload` constructed locally, no effect or existence check |

```blood
pub fn read(bucket: workers.R2Bucket, key: str) -> workers.R2GetResult
    needs { workers.R2 } fails { workers.R2Error } {
    bucket.get(key, workers.R2GetOptions {})?
}
```

[Reads](src/r2/read.blood) accept `R2Conditional` and `R2Range`.
[Objects](src/r2/object.blood) carry `R2HttpMetadata`, custom metadata,
`R2Checksums`, `R2StorageClass` and an optional `R2ReturnedRange`.
`R2ObjectBody` exposes `object`, buffered `bytes`, `text()` (UTF-8) and
`json<T>()` (typed Blood JSON). [Writes](src/r2/write.blood) accept
`R2Data.Text` or `R2Data.Bytes` and at most one `R2Checksum`.
[Lists](src/r2/list.blood) can request metadata with `R2Include`.
[Uploads](src/r2/multipart.blood) expose `key()`, `upload_id()`,
`upload_part(number, data)` returning `R2UploadedPart`, `complete(parts)`
returning `R2Object` and `abort()` returning `()`.

`R2Error` distinguishes `InvalidInput`, `InvalidResponse`, `Unbound` and
`Provider { code, message }`. The numeric code is optional.

## Layer boundary

The [KV dispatcher](src/kv/dispatch.blood) and [R2 methods](src/r2/bucket.blood)
construct `KvBinding` and `R2Binding` respectively. Every service operation
requires one of these opaque layer arguments. A client with a namespace or
bucket cannot construct the argument or use the handle in its place.
Layers can use `binding.matches("PRODUCTS")` to identify a binding. The
[native inventory](../examples/catalog/src/main.blood) implements `workers.Kv`
using public SDK types. The [R2 probe](../tests/bindings/src/r2_probe_tests.blood)
implements `workers.R2`. Providers are trusted: the type boundary cannot
prevent a layer from retaining or delegating an argument it has received.

`KvCall`, `KvResult` and `execute` are private. The SDK has no dependency
on the test vectors, native fixture or Wasm adapters.
