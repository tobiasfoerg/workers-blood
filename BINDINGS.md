# Binding inventory

Scope: Cloudflare's [runtime binding index](https://developers.cloudflare.com/workers/runtime-apis/bindings/),
plus email and Flagship from [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#bindings).
The Rust column records dedicated methods in
[`worker::Env` at 9ccf539](https://github.com/cloudflare/workers-rs/blob/9ccf53969bf3a1724705e8a6f0a879a18440f9a9/worker/src/env.rs).
`—` means no dedicated accessor found there. Generic access, feature gates,
other crates and operation-level parity are outside that comparison.

| Family | workers-rs Env | Blood |
|---|---|---|
| Workers AI | `ai` | Planned |
| AI Search (namespace, instance) | — | Planned |
| Analytics Engine | `analytics_engine` | Planned |
| Analytics SQL | — | Planned |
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
| [Workers KV](https://developers.cloudflare.com/kv/api/read-key-value-pairs/) | `kv` | Local text read only |
| Media Transformations | — | Planned |
| mTLS | — | Planned |
| OIDC tokens | — | Planned |
| Queues | `queue` | Planned |
| R2 | `bucket` | Planned |
| Rate Limiting | `rate_limiter` | Planned |
| Secrets | `secret` | Planned |
| Secrets Store | `secret_store` | Planned |
| Service bindings | `service` | Planned |
| Stream (video) | — | Planned |
| Vectorize | — | Planned |
| Version metadata | — | Planned |
| Workflows | — | Planned |

## Evidence

Planned means no Blood API. When adding an operation, link its declaration
and tests here and record each milestone separately. Recheck both indexes
and refresh the Rust revision when updating the comparison.

| Operation | Typed API | Native fixture | Compiled Workers host | Hosted |
|---|---|---|---|---|
| [Fetch handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/) (method/path → status/text) | [Values](workers/fetch.blood), [example handler](examples/catalog/handler.blood) | [Passed](examples/catalog/main_tests.blood) | No | No |
| KV single-key text read | [Service](workers/kv.blood) | [Passed](examples/catalog/main_tests.blood) | No | No |
