# workers-blood

> **Experimental · unstable · incomplete · not production-ready.**
> Native tests and freestanding Wasm builds work. **Live Workers KV is blocked.**

The goal is to make [Cloudflare Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
available through typed [Blood](https://github.com/anomalyco/blood) APIs.
The [binding inventory](BINDINGS.md) compares coverage with workers-rs.
The [public SDK](workers/README.md) exposes typed namespace methods and
Fetch values. Binding calls and tests belong in Blood. This project has no JavaScript adapter.

## What works today

With Blood 0.0.26 installed, run from the workspace root:

```sh
blood test --engine native
blood run catalog.main
```

The [catalog](examples/catalog/) reads a synthetic inventory. The
[shared binding test project](tests/bindings/) exercises KV validation,
method dispatch and result handling through a Blood test layer. On macOS,
compile both examples to freestanding Wasm and run the native suite with:

```sh
sh tests/bindings/test.sh --offline
```

Without `--offline`, the same command also requires live binding coverage
and exits **2** after the native checks and builds. The pinned workerd
runtime exposes KV through JavaScript objects. No direct Blood host ABI
has been verified. See the [runtime evidence](tests/bindings/#runtime-boundary)
and [KV coverage ledger](tests/bindings/KV.md).

## License

Original project sources are licensed under [MIT](LICENSE). Dependencies
retain their own licenses.
