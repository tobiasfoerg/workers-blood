# worker_build

Run the builder from the **example directory**. Its working directory selects
the consumer package and Wrangler config. For example, from `examples/r2`:

```sh
blood run worker_build -- types --check
blood run worker_build -- r2_demo.fetch --stream --tracing --typed
```

The equivalent build from the repository root is `vp run r2#build`.
`--typed` checks the generated accessors before compiling. See
[generated bindings](../worker/TYPES.md) for regeneration and bootstrap.

[`src/bundle.blood`](src/bundle.blood) discovers handler hooks and stages a
temporary Blood workspace with the `.blood.in` adapters. It checks Wasm
imports and fills in the host calls in [`entrypoint.mjs`](entrypoint.mjs).
Wrangler loads `build/entrypoint.mjs` alongside `build/worker.wasm`.
Set `BLOOD_WASM_LD` to the linker path if `wasm-ld` isn't on `PATH`.
