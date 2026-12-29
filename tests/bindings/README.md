# Shared binding tests

> **Experimental · unstable · incomplete · not production-ready.**
> KV is the only suite. Runtime coverage is blocked.

From the repository root on macOS, with Blood 0.0.26, a Wasm-capable
Clang and `wasm-ld` installed:

```sh
sh tests/bindings/test.sh --offline
```

This checks the [source policy](../../AGENTS.md), runs the workspace native
tests, builds and runs the catalog fixture, and compiles the catalog and the
shared test Worker to freestanding Wasm. Temporary HOME, caches and binaries
are removed on exit. The compiler runs offline under macOS `sandbox-exec`
with networking denied. The command needs no account, Node or Wrangler.

The runner also compiles the catalog handler and [consumer example](../../checks/consumer.blood.valid)
in a disposable copy with only `workers` declared as a direct dependency.
It checks each invalid reference separately, matching the diagnostic and
source location for raw calls, provider access, results, Wasm helpers,
private dispatch, handle storage and wrong binding, key or option types.
The guard also compares top-level declarations in SDK source against the
[reviewed names](../../checks/public-sdk.txt) to detect reintroduced provider
types or Wasm helpers. Use explicit `pub` or `priv` at the start of SDK
declarations and put attributes on separate lines. The guard checks this
source convention; it is not a Blood parser. See the [public API](../../workers/README.md).

The runner uses `BLOOD_CC` or `clang` on `PATH`. Before isolating HOME it
checks the linker in order:

1. `BLOOD_WASM_LD`, if supplied.
2. `wasm-ld` on `PATH`.
3. On Apple Silicon macOS only, the existing stable linker at
   `$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld`.

Invalid overrides stop the run. The runner does not invoke Rust tooling
to discover or install a linker.

## Runtime boundary

```sh
sh tests/bindings/test.sh
```

This default command requires live integration. After the offline checks
it exits **2** with `BLOCKED`. It never starts Wrangler or contacts KV.

- Blood 0.0.26 supports [freestanding Wasm exports and imports](https://github.com/anomalyco/blood/blob/v0.0.26/docs/guide/ffi.md#webassembly).
- Pinned workerd [describes bindings as JavaScript objects](https://github.com/cloudflare/workerd/blob/cc4d914a8962e383aae1397dc9090a998377b47e/src/workerd/server/workerd.capnp#L24-L30)
  and [loads Wasm as a module](https://github.com/cloudflare/workerd/blob/cc4d914a8962e383aae1397dc9090a998377b47e/src/workerd/server/workerd.capnp#L288-L290).
  Its [KV methods](https://github.com/cloudflare/workerd/blob/cc4d914a8962e383aae1397dc9090a998377b47e/src/workerd/api/kv.h#L135-L157)
  use the JavaScript interface and promises.
- We have no direct Wasm import contract for these capabilities. Neither
  the [Workers Wasm guide](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)
  nor the tested toolchain establishes one. The project does not use a
  JavaScript call bridge, CLI substitute or REST fallback.

The [test export](src/worker.blood) accepts a compiled case name and
context. It returns 400 for malformed input, 404 for unknown cases and
501 when the host is required. Native tests invoke the export directly.
Compilation alone does not demonstrate Wasm execution in workerd.

## Suite structure

Keep one [Blood workspace member](package.blood), one `bindings_fetch`
export and one runner. Add binding-specific cases and native tests under
`src/`, register the suite in [worker.blood](src/worker.blood) and record
the evidence separately from runtime claims. See the [KV ledger](KV.md).
