# Catalog: local Fetch and KV

> **Experimental · unstable · incomplete · not production-ready.** Local only.

The [handler](src/handler.blood) accepts a method and a pre-parsed path. It
uses the entire nonempty suffix of `/products/` as a key, without URL
decoding. Both execution paths share `route` and `complete` in Blood.

## Wrangler on macOS

Tested on Apple Silicon with Blood 0.0.26, Xcode Clang, a `wasm-ld` linker,
Node 24.24.0, pnpm 10.34.7, Wrangler 4.73.0 and workerd 1.20260312.1.
Use a Clang with the Wasm backend. If the tools are outside the search path,
set `BLOOD_CC` and `BLOOD_WASM_LD` to their executable paths. The tested
linker was an existing `gcc-ld/wasm-ld` from a Rust toolchain. No Rust build
is involved. See [Blood's Wasm ABI](https://github.com/anomalyco/blood/blob/v0.0.26/docs/guide/ffi.md#webassembly).

From `examples/catalog`, in a clean checkout without `.env` or `.dev.vars`:

```sh
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm run build
pnpm run seed
pnpm run dev
```

The install requires a populated pnpm store. If needed, use `--prefer-offline`
instead of `--offline` to allow registry downloads during installation only.
Build again after editing Blood. The [local launcher](local.sh) requires
macOS `sandbox-exec`, starts with a clean environment, disables metrics,
redirects the registry update check to loopback and restricts IP networking
to localhost. It passes `--local` and stores CLI state and KV data under
`.wrangler/catalog`. The binding ID is synthetic. No account is needed.

Once Wrangler reports ready, in a second terminal in the same directory:

```sh
curl -i http://127.0.0.1:8787/products/tea
pnpm test
```

The [HTTP tests](test.sh) compare status and body bytes for populated, empty,
absent and Unicode values (including a 330-byte value that grows the output
buffer), invalid routes, POST and a 513-byte key that local KV rejects.
Three rounds of four concurrent requests check for crossed responses.

Stop the server with Ctrl-C. Run `pnpm run dev:unbound` in its place and
`pnpm test unbound` in the second terminal. Wrangler's missing `PRODUCTS`
warning is intentional. A product lookup returns 500 and an unrelated path
still returns 404. Stop this server before starting another. To reset local
data, remove `.wrangler/catalog` while stopped and seed again.

### Why JavaScript is present

[Workers exposes Fetch and Wasm through the host](https://developers.cloudflare.com/workers/runtime-apis/webassembly/javascript/).
The [entry point](worker.js) creates one Wasm instance per request. It calls
[`catalog_start`](src/wasm.blood) with UTF-8 method and pathname. Blood returns
an HTTP response or a zero status with a JSON read instruction. The shared
[KV adapter](../../workers/kv.js) awaits the namespace's `get(key)` and
sends a typed `KvResult` to `catalog_finish`. No pointers or mutable state
cross requests. The [binding tests](../../tests/bindings/) exercise the
other KV operations with this adapter.
This tests one buffered local read. Large production payloads, distributed
consistency, performance and hosted execution are unverified.

## Native fixture

The [native example](src/main.blood) supplies a fixed inventory named `PRODUCTS`
through `workers.Kv`. It does not need Wrangler or Node.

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
cp checks/wrong_binding.blood.invalid examples/catalog/src/wrong_binding.blood
blood check
```

Only the second check should fail, on the assignment of `"PRODUCTS"` to
`products`. The compiler cannot check a deployment's binding names.
The [tests](src/main_tests.blood) pass a correctly typed namespace named `OTHER`
to exercise that separate error at runtime (500).
