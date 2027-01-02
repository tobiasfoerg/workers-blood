# Pull request correctness

Select **Workers Blood correctness** as the required GitHub Actions check
for `main`. [PR correctness](workflows/correctness.yml) creates the check.
Enforcement is a separate repository ruleset setting.

The workflow tests the pull request merge ref on Ubuntu 24.04. It runs for
forks, drafts and documentation changes, including edits that retarget a PR
to `main`. A new run cancels older work for that PR. GitHub may require
approval for a fork or block a run on merge conflicts. A missing result
doesn't establish that the PR passed.

**Build and test SDK**, **Check Deltick integration** and **Check PR title and commits**
run in parallel on separate read-only runners without persisted checkout
credentials. The final job has no token permissions and checks out no code.
It runs even after a failed or skipped dependency and requires all three
jobs to succeed. Benchmark reporting is independent.

The Deltick job compares the merge ref with its first parent before installing
tools. An empty diff for the listed inputs requires an explicit no-smoke decision.
Diff errors fail the job. Changes to the driver, fixture, binding seed, tests,
workflows, shared setup or workspace dependencies (including any lockfile change)
require the [pinned setup](setup-sdk/action.yml), Deltick integration tests and a
Wrangler self-comparison on the merge ref. It requires seven cases, eight
pairs per case, 10,368 correct measured responses, matching raw reports,
a validated artifact and a mock comment. The smoke never uploads results
or posts comments. The separate `measure` job uses the trusted base and
can legitimately skip timing on a driver-only PR.

## Reproduce the checks

Use the checkout's single Blood pin, Clang and `wasm-ld`, curl, tar, Node 24.24.0,
pnpm 10.34.7, Git, `zip` and `unzip`. The frozen lockfile selects Vite+ and the local Workers runtime.
Run from the root in Bash:

```bash
set -eo pipefail
pnpm install --frozen-lockfile
blood pkg fetch
git diff --exit-code -- package.lock
blood check --frozen
blood lint
node --test pkg/web_sys/tests/compiler.mjs
# For benchmark changes, in a fresh checkout without prior bench/out/pr-*:
node --test pkg/web_sys/tests/benchmark-deltick.mjs
node pkg/web_sys/tests/deltick-smoke.mjs
export BLOOD_OFFLINE=1
node tools/bloods.mjs test
for app in ai-vectorize d1 dispatch environment events fetchers hyperdrive kv objects r2 rpc rpc-server send-email sockets telemetry workflows; do
  (cd "examples/$app" && blood run worker_build -- types --check --strict)
done
pnpm exec vp run build
for suite in benchmark-report adapter-retirement web-host event-target-wrangler environment background-cache dispatch fetchers outbound rpc rpc-contract objects sockets socket-wake events email send-email queues queues-local ai-vectorize tail events-workerd telemetry telemetry-wrangler hyperdrive hyperdrive-local workflows; do
  node --unhandled-rejections=strict "pkg/web_sys/tests/$suite.mjs"
done
```

CI checks for a nonempty Wasm module and adapter in all fifteen examples.
`hyperdrive-local` uses `POSTGRES_BIN` or PostgreSQL `initdb`, `pg_ctl` and
`postgres` on `PATH` for a disposable trust-authenticated loopback cluster.
The native suites run on unmodified copies from Blood's verified cache.
`web-host` checks routing, actual Web API calls, denied grants and a corrupt
URL result in Wrangler. `event-target-wrangler` compares two Wasm requests
against Node's ordered listener trace and checks bounded pipes and live
streaming on POST. `outbound` runs local Wrangler Service, Assets and global
Fetch against loopback origins on ports 26340–26345. `fetchers` checks
constructor inputs and controlled disconnects for all three targets.
`rpc` runs a client and server in local Wrangler. `rpc-contract` injects
malformed replies and checks disposal on the generated client adapter.
`sockets` exercises ordinary and Durable Object WebSockets in local Wrangler.
`telemetry` drives version metadata, rate-limit decisions and Analytics Engine
bounds with synthetic bindings; `telemetry-wrangler` checks the real local
Wrangler bindings. Hosted analytics ingestion and cross-location rate limits
remain hosted-only.
`hyperdrive` checks generated accessors, redaction, validation, blocked plain
Env reads, single-read getters, resume-state isolation, errors and
configuration isolation with synthetic bindings; `hyperdrive-local` runs a
disposable local PostgreSQL cluster for real database access and failure
cleanup, then starts the built example in local Wrangler behind a test-only
wrapper that runs a fixed SELECT through the real local Hyperdrive socket and
checks socket cleanup after success and failure as well as the environment
connection-string override. Hosted Hyperdrive pooling, caching, TLS and remote
mode remain hosted-only.
`send-email` exercises the generated example and a fixture with in-memory
bindings. It checks outbound policy, redaction and single-attempt delivery
across resumes without starting Wrangler or sending mail.
`queues` exercises the generated binary/metrics fixture and example with
controlled bindings and mocked metrics without starting Wrangler.
`queues-local` runs the built events example in local Wrangler on ports
20170–20179 for real binary round trips, mixed retry/ack decisions, bounded
validation and local metrics units/freshness. Hosted sharded metrics remain
unverified.
`ai-vectorize` exercises the generated example and a fixture with in-memory AI
and Vectorize bindings. It checks bounded inference, vector upsert/query/delete,
timeouts, malformed outputs, errors, timer cleanup and silent logs without
starting Wrangler or making live or billable calls.
`dispatch` builds the typed example and a disposable fixture with synthetic
dispatch namespaces. It checks successful dispatch, props and limits, invalid
targets/options, missing targets, remote exceptions, the operation budget,
stream cancellation, concurrent invocation isolation and that failures never
fall back to global Fetch or another namespace. Pinned Wrangler 4.177.0 does
not support local `dispatch_namespaces` development; hosted Workers for
Platforms dispatch remains unverified.
`workflows` starts the built example in local Wrangler on ports 20210–20211 with
disposable persistence. It checks typed create/get/status/cancel/restart,
durable `step.do`/`step.sleep`, platform retries and exhaustion, fatal failure,
cancellation during sleep, KV side effects and restart-from-step replay after a
Wrangler process restart without repeating completed effects. Local Wrangler is
a simulation; hosted Workflows behavior, quotas, retention and automatic
resumption of a killed sleeping process remain unverified. Native fixtures
`workflows_tests` and `bindings_workflows_tests` cover packet/action/result
validation and Workflow manifest/generator negative cases.
`socket-wake` recreates the generated class and Wasm between callbacks using
a simulated socket. It does not force platform eviction.
`objects` starts the built counter in local Wrangler, checks namespace identity
and isolation, exercises SQLite rollback and real alarm delivery, then restarts
the runtime to verify that storage survives while the in-memory state resets.
Update the example lists in the workflow when adding a package or typed
bindings. The event fixtures also test the worker and builder in disposable
workspaces. `events-workerd` drives a local producer and Tail consumer
without opening sockets. The benchmark tests cover case selection, paired
measurements, artifact handling, comment updates and compiler alignment without posting
to GitHub. The other suites exercise generated adapters with
controlled inputs. Run the [Wrangler examples](../README.md) separately
for binding delivery, as well as network diagnostics and the
[IDNA supplement](../pkg/web_sys/README.md) when relevant.

## Maintaining the workflow

Run `actionlint .github/workflows/correctness.yml` with ShellCheck installed.
Keep the final job name stable and require explicit success from every
prerequisite if the workflow is split. On a Blood upgrade, update both
workspace pins and the Linux version and SHA-256 in the correctness and
benchmark workflows together. Confirm the archive layout before changing
the extraction step.
