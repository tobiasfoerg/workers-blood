# workers-blood

## Commits

- Use Conventional Commits for commits and the final squash title, e.g. `perf(headers): avoid copying values (#13)`. GitHub squashes skip local hooks, so validate the exact title with `printf '%s\n' "$title" | pnpm exec commitlint` before merging.

## Verification

- From the root: `pnpm install --frozen-lockfile`, `blood check --offline`, `blood lint`. Blood is pinned to `0.0.28` in both `workspace.blood` and the builder's staged workspace.
- Use only the active checkout's Blood pin for tests, verification and benchmarks, including older PRs and main. Align both pins in disposable inputs before running Blood. Report pin-only adjustments explicitly. `pnpm bench:pr` handles this for both sides.
- Keep tests and fixtures in `pkg/web_sys` (Blood package `web_api`). Run `blood test pkg/web_sys --engine native` and repeat with `--release`. The [IDNA supplement](pkg/web_sys/README.md) runs separately in a disposable copy.
- Run `vp run build` for all examples or `vp run r2#build` for one. `blood check` alone misses generated adapters. Each example's script selects its own handler, streaming, tracing and typed-binding flags.
- Verify runtime bindings through the local Wrangler examples. REST, CLI and fixture results don't establish binding coverage. For D1, run `vp run d1#dev --port 18935 --inspector-port 18936`, then `curl -X POST http://127.0.0.1:18935/d1/init`. Keep the local placeholder IDs.
- The [proxy](examples/proxy/README.md) hardcodes the basic Worker at `127.0.0.1:18929`. Run both with distinct inspector ports. Wrangler can retain cached responses across restarts.

## Build and runtime boundaries

- Keep portable Web semantics in `pkg/web_sys` and Workers policy in `worker`. For example, `worker.Response.json` preserves exact `std.Json` bytes via `json_worker`; portable `web_api.Response.json` uses JavaScript number formatting.
- `worker_build/src/bundle.blood` stages only the consumer, `worker`, `web_api`, `tracing`, `router` and a generated entry. Extra workspace dependencies aren't copied automatically. Edit the `.blood.in` templates and builder sources; `examples/*/build/` is disposable.
- Keep binding APIs and routing in Blood. Confine host glue to `worker_build/entrypoint.mjs` and closed, generated binding/method cases. Don't add JS/TS helpers or arbitrary host dispatch.
- Async operations return `Step` and continue in `<handler>_resume`. Only owned JSON state crosses the wait (64 KiB); reacquire handles from `ctx.env()` on resume. Never suspend the shared Wasm stack or replay the handler.

## Generated bindings

- KV, R2 and D1 builds use `--typed`. From the example directory, run `blood run worker_build -- types` to regenerate the versioned `src/ext/bindings.blood`; append `--check` to detect drift. Keep aliases beside Wrangler config. Use the same `--config` and `--env` for generation and build.
- Missing accessors can prevent `blood run` from loading the workspace. Build a standalone `worker_build` from a working SDK copy first, then run `worker_build types` in the affected app. See [generated bindings](worker_build/README.md#generated-bindings) for bootstrap and migration.
