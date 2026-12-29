# workers-blood

> **Experimental · unstable · incomplete · not production-ready.**
> One local Fetch/KV example runs in workerd. No hosted verification or deployment support.

The goal is to make every [Cloudflare Workers binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
available through a typed [Blood](https://github.com/anomalyco/blood) API.
[workers-rs](https://github.com/cloudflare/workers-rs) is a reference for
coverage. Binding types and application logic live in Blood.

## Native example

With the pinned Blood 0.0.26 compiler installed, run from the workspace root:

```sh
blood test --engine native
blood run catalog.main
```

The [catalog handler](examples/catalog/src/handler.blood) accepts a method and
path and returns a status and text body. It reads a product through the
[typed KV service](workers/kv.blood). The [native example](examples/catalog/src/main.blood)
provides a synthetic `PRODUCTS` namespace. It prints two successful reads
(including empty text), a missing key (404) and a simulated failure (503).
No account, credentials, JavaScript or network access required.

## Local Wrangler example

Follow the [catalog instructions](examples/catalog/) to compile Blood to
WebAssembly, seed local `PRODUCTS` KV and test through loopback HTTP on macOS.
The [Worker entry point](examples/catalog/worker.js) handles Fetch objects,
Wasm memory and the asynchronous KV call. Blood selects the binding and key
and decides every application response. The adapter covers one text read
per request. It does not implement the full Fetch or KV APIs.

## Roadmap

1. Generalize the example's two-step read into a reusable Blood interface and
   test multiple asynchronous reads per request.
2. Expand the [binding inventory](BINDINGS.md) one operation at a time,
   including schema-typed Pipelines writes. Track declarations,
   native fixture tests, runtime integration and hosted verification separately.

## License

Original project sources are licensed under [MIT](LICENSE). Dependencies retain
their own licenses.
