# workers-blood

Write Cloudflare Workers in Blood. The [SDK](worker/README.md) provides HTTP
handlers, streaming bodies, Cache, KV, R2 and D1. The [builder](worker_build/README.md)
compiles the handler to WebAssembly and generates the JavaScript entrypoint
that connects it to the Workers runtime.

## Run locally

Use Blood **0.0.26**, a Wasm linker (`wasm-ld`), pnpm **10.34.7** and
Vite+ (`vp`). From the repository root:

```sh
pnpm install --frozen-lockfile
vp run basic#dev --port 18929 --inspector-port 18928
```

Open [the JSON endpoint](http://127.0.0.1:18929/json) or run
`curl http://127.0.0.1:18929/json` in another terminal. Wrangler builds the
[basic handler](examples/basic/src/main.blood) automatically. The examples
use local resources and need no Cloudflare credentials.

## Where to start

- [Basic responses](examples/basic/README.md) and [a caching proxy](examples/proxy/README.md).
- [KV](examples/kv/README.md), [R2](examples/r2/README.md) and [D1](examples/d1/README.md) with [generated bindings](worker/TYPES.md).
- [Portable Web APIs](pkg/web_sys/README.md) and [tracing](pkg/tracing/README.md).

For asynchronous I/O, return a [typed step](worker/HTTP.md) and handle the
result in `fetch_resume`. Continuation state is limited to 64 KiB. For bodies
over the 4 MiB buffered limit, use [streaming](worker/STREAMING.md).

## Verify

```sh
blood check --offline
blood lint
blood test pkg/web_sys --engine native
blood test pkg/web_sys --engine native --release
vp run build
```

The tests cover the portable package. The build compiles all five Workers;
use the example guides to exercise runtime bindings locally.

## License

[MIT](LICENSE). Source and redistribution notices accompany the
[WHATWG labels](pkg/web_sys/src/encoding_labels.blood),
[single-byte](pkg/web_sys/src/encoding_single_byte_indices.blood) and
[multibyte indexes](pkg/web_sys/src/encoding_multibyte_indices.blood),
[Unicode properties](pkg/web_sys/src/url_idna_properties.blood) and
[adapted Web Platform Tests](pkg/web_sys/src/encoding_wpt_tests.blood).
