# worker_build

Run the builder from the **example directory**. Its working directory selects
the consumer package and Wrangler config. For example, from `examples/r2`:

```sh
blood run worker_build -- types --check
blood run worker_build -- r2_demo.fetch --stream --tracing --typed
```

The equivalent build from the repository root is `vp run r2#build`.
`--stream` selects live uploads; `--tracing` enables the
[structured subscriber](../pkg/tracing/README.md). `--typed` verifies the
generated accessors before compiling.

[`src/bundle.blood`](src/bundle.blood) discovers handler hooks and stages a
temporary Blood workspace with the `.blood.in` adapters. It checks Wasm
imports and fills in the host calls in [`entrypoint.mjs`](entrypoint.mjs).
Wrangler loads `build/entrypoint.mjs` alongside `build/worker.wasm`.
Set `BLOOD_WASM_LD` to the linker path if `wasm-ld` isn't on `PATH`.

## Generated bindings

`blood run worker_build -- types` writes `src/ext/bindings.blood` in the
app's namespace. Commit this file with the app. It defines a local
`Bindings` trait for `worker.Env` and, for string variables, a borrowed
`Vars` view. Storage accessors such as `env.DB()` are pure. Reading
`env.vars().API_URL()` needs `worker.Environment` and can fail with
`worker.EnvError`. See [runtime binding semantics](../worker/README.md#bindings).

`types` infers the namespace from `src/main.blood` or accepts an explicit
name (`types d1_demo`). `types --check` compares every byte without
regenerating. Use matching `--config` and `--env` options for generation,
checks, the Worker build and Wrangler:

```sh
worker_build types d1_demo --config wrangler.jsonc --env staging
worker_build types d1_demo --config wrangler.jsonc --env staging --check --strict
worker_build d1_demo.fetch --tracing --typed --config wrangler.jsonc --env staging
```

The local parser looks for `wrangler.jsonc` then `wrangler.json`. It
supports comments and trailing commas, excludes TOML and never loads
dotenv, secret files or dashboard resources. Host selectors and accessors
share one target. Without `--env` it uses the root. Named environments
do **not** inherit root KV, R2, D1 or variable declarations. The target,
effective compatibility date and flags contribute to drift detection.
Resource IDs and variable values stay out of generated source.

For punctuation, keywords or collisions, map the original name to a
stable method in `bindings.aliases.jsonc` beside the Wrangler config,
for example `{"my-cache":"CACHE"}`. This leaves the runtime name unchanged.
Use unique names and a single alias file. Non-string variables and known
unsupported binding families produce warnings; `--strict` treats them as
errors. No secret accessors are generated.

### Bootstrap and migration

If the app already calls missing accessors, `blood run` can fail before the
generator starts. Build a standalone tool in a working copy of the same SDK
revision, then use it from the affected application directory:

```sh
# From the working workspace root:
mkdir -p "$HOME/.local/bin"
blood build worker_build -o "$HOME/.local/bin/worker_build"
# From the affected app:
"$HOME/.local/bin/worker_build" types
"$HOME/.local/bin/worker_build" types --check
```

`types` creates `src/ext/` and moves a recognized legacy `src/bindings.blood`
there before refreshing it. `--check` and `--typed` reject the old location.
If both files exist, inspect them and remove the redundant generated copy
before rerunning. The generator refuses to move or overwrite unrecognized
files. Keep custom extensions in separately named source files.
