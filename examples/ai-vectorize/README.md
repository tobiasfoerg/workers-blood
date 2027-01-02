# Workers AI and Vectorize

The opt-in [example](src/main.blood) uses typed accessors for two independent
bindings: `worker.Ai` from `env.AI()` and `worker.Vectorize` from
`env.VECTORS()`. Both share the closed step family and resume through
`worker.AiEvent`. No Cloudflare account, inference, billable call, vector query
or deployment is used by the build or offline suite.

## Run offline

From the repository root with the pinned tools and dependencies installed:

```sh
pnpm exec vp run ai-vectorize#build
node --unhandled-rejections=strict pkg/web_sys/tests/ai-vectorize.mjs
```

The test loads the compiled example and a disposable Worker in Node. Every AI
and Vectorize call is an in-memory test double. The example uses fixed
synthetic prompts, vectors and metadata and has no `dev` script. The repository
does not run live AI or Vectorize, and no hosted behavior is verified here.

## Configure declarations

See [wrangler.jsonc](wrangler.jsonc). Each `ai` declaration is one object with
a required `binding` name and optional boolean `staging` and `remote` fields.
Each `vectorize` entry has a required `binding`, an `index_name` of 1–64 bytes,
and optional boolean `remote`. Bindings are unique across all families and are
not inherited by named environments. Pass the same `--config` and `--env` to
`blood run worker_build -- types` and the build. Index names, remote flags and
other configuration values stay out of generated source.

Binding names that equal an `Env` method (`ai` or `vectorize`) need a stable
alias in `bindings.aliases.jsonc`. The generated accessor uses the binding name
at runtime; use `--typed --strict` to check drift. Dynamic handles such as
`worker.Env.ai(env, "AI")` and `worker.Env.vectorize(env, "VECTORS")` remain
available and reject absent or wrong-family bindings.

## Hosted requirements (opt-in)

A hosted Worker needs Cloudflare account configuration, a Workers AI binding,
and a Vectorize index created with the same dimensions and distance metric
that the application uses. The example writes a 768-dimension vector to match
`@cf/baai/bge-base-en-v1.5`; create the index with 768 dimensions (for example
cosine distance) before selecting remote inference or querying it. Local
Wrangler remote mode (`remote: true`/`wrangler dev --remote`) and hosted
deployments require account authentication and may incur charges or quota use.
Those paths are deliberately not part of tests or default scripts.

The SDK does not log prompts, messages, texts, embeddings, vectors, metadata,
bindings or native exception text. Cloudflare platform logging, traces and
analytics may still capture request context or binding metadata; keep private
inputs, credentials and personal data out of prompts, vectors and metadata.

## Supported models and limits

AI inference accepts only two bounded tasks. Streaming, raw `Response` mode,
WebSockets, batch queue requests, tools/functions, custom JSON schemas and
arbitrary model IDs are rejected before the host call.

| Operation                      | Supported model / input                                                                                                                                 | Output and limits                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ai.chat(messages, options)`   | `@cf/meta/llama-3.1-8b-instruct`; 1–16 messages with role `system`, `user` or `assistant`; content 1–4096 bytes; 8,192 total                            | `{.Text(text)}` from `{ response }`; at most 32,768 UTF-8 bytes.                                                                                                                                   |
| `Ai.embed(texts, options)`     | `@cf/baai/bge-base-en-v1.5`; 1–8 nonempty texts; each up to 2,048 bytes; 4,096 total                                                                    | `{.Embeddings(vectors)}`: one 768-dimensional finite `f64` vector per text; dimension mismatches are `Invalid`.                                                                                    |
| `Vectorize.upsert(vectors, o)` | 1–100 unique ids; 1–1,536 finite dimensions shared by the batch; namespace up to 64 bytes; flat metadata JSON up to 10,240 bytes                        | `{.Mutation({ mutation_id })}` from a nonempty `mutationId` up to 256 bytes.                                                                                                                       |
| `Vectorize.query(vector, o)`   | 1–1,536 finite dimensions; `top_k` 1–100, or 1–50 with `return_values` or `.All` metadata; namespace up to 64 bytes; flat filter JSON up to 4,096 bytes | `{.Query({ matches, count })}` with `count == matches.len()`, at most `top_k`; matches carry id, finite score, optional namespace, metadata JSON and optional values matching the query dimension. |
| `Vectorize.delete_by_ids(ids)` | 1–100 unique ids up to 64 bytes                                                                                                                         | `{.Mutation({ mutation_id })}`.                                                                                                                                                                    |

Every operation accepts `timeout_ms` from 1 to 30,000, defaulting to 10,000.
Timers are cleared on success, error and timeout; AI aborts its host signal on
timeout and Vectorize ignores a late settlement. A timeout resumes as
`.Error(.Timeout)`. Owners JSON state stays within 64 KiB and each invocation
retains the shared 16-operation budget.

Metadata input is a JSON object of at most 32 fields; values are strings up to
1,024 bytes, finite numbers, booleans, or arrays of up to 16 such strings.
Filters are JSON objects of at most 16 fields with scalar/null values or the
`$eq`, `$ne`, `$lt`, `$lte`, `$gt`, `$gte`, `$in` and `$nin` operators.
Query output metadata is returned as JSON text bounded to 10,240 bytes.

## Results and errors

Both services return `worker.AiResult` through `worker.AiEvent`:

- `.Text(text)`, `.Embeddings(vectors)`, `.Mutation(mutation)`, `.Query(result)`
- `.Error(worker.AiError)` with `MissingBinding`, `WrongBinding`, `Invalid`,
  `LimitExceeded`, `Scope`, `Timeout` or `Unavailable`.

Malformed host results and malformed local inputs are `Invalid`; unrepresentable
or oversized values are `LimitExceeded`; rejected host calls are `Unavailable`
and timeouts are `Timeout`. Native error text is never copied into a result or
log. `worker.AiEvent` includes every `worker.QueueMetricsEvent` case; exhaustive
matches on `worker.Operation` must add `.Ai`. Regenerate typed accessors and
rebuild after adding the bindings.

## Tests

- `node pkg/web_sys/tests/ai-vectorize.mjs` builds a disposable fixture and
  drives generated Wasm with controlled in-memory bindings. It covers both
  models, embeddings and vector bounds, upsert/query/delete normalization,
  deferred promises, short timeouts, late settlements, malformed outputs,
  service errors, missing/wrong bindings, timer and invocation cleanup, example
  routes and silent operation logs. It never starts Wrangler or contacts
  Cloudflare.
- `pkg/web_sys/fixtures/ai_vectorize_tests.blood.in` exercises packet
  validation, result decoding and error categories through the native worker
  tests in `node pkg/web_sys/tests/events.mjs`.
- `pkg/web_sys/fixtures/bindings_ai_vectorize_tests.blood.in` covers
  configuration validation, aliases, collisions, named environments and
  generated accessors/selectors through the same native builder suite.
