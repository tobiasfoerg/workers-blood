# Catalog: local Fetch and KV

The [handler](handler.blood) accepts a method and a pre-parsed path. It
uses the entire nonempty suffix of `/products/` as a key, without URL
decoding. The caller supplies `Env.products` and a `workers.Kv` provider.
The [native example](main.blood) supplies a fixed inventory named `PRODUCTS`.

From the workspace root with Blood 0.0.26 installed:

```sh
blood test --engine native
blood run catalog.main
```

| GET path | Fixture outcome | Handler response |
|---|---|---|
| `/products/tea` | Text | 200 `Green tea` |
| `/products/blank` | Empty text | 200 with an empty body |
| `/products/missing` | Absent key | 404 `Product not found` |
| `/products/offline` | Injected read failure | 503 `Read failed` |

These status codes are application choices. Cloudflare's [single-key read](https://developers.cloudflare.com/kv/api/read-key-value-pairs/)
resolves to `null` for a missing key, represented here as `.None`.
The fixture has no network, persistence, asynchronous execution, caching,
consistency model or key limit enforcement.

## What the type checker catches

`Env.products` requires `workers.KvNamespace`. A plain string cannot fill
that field. To reproduce the [negative case](../../checks/wrong_binding.blood.invalid),
start in a clean disposable copy of the workspace and run:

```sh
blood check
cp checks/wrong_binding.blood.invalid examples/catalog/wrong_binding.blood
blood check
```

Only the second check should fail, on the assignment of `"PRODUCTS"` to
`products`. The compiler cannot check a deployment's binding names.
The [tests](main_tests.blood) pass a correctly typed namespace named `OTHER`
to exercise that separate error at runtime (500).
