# Local Worker benchmarks

Run from the repository root on a quiet machine with stable power. Stop other builds, dev servers and benchmarks. These measurements include the loopback client, Wrangler and local KV emulation. They do not predict production edge latency.

## Setup

- Follow the [root setup](../README.md#run-locally), including `pnpm install --frozen-lockfile`. Use a Unix host with Bash, Git, curl, tar, Node 24, Clang, `wasm-ld` and the workspace's Blood toolchain. Node builds the fixtures and starts the KV example's pinned Wrangler. Keep optional platform packages enabled.
- For the three-way and check commands, install stable Rust with Cargo and `wasm32-unknown-unknown` (`rustup target add wasm32-unknown-unknown`). Provide `worker-build` **0.10.0** on PATH or set `WORKER_BUILD` to its absolute path. For example, `cargo install worker-build --version 0.10.0 --locked --root "$HOME/.local"` installs into `$HOME/.local/bin`. The [Rust build](rust/build.sh) checks the version and target, then uses the locked release build. Tested with Rust 1.100.1, wasm-bindgen CLI 0.2.131 and Binaryen 134.a. Set `WASM_BINDGEN_BIN` and `WASM_OPT_BIN` to those executables for repeatability. Without overrides, worker-build may download tools. Populate the Cargo cache before using `CARGO_NET_OFFLINE=true`. An absolute `CARGO_TARGET_DIR` enables reuse between runs.
- Allow six consecutive free loopback ports starting at `BENCH_PORT` (default 19700), disk for disposable builds, and `ps` and `lsof` for optional RSS. No Cloudflare account, deployment or remote namespace is used.

## Commands

All measurements use the [typed Deltick suite](pilot/README.md). Each run downloads the public [Deltick](https://github.com/tobiasfoerg/deltick) source by commit and checks its SHA-256 before extraction. No separate checkout or GitHub credentials are required. For local offline use, set `DELTICK_DIR` to a trusted Git checkout containing the [pinned commit](deltick-pin.mjs). GitHub Actions ignores that override and requires the verified Deltick archive. If Deltick is missing or invalid the run fails.

```sh
pnpm exec vp run bench:check
pnpm exec vp run bench
BENCH_BASE=HEAD pnpm exec vp run bench:pr
BENCH_CASES=json-c8 pnpm exec vp run bench:deltick:report -- --markdown --junit

# Short wiring checks. Two pairs cannot establish a speedup.
BENCH_CASES=get-2097152-c8,stream-c8 BENCH_PAIRS=2 pnpm exec vp run bench
BENCH_BASE=origin/main BENCH_CASES=http-c1,json-c8 BENCH_PAIRS=2 pnpm exec vp run bench:pr
```

`bench:check` builds all three fixtures, checks responses across all workloads and exercises both comparisons (default `get-64-c8`). Missing tools, failed builds and response mismatches fail the run. There is no speed threshold.

Run `node pkg/web_sys/tests/kv-binary.mjs` for single-key KV boundary, cancellation, fallback and recovery checks with simulated reader faults and the generated Blood adapter. This test needs no Rust build.

`bench` compares each of [workers-rs](rust/src/lib.rs) and [plain TypeScript](typescript/worker.ts) as base against Blood as head. Their order reverses between cases. Each comparison has its own Blood samples. The runner alternates which side goes first in each pair. The default is eight pairs per comparison and all 24 cases. `BENCH_CASES` selects comma-separated IDs; `BENCH_PAIRS` sets the pair count.

`bench:pr` compares a trusted local Git revision (default `origin/main`, no fetch) against the current SDK files, including uncommitted changes and non-ignored new sources. Both sides use **the current checkout's Blood compiler** and the same [Blood fixture](../pkg/web_sys/bench/main.blood). Each side builds its own SDK and builder and generates its STORE binding. The base must support that compiler, fixture and builder options. No Rust tools, Git checkout changes, PR or publication required.

Before binding generation, the runner aligns both `workspace.blood` and the builder's staged workspace pin in disposable copies. It prints any alignment and records `baseCommit`, `blood.pins` and `base.pins` in `versions.json`. `workspace` and `builder` are the original pins; `effective` is the compiler used. An `aligned` result measures the revision's sources with adjusted pins. It does not validate the revision's original toolchain. Missing or ambiguous pins and compiler version mismatches stop the run.

Each archive includes its own `pkg/` tree and, when present, `package.lock`.
The driver verifies each side's lock against the public Bloods Git packages in
a fresh cache before building offline. The pilot uses the driver's own lock.
For offline runs, prefetch both revisions with `blood pkg fetch` and set
`BLOOD_OFFLINE=1`. The runner adapts the shared fixture's
`ResponseInit` namespace to the staged SDK, keeping the response inputs identical.
When updating from an older driver with a fixed package list, land the driver
change first: PR automation always runs the driver on the base branch.

## PR comments

The [PR benchmarks workflow](../.github/workflows/benchmark.yml) runs on open,
reopen, synchronize and ready for review for PRs targeting `main`. Changing the
base alone does not trigger it. The default branch requires the GitHub Actions
`measure` check on an up-to-date branch. GitHub skips the job for forks.
Runs without a single verified PR association get no report. A push to `main`
alone does not refresh comments. Each comment identifies the revisions it covers.

The read-only job checks out the event's base and sets `BENCH_HEAD` so `vp run bench:pr`
archives both exact SDK commits. The driver, fixture and dependencies come
from the base. The workflow pins the compiler to Blood 0.0.30. The trusted
driver selects the Deltick commit and checksum. Download, integrity or build
failures stop the comparison. The collector and reporter require the expected
engine and revision; neither accepts an older Node measurement.
During a compiler upgrade the workflow aligns both pins in the runner's
disposable base checkout before invoking the trusted driver. The driver
still archives the original Git commits and records each revision's original
and effective pins. If either SDK cannot build with the selected compiler,
the comparison fails. The full merge-base diff counts both
sides of renames and deleted paths. A later docs commit keeps earlier SDK edits in scope.
[Selection](ci/scope.mjs) times a representative subset after checking all routes
and limits on both revisions. JSON-only changes exercise `json-c1` and `json-c8`.
KV changes exercise `get-64-c1`, `use-131072-c8` and `chain-2097152-c8`.
Changes to both groups run all five cases. Shared SDK changes run those
five plus `http-c1` and `stream-c8`.
Run `pnpm exec vp run bench:pr` locally for all 24 cases.
Only `workspace.blood`, `package.lock`, `worker/`,
`worker_build/` and `pkg/{router,web_sys}/` can trigger timing. Markdown, portable
tests/fixtures and the base-only `pkg/web_sys/bench/` fixture are excluded. Example,
workflow, JS dependency and driver edits alone skip installation and timing because
both builds would use identical SDK inputs. Symlinks and submodules are unsupported.

Enable GitHub Actions with GitHub-hosted Ubuntu runners and allow the pinned checkout,
setup-node and upload-artifact actions. The job downloads checksum-verified Linux x86-64
Blood 0.0.30, installs Clang/LLD and uses Node 24, pnpm 10.34.7 and the frozen lockfile.
Update the archive and checksum with the workspace pin. No Cloudflare credentials,
repository secrets, shared caches or self-hosted runners are needed.

CI alternates the order of the two revisions over eight pairs per case. It
logs progress and fails on a bad response or timeout. Preflight requests have a
15-second inactivity limit, each Deltick sample has a 30-second limit and each
hosted case has a 90-second limit.
Set `BENCH_CASE_TIMEOUT_MS=90000` to apply the same case limit locally.
The comparison has 10 minutes plus 15 seconds for forced termination.
The job limit is 15 minutes.

The [reporter](../.github/workflows/benchmark-report.yml) runs from the default branch
on `workflow_run` completion. It requires `actions: read`, `contents: read` and
`pull-requests: write` for `GITHUB_TOKEN`. It checks the run and live PR, recomputes
scope from paginated PR files and reads only bounded JSON from the run's artifact.
It updates one marked GitHub Actions bot comment, including failures, unsupported
results, a changed base or removal of previously affected paths. New unrelated PRs
stay silent. GitHub's 3,000-file API limit can prevent scope verification.
Results are untrusted and hosted timing is noisy. Reproduce locally before drawing
conclusions. The check requires a successful run or an explicit skip. There is
no throughput threshold.

### Verify a report before merging

1. Open `PR benchmarks` for the current PR head. Check the `measure` job and
   the artifact for that run attempt. For a docs-only change, the comparison
   step should be skipped and `benchmark.json` should say `status: "skipped"`.
2. Keep the PR open until the separate `Report PR benchmarks` workflow finishes.
   Find it in Actions on the default branch. It runs after `measure` and does
   not appear as a required check on the PR head. A missing run is distinct
   from a job GitHub explicitly skipped.
3. For an eligible SDK change, check the bot comment against the base and head
   SHAs and selected cases. A later run should update the same comment. A new
   docs-only PR should have no benchmark comment. A closed PR or superseded
   head cannot receive a fresh report.

Run `node --test pkg/web_sys/tests/benchmark-{report,deltick}.mjs` with Git, zip and unzip.
The separate [correctness smoke](../.github/CORRECTNESS.md) exercises changes
to the benchmark harness before they become the trusted base.
The writer uses [GitHub's `queue: max`](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
so a stale completion cannot displace a pending report. actionlint 1.7.12 doesn't
recognize this key yet; check the rest with
`actionlint -ignore 'unexpected key "queue" for "concurrency" section' .github/workflows/benchmark*.yml`.

## Workloads

For native measurements of JSON validation and rendering in isolation, see
the [JSON response benchmarks](../pkg/web_sys/fixtures/response_render.md).

Append `-c1` or `-c8` for one or eight concurrent request lanes. For KV replace `N` with `64`, `131072` or `2097152` bytes.

| ID prefix | GET response                                                                         |
| --------- | ------------------------------------------------------------------------------------ |
| `http`    | `hello` as plain text                                                                |
| `json`    | Serialize `{"ok":true,"message":"hello","count":42}` in this order                   |
| `stream`  | Eight 16 KiB chunks of `x`; verify all bytes independently of HTTP packet boundaries |
| `get-N`   | Return the value unchanged                                                           |
| `use-N`   | XOR the first byte with 255                                                          |
| `chain-N` | Decode a UTF-8 link, then fetch its target                                           |

The runner builds the checkout's actual typed Step adapter with tracing off and compiler defaults. It applies no experimental transport patches. TypeScript uses native `arrayBuffer` and can return the buffer directly or modify a view. Blood and Rust move bytes through Wasm. Wrangler seeds deterministic binary data once and clones private stores for separate local servers. Each lane uses distinct keys. Preflight checks include zero bytes, missing (404), invalid key and malformed UTF-8 (502), exactly 4 MiB and one byte over. Blood rejects oversized reads with 502; TS checks after allocation. Rust accepts the oversized body, which is checked in full.

## Reading results

Deltick warms the selected case with 16 requests, then measures one HTTP batch with persistent connections. `bench:check` runs one batch per side. The timer includes full status, Content-Type and byte checks. It excludes builds, server startup, payload generation, warmup and reporting. A failed request invalidates the run. `rps` is correct responses per second; `p50_ms` and `p95_ms` are nearest-rank latencies within a batch. `correct` and `errors` track validation. See [transport and resource limits](pilot/README.md#reading-results).

For each pair the relative change is `head.rps / base.rps - 1`. The median summarizes those changes. The observed range spans the smallest and largest paired changes. It gives no confidence level or statistical verdict. Repeat measurements on a quiet machine before drawing conclusions.

Each run prints its ignored `bench/out/` directory. Keep `versions.json` (commits, working status, tools, seed and build hashes) and server logs. Timed runs write each comparison to `summary.jsonl` with all sample pairs and the summary. Each side's rate is its own median; the ratio of those medians can differ from the median paired change. No pairs are discarded or retried. Save the working diff separately to reproduce uncommitted inputs.

After timing, `rss-kib.jsonl` records a separate 2 MiB c8 GET burst on each warmed server. The runner selects the workerd in the launch group holding that server's KV SQLite file, or records RSS as unavailable. Values are process RSS in KiB before the burst, sampled peak (~20 ms polling) and after two seconds. Prior workloads, garbage collection and the emulator affect these values. Short peaks may be missed.
