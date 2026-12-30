# Generated bindings

The opt-in generator writes ordinary Blood to `src/bindings.blood` in
the app's namespace. The file is visible to `blood check` and source
navigation. Blood 0.0.26's language server does not offer dot completion.
The [D1](../examples/d1/src/main.blood), [R2](../examples/r2/src/main.blood)
and [KV](../examples/kv/src/main.blood) examples include their generated files.

## Install and check

From a working SDK workspace build a standalone tool once. Keep this
binary outside the consumer workspace and use the matching SDK revision.

```sh
blood build worker_build -o "$HOME/.local/bin/worker_build"
cd examples/d1
worker_build types
worker_build types --check
blood check --offline
worker_build d1_demo.fetch --tracing --typed
```

Commit the generated file with the app. A new clone can check the app
before running a generator. If declarations are missing, use the standalone
binary: `blood run worker_build` can fail while loading the consumer before
the generator runs. In a healthy workspace `blood run worker_build -- types`
also works. `types` reads the `namespace` line from `src/main.blood` or
accepts it positionally (`types d1_demo`). `--check` compares every byte
without rewriting. `--typed` requires this same check during the build.
Use it in the Wrangler build command as well as CI.

## Target and names

Use the **same target** in generation, CI, the build and Wrangler:

```sh
worker_build types d1_demo --config wrangler.jsonc --env staging
worker_build types d1_demo --config wrangler.jsonc --env staging --check --strict
worker_build d1_demo.fetch --config wrangler.jsonc --env staging --typed
```

Without flags the builder looks for `wrangler.jsonc` then `wrangler.json`
in the app directory and uses the root. `--env` selects only the named
environment's binding arrays and vars. They do not inherit from the root.
Compatibility date and flags inherit unless overridden and contribute to
the target marker. Changing a resource ID or a string value does not change
source. Use separate files/apps for targets with incompatible APIs, or
regenerate before checking a different target.

The local parser handles this JSON/JSONC subset, including comments and
trailing commas. It does not invoke Wrangler, read dotenv or local secret
files, merge environments, discover dashboard resources or support TOML.
Both host code and typed accessors use the same normalized declarations.
Keep names unique. For a keyword, punctuation, an Env method or another
collision, add a stable mapping to `bindings.aliases.jsonc` beside the
config, for example `{"my-cache":"CACHE"}`. This changes only the Blood
method name. Unsupported families and scalar/object vars produce diagnostics
in generation; `--strict` makes warnings fatal.

## Using the accessors

For declared D1 `DB`, R2 `FILES`, KV `CACHE`, and string `API_URL`:

```blood
let db = env.DB()
let files = env.FILES()
let cache = env.CACHE()
let url = env.vars().API_URL() ?? "unconfigured"
```

Storage methods are pure and lazy. Each returns a scoped handle; the host
checks the actual binding on use. Reacquire it as `ctx.env().DB()` after
resume. The `vars()` view borrows the Env. Reading a variable needs
`worker.Environment` and can fail with `worker.EnvError`. Handle errors
locally in entrypoints. Native JSON booleans are not strings. Use
`env.json<T>` for object/array data and explicitly call `env.with_secret`
for a secret; there are no generated secret accessors or embedded values.
No D1 row or KV schema is inferred.

The generated trait is local to the app package. Independent apps can use
the same names for different families. Avoid depending on another app that
exports conflicting extensions. Dynamic `env.d1("DB")`, `env.kv(...)`,
`env.r2(...)` and `env.text(...)` remain available without generation.
