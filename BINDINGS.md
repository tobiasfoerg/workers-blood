# Binding inventory

Scope: Cloudflare's [runtime binding index](https://developers.cloudflare.com/workers/runtime-apis/bindings/),
plus [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#bindings)
and product-specific documentation. The roadmap includes restricted previews;
availability varies by account.
The Rust column records dedicated methods in
[`worker::Env` at 9ccf539](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/env.rs).
`—` means no dedicated accessor found there. Generic access, feature gates,
other crates and operation-level parity are outside that comparison.

| Family | workers-rs Env | Blood |
|---|---|---|
| Workers AI | `ai` | Planned |
| [Agent Memory](https://developers.cloudflare.com/agent-memory/api/workers-api/) (`agent_memory`, [private beta](https://developers.cloudflare.com/agent-memory/)) | — | Planned |
| AI Search (namespace, instance) | — | Planned |
| Analytics Engine | `analytics_engine` | Planned |
| Analytics SQL | — | Planned |
| [Artifacts](https://developers.cloudflare.com/artifacts/api/workers-binding/) (`artifacts`) | — | Planned |
| Static assets | `assets` | Planned |
| Browser Run | — | Planned |
| D1 | `d1` | Planned |
| Dispatcher | `dynamic_dispatcher` | Planned |
| Durable Objects | `durable_object` | Planned |
| Dynamic Worker Loaders | — | Planned |
| Email | `send_email` | Planned |
| Environment variables | `var`, `object_var` | Planned |
| Federated credentials | — | Planned |
| Flagship | — | Planned |
| Hyperdrive | `hyperdrive` | Planned |
| Images | — | Planned |
| [K2 producer](https://developers.cloudflare.com/k2/features/produce/) (`k2`, [public beta](https://developers.cloudflare.com/k2/)) | — | Planned |
| [Workers KV](https://developers.cloudflare.com/kv/api/read-key-value-pairs/) | `kv` | [Typed operations and native contract tests](tests/bindings/KV.md); runtime blocked |
| Media Transformations | — | Planned |
| mTLS | — | Planned |
| OIDC tokens | — | Planned |
| [Basin Pipelines](https://developers.cloudflare.com/basin-pipelines/streams/writing-to-streams/) (`pipelines`, schema-typed `stream.send(events)`) | — | Planned |
| Queues | `queue` | Planned |
| [R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) | `bucket` | [Typed operations and native contract tests](tests/bindings/R2.md); runtime blocked |
| Rate Limiting | `rate_limiter` | Planned |
| Secrets | `secret` | Planned |
| Secrets Store | `secret_store` | Planned |
| Service bindings | `service` | Planned |
| Stream (video) | — | Planned |
| Vectorize | — | Planned |
| Version metadata | — | Planned |
| [VPC Service](https://developers.cloudflare.com/workers-vpc/api/) (`vpc_services`, beta) | — | Planned |
| [VPC Network](https://developers.cloudflare.com/workers-vpc/api/) (`vpc_networks`, beta) | — | Planned |
| Workflows | — | Planned |

## Configuration candidates

Cross-check [workers-sdk environment.ts at caea5dc](https://github.com/cloudflare/workers-sdk/blob/caea5dc4a70d190546f15e0365df70dbe43340b2/packages/workers-utils/src/config/environment.ts)
when refreshing the index. The following entries have names in configuration.
Public runtime contracts remain unconfirmed in this inventory. None has a
dedicated `Env` accessor in the Rust snapshot or a Blood implementation.

| Configuration | Evidence and scope |
|---|---|
| `realtimekit` | App binding with `app_id`; confirm callable operations before adding types. |
| `otlp` | Trace export binding; confirm availability and payload contract. |
| `logfwdr.bindings` | Named log destinations; configuration only here. |

Excluded: `unsafe.bindings` passes arbitrary metadata through, `unsafe_hello_world`
is an explanatory example, and `first_party_worker` is internal. Queue consumers,
tail consumers and connection handlers describe event delivery. Only the queue
producer is counted as a named Queue binding.

## Evidence

Planned means no Blood API. When adding an operation, link its declaration
and tests here and record each milestone separately. Recheck the public sources
and refresh the Rust revision when updating the comparison.

| Operation | Typed API | Native evidence | Local workerd | Hosted |
|---|---|---|---|---|
| [Fetch handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/) (method/path → status/text) | [Values](workers/src/fetch.blood), [handler](examples/catalog/src/handler.blood) | [Routing and fixture](examples/catalog/src/main_tests.blood) | Blocked | No |
| KV single-key text read | [KvNamespace.get_text](workers/src/kv/read.blood) via [private dispatch](workers/src/kv/dispatch.blood) | [Synthetic inventory](examples/catalog/src/main_tests.blood) | Blocked | No |
| KV get / getWithMetadata (single and multi), put, delete, list | [Public SDK](workers/README.md) | [Validation and dispatch](tests/bindings/KV.md) | Blocked | No |
| R2 head, get, put, delete, list and multipart uploads | [Bucket and upload handles](workers/README.md#r2-buckets) | [Native contracts](tests/bindings/R2.md) | Blocked | No |

Both freestanding Wasm modules compile. Neither has a direct Workers host.
The [historical JavaScript-assisted checks](tests/bindings/KV.md#historical-results)
do not apply to the current Blood-only implementation.
