# Local Worker benchmarks

Run from the repository root on a quiet machine with stable power. Stop other builds, dev servers and benchmarks. These measurements include the loopback client, Wrangler and local KV emulation. They do not predict production edge latency.

## Setup

- Follow the [root setup](../README.md#run-locally), including `pnpm install --frozen-lockfile`. Use a Unix host with Bash, Git, tar, Node (tested with 26.15), Clang, `wasm-ld` and the workspace's Blood toolchain. The runner uses the KV example's pinned Wrangler and the root dev dependency [Strobe 0.44.1](https://github.com/anomalyco/strobe/blob/v0.44.1/SPEC.md). Keep optional platform packages enabled.
- For the three-way and check commands, install stable Rust with Cargo and `wasm32-unknown-unknown` (`rustup target add wasm32-unknown-unknown`). Provide `worker-build` **0.10.0** on PATH or set `WORKER_BUILD` to its absolute path. For example, `cargo install worker-build --version 0.10.0 --locked --root "$HOME/.local"` installs into `$HOME/.local/bin`. The [Rust build](rust/build.sh) checks the version and target, then uses the locked release build. Tested with Rust 1.100.1, wasm-bindgen CLI 0.2.131 and Binaryen 134.a. Set `WASM_BINDGEN_BIN` and `WASM_OPT_BIN` to those executables for repeatability. Without overrides, worker-build may download tools. Populate the Cargo cache before using `CARGO_NET_OFFLINE=true`. An absolute `CARGO_TARGET_DIR` enables reuse between runs.
- Allow six consecutive free loopback ports starting at `BENCH_PORT` (default 19700), disk for disposable builds, and `ps` and `lsof` for optional RSS. No Cloudflare account, deployment or remote namespace is used.

## Commands

```sh
pnpm bench:check
pnpm bench
BENCH_BASE=HEAD pnpm bench:pr

# Short wiring checks. Two pairs cannot establish a speedup.
BENCH_CASES=get-2097152-c8,stream-c8 BENCH_PAIRS=2 pnpm bench
BENCH_BASE=origin/main BENCH_CASES=http-c1,json-c8 BENCH_PAIRS=2 pnpm bench:pr
```

`bench:check` builds all three fixtures, checks responses across all workloads and runs Strobe `--check` on both comparisons (default `get-64-c8`). No speed thresholds. Missing tools, failed builds and mismatches fail the run.

Run `node pkg/web_sys/tests/kv-binary.mjs` for single-key KV boundary, cancellation, fallback and recovery checks with simulated reader faults and the generated Blood adapter. This test needs no Rust build.

`bench` compares each of [workers-rs](rust/src/lib.rs) and [plain TypeScript](typescript/worker.ts) as base against Blood as head. Their order reverses between cases. Each pairwise comparison has its own Blood samples. Strobe alternates sides and handles warmup and discarded blocks. The default is eight pairs per comparison and all 24 cases. `BENCH_CASES` selects comma-separated IDs; `BENCH_PAIRS` sets the pair count.

`bench:pr` compares a trusted local Git revision (default `origin/main`, no fetch) against the current SDK files, including uncommitted changes and non-ignored new sources. Both sides use **the current checkout's Blood compiler** and the same [Blood fixture](../pkg/web_sys/bench/main.blood). Each side builds its own SDK and builder and generates its STORE binding. The base must support that compiler, fixture and builder options. No Rust tools, Git checkout changes, PR or publication required.

Before binding generation, the runner aligns both `workspace.blood` and the builder's staged workspace pin in disposable copies. It prints any alignment and records `baseCommit`, `blood.pins` and `base.pins` in `versions.json`. `workspace` and `builder` are the original pins; `effective` is the compiler used. An `aligned` result measures the revision's sources with adjusted pins. It does not validate the revision's original toolchain. Missing or ambiguous pins and compiler version mismatches stop the run.

## Workloads

For native measurements of JSON validation and rendering in isolation, see
the [JSON response benchmarks](../pkg/web_sys/fixtures/response_render.md).

Append `-c1` or `-c8` for one or eight concurrent request lanes. For KV replace `N` with `64`, `131072` or `2097152` bytes.

| ID prefix | GET response |
|---|---|
| `http` | `hello` as plain text |
| `json` | Serialize `{"ok":true,"message":"hello","count":42}` in this order |
| `stream` | Eight 16 KiB chunks of `x`; verify all bytes independently of HTTP packet boundaries |
| `get-N` | Return the value unchanged |
| `use-N` | XOR the first byte with 255 |
| `chain-N` | Decode a UTF-8 link, then fetch its target |

The runner builds the checkout's actual typed Step adapter with tracing off and compiler defaults. It applies no experimental transport patches. TypeScript uses native `arrayBuffer` and can return the buffer directly or modify a view. Blood and Rust move bytes through Wasm. Wrangler seeds deterministic binary data once and clones private stores for separate local servers. Each lane uses distinct keys. Preflight checks include zero bytes, missing (404), invalid key and malformed UTF-8 (502), exactly 4 MiB and one byte over. Blood rejects oversized reads with 502; TS checks after allocation. Rust accepts the oversized body, which is checked in full.

## Reading results

The [client](client.mjs) warms the selected case with 16 requests (eight for check), then measures one [HTTP batch](workload.mjs) with persistent connections. The timer includes full status, Content-Type and byte checks. It excludes builds, server and client startup, payload generation, warmup and reporting. A failed request aborts the sample. `metric.rps` is correct responses per second (higher is better); `metric.p50_ms` and `metric.p95_ms` are nearest-rank latencies within a batch. `metric.correct` and `metric.errors` track validation. Ignore command CPU and launch time for Worker comparisons.

Each run prints its ignored `bench/out/` directory. Keep `versions.json` (commits, working status, tools, seed and build hashes), logs, per-comparison Strobe JSON, raw client JSONL (including warmups and retries) and `summary.jsonl` for timed runs. Use Strobe's kept pairs, interval and verdict before claiming a change. Save the working diff separately to reproduce uncommitted inputs.

After timing, `rss-kib.jsonl` records a separate 2 MiB c8 GET burst on each warmed server. The runner selects the workerd in the launch group holding that server's KV SQLite file, or records RSS as unavailable. Values are process RSS in KiB before the burst, sampled peak (~20 ms polling) and after two seconds. Prior workloads, garbage collection and the emulator affect these values. Short peaks may be missed.
