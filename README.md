# workers-blood

> **Experimental · unstable · incomplete · not production-ready.**
> Native fixtures only. No Workers host adapter or deployment support.

The goal is to make every [Cloudflare Workers binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
available through a typed [Blood](https://github.com/anomalyco/blood) API.
[workers-rs](https://github.com/cloudflare/workers-rs) is a reference for
coverage. Binding types and application logic belong in Blood. Any future
host glue needs a demonstrated runtime requirement.

## Try the first increment

With the pinned Blood 0.0.26 compiler installed, run from the workspace root:

```sh
blood test --engine native
blood run catalog.main
```

The [catalog handler](examples/catalog/handler.blood) accepts a method and
path and returns a status and text body. It reads a product through
`workers.Kv.get_text(env.products, key)`. The [example](examples/catalog/)
provides a synthetic `PRODUCTS` namespace. It prints two successful reads
(including empty text), a missing key (404) and a simulated failure (503).
No account, credentials, JavaScript or network access required.

The [SDK](workers/) defines request and response values, a named KV namespace
and a read service. The example supplies the implementation. There is no
HTTP listener, full Fetch API, or connection to Cloudflare KV.

## Roadmap

1. Investigate how a Workers host can invoke Blood and complete asynchronous
   KV reads. Run the same cases across that boundary before claiming runtime
   support.
2. Expand the [binding inventory](BINDINGS.md) one operation at a time,
   including schema-typed Pipelines writes. Track declarations,
   native fixture tests, runtime integration and hosted verification separately.

## License

Original project sources are licensed under [MIT](LICENSE). Dependencies retain
their own licenses.
