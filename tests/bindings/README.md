# Local binding integration tests

> **Experimental · unstable · incomplete · not production-ready. Never deploy this Worker.**

One project compiles one Worker for all implemented suites. Today that means
[Workers KV](KV.md). The [catalog](../../examples/catalog/) remains a separate
application example.

From the repository root on macOS, with Blood 0.0.26, a Wasm-capable Clang,
`wasm-ld`, Node 24 and the catalog's pinned local dependencies already installed:

```sh
sh tests/bindings/test.sh
```

Set `BLOOD_CC` and `BLOOD_WASM_LD` to absolute executable paths if the tools
aren't on `PATH`. See the [catalog prerequisites](../../examples/catalog/README.md).
The command does not install dependencies. Keep loopback port 8797 free.

The script runs the native tests, builds current Blood sources for
`wasm32-unknown-unknown`, then launches Wrangler against a disposable copy.
It isolates HOME, caches, logs and local data, strips credentials from the
environment, disables telemetry, redirects registry checks to loopback and
requires the macOS sandbox. `--local` and `remote = false` keep KV local.
No preexisting namespace, Worker or account is required. Each invocation
starts fresh; normal exit or interruption removes the scratch directory.
The expiry check needs just over a minute of wall time including other work.

The HTTP entry accepts only loopback POSTs with a per-run marker supplied
by the local runner. Clients select compiled case names. They cannot supply
an arbitrary binding, operation, key or value. Blood chooses the inputs and
checks typed replies. The Worker uses the same [Wasm bridge](../../workers/host.js)
and [KV adapter](../../workers/kv.js) as the catalog. The Node runner manages
processes, time, loopback requests and independent CLI observations.

## Adding a suite

1. Add the real SDK types and host transport for the binding being tested.
2. Define its cases under `src/` and register planning and verification in
   [worker.blood](src/worker.blood). Use the existing `bindings_step` export.
3. Configure only local resources in [wrangler.toml](wrangler.toml) and
   register the transport in [worker.js](worker.js).
4. Add a suite module alongside [kv.mjs](kv.mjs) and register it in
   [runner.mjs](runner.mjs). Reuse `serve` and `command`, choose a unique
   state directory, and document evidence and limitations. The default
   command runs every registered suite; exceptions fail the run.
