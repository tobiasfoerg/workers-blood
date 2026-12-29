# Public Blood SDK

Applications depend on `workers` and declare `needs { workers.Kv }` for KV
access. The [catalog handler](../examples/catalog/src/handler.blood) uses
only that API. The provider is supplied by the program running the handler.
Only native test and example providers exist. **Live KV is blocked.**

```blood
pub fn product(products: workers.KvNamespace, key: str) -> Option<str>
    needs { workers.Kv } fails { workers.KvError } {
    products.get_text(key)?
}
```

## Public surface

- [Fetch](fetch.blood): `Request { method, path }` and `Response { status, body }`
  model a pre-parsed path and a text response.
- [KV](kv.blood): `Kv` is an effect bundle. `KvNamespace.named("PRODUCTS")`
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

Both read options specify `format` and optional `cache_ttl` in seconds.
`KvFormat` and `KvValue` support `Text`, `Json` (`std.json.Value`), `Bytes`
and `BufferedStream` (both `Vec<u8>`). `KvBulkFormat` supports only `Text`
and `Json`. Bulk keys are `Vec<str>`. There is no live streaming support.

`KvRecord` has optional `value`, `metadata` (JSON) and `cache_status`.
A bare bulk null leaves the requested key in the map with `None`. A wrapped
null is `Some(record)` with `record.value` set to `None`. Empty text stays
present, even for an unwrapped bulk response. Bare JSON null and a missing
value cannot be distinguished when the provider supplies the same null.
Absent and null cache status both become `None` in the SDK. A status value
that contradicts an absent status flag fails decoding.

[Writes and listing](kv_write.blood): `KvWrite` accepts `Text`, `Bytes`,
`BufferedStream` or `View { bytes, offset, length }`. `KvPutOptions` holds
optional JSON metadata and `KvExpiry` (`Never`, `At` Unix seconds, or
`After` seconds). `KvListOptions` holds optional `prefix`, `limit` and
`cursor`. `KvPage` returns `keys`, `cache_status` and an optional next
`cursor`; stop when the cursor is absent. `KvKey` holds `name`, optional
expiration and optional JSON metadata.

## Boundary

The [internal package](../internal/) owns the provider contract, dispatch,
validation, wire types and Wasm output encoding. Blood 0.0.26 rejects direct
use of that transitive dependency by an SDK-only consumer. The native
adapters and low-level tests explicitly declare `workers_internal`.
Another package can deliberately declare it too; there is no friend-only
restriction. Its declarations are outside the supported application API.
