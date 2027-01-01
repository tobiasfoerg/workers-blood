# Web API coverage and package boundaries

`pkg/web_sys` builds the `web_api` package. It owns portable values and algorithms.
`worker` carries the invocation, binding and server policy. `worker_build` adds
transport code to the disposable build and connects it to native host objects.
`router` depends on `web_api`; neither package requires a Workers runtime.

The evidence below covers selected algorithms, with native tests in both build
profiles. It does not establish full Web Platform Tests (WPT) conformance.

| Standard and surface | Implementation and evidence | Limits and host boundary |
|---|---|---|
| [Fetch: Request](https://fetch.spec.whatwg.org/#dom-request), [methods](https://fetch.spec.whatwg.org/#concept-method-normalize) | `web_api.blood`, `request*_tests.blood`: method validation and normalization, URL credentials, modes, duplex, referrer, cloning and transfer. A new portable request always selects a Fetch guard; only nonempty init refills the list. | No document base URL, origin environment, navigation or browser CORS enforcement. Server construction allows credential edits. Outbound credential omission and redirect policy belong to the adapter. |
| [Headers](https://fetch.spec.whatwg.org/#headers-class) | `headers.blood`, header tests: ByteString checks, immutable and no-CORS guards, sorted combined entries, separate Set-Cookie lines. | `get_set_cookie()` is portable. `worker` supplies the [Workers-only getAll extension](https://developers.cloudflare.com/workers/runtime-apis/headers/). Guards, credential replacement markers and raw header lines support the server adapter. |
| [Response](https://fetch.spec.whatwg.org/#response-class), [Body](https://fetch.spec.whatwg.org/#body-mixin) | `response`, `body`, `json_response` tests: null versus empty bytes, consumption on errors, status, reason phrase, immutable redirects, typed JSON, numbers and key order. `is_ok()` covers 200–299. | Constructor validation can be bypassed by direct field assignment. `try_clone()` reports body errors; structural `.clone()` cannot. `read_json()` avoids the static `Response.json` name. Workers preserve validated `std.Json` bytes, including large integers; portable JSON follows JS number formatting within Blood's parser and depth limits. |
| [Service Workers: Cache](https://w3c.github.io/ServiceWorker/#cache-interface) | `cache.blood` checks HTTP(S), GET, status 206 and Vary wildcard restrictions for put. `background-cache.mjs` verifies the generated adapter with a controlled cache, including a disturbed request key and `ignoreMethod`. Basic + proxy exercise local Wrangler storage and a real hit. | `worker` selects a [Cloudflare cache](https://developers.cloudflare.com/workers/runtime-apis/cache/). The host matches keys, enforces freshness and supports range/conditional hits. No browser CacheStorage enumeration, addAll, matchAll, ignoreSearch or ignoreVary. A hit is not guaranteed after put. |
| [URL and URLSearchParams](https://url.spec.whatwg.org/#api) | `url*.blood` builds on `std.url`, adding IDNA checks, setters and ordered query pairs. URL and query tests cover escapes, duplicate keys and UTF-16 sorting. Examples use `URL.pathname()` and `params.get()`; malformed escapes follow form decoding rather than a separate error path. | Absolute inputs need no base. No document base, object URL registry or JS object identity. The [IDNA supplement](README.md#standards-and-verification) is separate from the native suite. |
| [Streams](https://streams.spec.whatwg.org/#rs-class), [File API](https://w3c.github.io/FileAPI/) | `byte_reader`, `stream`, `blob` tests cover local locks, disturbance, tee, BYOB, UTF-8 boundaries, blob slicing, file timestamps and endings. `upload-reservation.mjs` exercises interrupted reads in local workerd. | Borrowed readers, owned stream transfers and byte vectors replace JS promises and transferable buffers. Live streams are scoped to one invocation. `BodyPlan`, `StreamOperation`, branch IDs, byte limits and `stream_response` are host flow control. No general WritableStream/TransformStream implementation. |
| [FormData](https://xhr.spec.whatwg.org/#interface-formdata), [MIME](https://mimesniff.spec.whatwg.org/#parsing-a-mime-type) | `form_data` and `body` tests cover repeated fields, filenames, MIME parameters, CRLF framing and form decoding. File timestamps use `FileClock`. | No HTML form or submitter constructor. The encoder chooses a deterministic boundary checked against parts. |
| [Encoding](https://encoding.spec.whatwg.org/#api), [Infra Base64](https://infra.spec.whatwg.org/#forgiving-base64) | Decoder, encoder and Base64 tests cover labels, streaming, BOM, fatal errors, padding and Latin-1. | Blood strings contain Unicode scalars; arbitrary JS strings containing lone surrogates cannot be represented directly. No browser encoding stream constructors. |
| [DOM abort](https://dom.spec.whatwg.org/#aborting-ongoing-activities) | Abort, listener and timer tests cover dependent signals, reasons, deadlines and settlement. `fetchers.mjs` checks generated cancellation and timeout handling. | Invocation clocks and native disconnect propagation require the host. A local signal is snapshotted for dispatch. No general DOM tree or EventTarget implementation. |

## Consumers and host extensions

- `RequestInit.integrity` is metadata on portable requests and their clones.
  The Workers adapter rejects nonempty integrity before global Fetch, Service
  or Assets dispatch. It does not implement Subresource Integrity verification.
- The router's patterns, captures, middleware, `ANY`, HEAD fallback and 405
  responses are application routing choices. Method registration uses Fetch
  normalization; dispatch preserves extension method case. Query constraints
  use URLSearchParams, including literal `?` after the delimiter. See
  `pkg/router/src/router_tests.blood`. Route syntax does not implement URLPattern.
- `worker.Request` and `worker.Response` wrap portable `.inner` values for
  Cloudflare metadata, manual encoding and invocation-scoped streams. The
  shared `Body` trait handles reads. Effectful form parsing and typed request
  JSON are available directly on `.inner`. Use `web_api.RequestInit` and
  `web_api.ResponseInit`. Set `stream_response` on the outbound Worker request
  and `manual_encoding` or `cf` on the returned Worker response. The old text
  factory becomes `worker.Response.new(.Text("hello"))?`. Fetch's boolean
  `Response.ok` is `is_ok()` on both response types.
- Use `cache.r#match(input)` because `match` is a Blood keyword. Strings,
  URLs and requests work directly. A private conversion reads only key
  metadata, so even a disturbed request works without transferring its body.
  Return `worker.Step.Cache` and handle `.Cache(result)` in `fetch_resume`.
  The generated adapter tests also exercise response initialization, including
  invalid status, invalid reason phrase and a forbidden body on a 204.
- `worker_build/transport.blood.in` is staged into `web_api` to access private
  header and body state. `entrypoint.mjs` constructs host Request/Response
  objects, calls native APIs, transfers streams and resumes typed steps.
  `Step`, invocation budgets, service/assets selection, scheduling and
  `wait_until` are execution mechanisms. KV, D1, R2, Secrets Store, environment
  data and `cf` metadata are Cloudflare bindings. Their formats and limits
  belong in the SDK. No portable network engine is bundled.

Run `blood test pkg/web_sys --engine native` and `blood test pkg/router --engine native`,
then repeat with `--release`. Run `vp run build` before the Node adapter tests
under `pkg/web_sys/tests`. Local Wrangler checks use the
[proxy instructions](../../examples/proxy/README.md). Browser interop across
engines, production cache behavior and the full upstream WPT corpus remain unverified.
