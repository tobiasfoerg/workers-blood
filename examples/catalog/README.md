# Catalog: native Fetch and KV fixture

> **Experimental · unstable · incomplete · not production-ready.**
> No live KV provider or HTTP server.

From the repository root with Blood 0.0.26:

```sh
blood test --engine native
blood run catalog.main
```

The [handler](src/handler.blood) uses the nonempty suffix of `/products/`
as a key without URL decoding. Its `Env.products` field requires a
`workers.KvNamespace`. The [native fixture](src/main.blood) supplies
`PRODUCTS` through `workers.Kv`.

| GET path | Synthetic outcome | Application response |
|---|---|---|
| `/products/tea` | Text | 200 `Green tea` |
| `/products/blank` | Empty text | 200 with an empty body |
| `/products/missing` | Absent key | 404 `Product not found` |
| `/products/offline` | Injected read failure | 503 `Read failed` |

The [tests](src/main_tests.blood) also check method and route errors and
a correctly typed but unknown binding (500). To verify the compile-time
error, in a disposable copy of the workspace run:

```sh
blood check
cp checks/wrong_binding.blood.invalid examples/catalog/src/wrong_binding.blood
blood check
```

The second check must refuse `str` where `workers.KvNamespace` is expected.

## Wasm

The [shared runner](../../tests/bindings/) compiles `catalog_fetch`.
The [export](src/wasm.blood) returns 405 for unsupported methods, 404 for
unknown routes and **501** wherever a real KV provider is required.
`Inventory` is never substituted for live KV in that export.

Wrangler is still pinned as a development dependency. No package install
is needed for these Blood checks. The old JavaScript-assisted `dev`, `seed`
and loopback tests were removed; see [historical results](../../tests/bindings/KV.md#historical-results).
