# workers-blood

Write Cloudflare Workers in Blood. The [SDK](worker/README.md) provides HTTP
handlers, streaming bodies, service and static asset fetches, Cache, KV, R2 and D1. The [builder](worker_build/README.md)
compiles the handler to WebAssembly and generates the JavaScript entrypoint
that connects it to the Workers runtime.

## Run locally

Use Blood **0.0.28**, a Wasm linker (`wasm-ld`), pnpm **10.34.7** and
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
- [Call a local Worker and serve static assets](examples/fetchers/README.md).
- [Read typed variables, required secrets and Secrets Store bindings](examples/environment/README.md).
- [Send and consume Queue messages and run scheduled jobs](examples/events/README.md).
- [KV](examples/kv/README.md), [R2](examples/r2/README.md) and [D1](examples/d1/README.md) with [generated bindings](worker_build/README.md#generated-bindings).
- [Portable Web APIs](pkg/web_sys/README.md), [Fetch router](pkg/router/README.md) and [Worker observability](worker/README.md#observability).
- [Local Strobe benchmarks](bench/README.md): compare Blood with workers-rs, TypeScript or a Git revision.

See the SDK for [typed steps](worker/README.md#typed-steps),
[limits](worker/README.md#sdk-limits) and [streaming](worker/README.md#streaming).

## Verify

```sh
blood check --offline
blood lint
blood test pkg/web_sys --engine native
blood test pkg/web_sys --engine native --release
blood test pkg/router --engine native
blood test pkg/router --engine native --release
vp run build
```

The tests cover the portable Web APIs and router. The build compiles all example Workers;
use the example guides to exercise runtime bindings locally.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/), for example
`fix(r2): preserve the range length`. `pnpm install` sets up the Vite+
`commit-msg` hook to run commitlint. If you already use a custom hooks
directory, check `pnpm exec vp hooks status` and have your existing
`commit-msg` hook run `pnpm exec commitlint --edit "$1"`.

## License

[MIT](LICENSE). Source and redistribution notices accompany the
[WHATWG labels](pkg/web_sys/src/encoding_labels.blood),
[single-byte](pkg/web_sys/src/encoding_single_byte_indices.blood) and
[multibyte indexes](pkg/web_sys/src/encoding_multibyte_indices.blood),
[Unicode properties](pkg/web_sys/src/url_idna_properties.blood) and
[adapted Web Platform Tests](pkg/web_sys/src/encoding_wpt_tests.blood).
