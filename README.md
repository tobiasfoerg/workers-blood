# workers-blood

> **Experimental · unstable · incomplete · not production-ready.**
> Native tests and freestanding Wasm builds work. **Live KV and R2 are blocked.**

The goal is to make [Cloudflare Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
available through typed [Blood](https://github.com/anomalyco/blood) APIs.
The [binding inventory](BINDINGS.md) compares coverage with workers-rs.
The [public SDK](workers/README.md) exposes KV namespaces, R2 buckets and
Fetch values. Binding calls and tests belong in Blood. This project has no JavaScript adapter.

## What works today

With Blood 0.0.26 installed, run from the workspace root:

```sh
blood test --engine native
blood run catalog.main
```

The [catalog](examples/catalog/) reads a synthetic inventory. The
[shared binding test project](tests/bindings/) exercises KV and R2 validation,
method dispatch and result handling through native Blood test layers. On macOS,
compile both examples to freestanding Wasm and run the native suite with:

```sh
sh tests/bindings/test.sh --offline
```

Without `--offline`, the same command also requires live binding coverage
and exits **2** after the native checks and builds. The pinned workerd
runtime exposes KV and R2 through JavaScript objects. No direct Blood host ABI
has been verified. See the [runtime evidence](tests/bindings/#runtime-boundary)
and coverage ledgers for [KV](tests/bindings/KV.md) and [R2](tests/bindings/R2.md).

## License

Original project sources are licensed under [MIT](LICENSE). Dependencies
retain their own licenses.
