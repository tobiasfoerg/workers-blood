# Web API convergence checklist

Each row pairs an observed behavior with its acceptance check. The
[Worker ledger](../../worker/CONFORMANCE.md) records separate loopback checks
under pinned workerd. For current host budgets and cancellation behavior
see [Worker streaming](../../worker/STREAMING.md).

| Area | Reference and acceptance check | Status |
|---|---|---|
| 1. MIME | [Fetch blob](https://fetch.spec.whatwg.org/#dom-body-blob), [WPT](https://github.com/web-platform-tests/wpt/blob/master/fetch/api/response/response-consume.html#L224): preserve parameter case on extraction and reuse. | FormData replay, `charset=UTF-8` and binary File reuse pass. Public constructors still lowercase; inferred Response type keeps whitespace. |
| 2. Forms | [HTML](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart/form-data-encoding-algorithm), [XHR](https://xhr.spec.whatwg.org/#interface-formdata), [RFC 2046](https://www.rfc-editor.org/rfc/rfc2046#section-5.1.1). | Literal and trailing backslashes survive. `--b --` stays payload; absent real close fails. Typed filename methods exclude text. Native and Worker replay preserve binary bytes. |
| 3. Guards | [Fetch](https://fetch.spec.whatwg.org/#headers-class), [workerd mode](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/http.h#L567-L599), [mutable copy](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/headers.c%2B%2B#L355-L395). | Worker Cookie survives redirect overrides and supports set/delete. Browser no-CORS and immutable guards remain. Local origin saw only explicitly replaced credentials; appending did not authorize inherited values. |
| 4. URL | [IDNA](https://url.spec.whatwg.org/#idna), [redirect](https://fetch.spec.whatwg.org/#dom-response-redirect), [records](https://webidl.spec.whatwg.org/#es-record). | The 197 joiner accepts are resolved. WPT data: 2,675 nonempty IDNA, 87 ToASCII, 990 parser and 284 setter inputs passed. Redirect accepts trailing LF before status validation. Numeric record keys follow object ordering. |
| 5. Consumption | [Fully read](https://fetch.spec.whatwg.org/#body-fully-read), [proxy](https://streams.spec.whatwg.org/#readablestream-create-a-proxy). | Whole reads, invalid JSON and transfer lock and disturb; explicit release retains cursor. Proxy clones allow default readers only. |
| 6. Streams | [Tee](https://streams.spec.whatwg.org/#rs-tee), [textStream](https://fetch.spec.whatwg.org/#dom-body-textstream). | Buffered branches have independent cursors. Null closes immediately; buffered text handles split scalars, BOM and EOF. Worker checks covered mixed raw/text, generated and transformed output, divergent local cursors, sibling cancellation and 5,300,000 bytes per branch under pressure. |
| 7. Abort | [DOM](https://dom.spec.whatwg.org/#interface-abortsignal), [Fetch abort](https://fetch.spec.whatwg.org/#abort-fetch). | Both scoped and invocation controllers preserve reasons after close. One-shot events and named callbacks have explicit lifetimes. Worker tests observed timeout and TCP-reset cancellation before headers and mid-body. Linked signals require their owning scope or invocation; snapshot a settled signal before cleanup. |
| 8. Files | [File API](https://w3c.github.io/FileAPI/#file-constructor). | Private fields, borrowed streams with a zero-allocation test, native text endings and clock-backed timestamps. Explicit zero and renamed File metadata preserved. |
| 9. Encoding | [Encoding](https://encoding.spec.whatwg.org/#names-and-labels), [Infra](https://infra.spec.whatwg.org/#forgiving-base64-decode). | 228 labels including six rejected replacement aliases. Tests cover single-byte and East Asian indices, UTF-16, split/BOM/flush/fatal errors and long invalid Base64. Split Shift_JIS and Windows-1252 also executed in Wasm. |
| 10. Serialization | [JSON bytes](https://infra.spec.whatwg.org/#serialize-a-javascript-value-to-json-bytes), [Request](https://fetch.spec.whatwg.org/#dom-request-request). | `1.0` emits `1`; 2,048 sampled binary64 values matched JavaScript. Nested ordering and escaping tested. Reconstruction resets priority; cloning preserves it. |

## Interpretation of the standards

- [DOM signal abort](https://dom.spec.whatwg.org/#abortsignal-signal-abort)
  sets dependent reasons, runs the source's abort steps, then runs the
  dependents' steps in order. The callback test records distinct names for
  the direct, dependent and nested events.
- [Fetch response guards](https://fetch.spec.whatwg.org/#forbidden-response-header-name)
  exclude `Set-Cookie` and `Set-Cookie2` during initialization and subsequent
  edits. Worker constructors use workerd's mutable server list instead.
- [Fetch formData](https://fetch.spec.whatwg.org/#dom-body-formdata) assigns
  the part's `Content-Type` value directly, defaulting to `text/plain`.
  It does not impose a zero timestamp. The [File API](https://w3c.github.io/FileAPI/#dfn-lastModified)
  supplies current time when unknown. [Fetch PR 1922](https://github.com/whatwg/fetch/pull/1922)
  is a proposed change, so the parser retains RFC multipart preamble handling.
- [Fatal streaming errors](https://github.com/web-platform-tests/wpt/blob/268d47fe/encoding/textdecoder-fatal-streaming.any.js)
  reset BOM handling. This follows WPT even where an installed runtime differs.
- `Response.json` accepts `std.Json` values. It rejects malformed writer bytes
  before lossy UTF-8 conversion. JavaScript symbols, throwing getters and cyclic
  objects have no equivalent in this input model.

## Post-D1 portable parity review

Blood 0.0.26: 188 package tests and 195 with the URL/Unicode supplements
in each of native and release modes. A separate local Wasm consumer exercised
the Worker response paths using Wrangler 4.177.0.

| Audit finding | Resolution and evidence |
|---|---|
| 1. Typed identifiers | `json_response_tests.blood` covers exact nested i64/u64 bounds and short and long custom writers. Wrangler returned `9007199254740993` and `18446744073709551615` intact. The Worker writer now emits `1.0`; Fetch still emits `1`. |
| 2, 3, 5. Transport | `native_source` checks invocation and source eligibility. `with_length` survives cloning and tee; decoding and transforms clear it. A six-byte loopback reply had `Content-Length: 6`; three- and seven-byte writes failed in workerd. Fetch policy, encoding selection and storage transport belong to the Worker adapter. |
| 4. Inherited streams | `request_tests.blood` verifies mode checks after local materialization, cloning and transfer, plus replacement, ordinary bytes and Worker exceptions. |
| 6. Transform identity | `stream_tests.blood` checks shared identity before tee, distinct identities after tee and clone preservation. The host uses this identity to decide which callbacks execute upstream. |
| 7. Readers and errors | Fetch whole reads remain single-use with replacement decoding. `byte_reader_tests.blood` checks locked proxy and branch BYOB errors, cancellation, release and sibling reads. HTTP error helpers and legacy reply budgets remain host policies. |
| 8. Multipart and copies | Preserve HTML escaping and RFC framing. `form_data_tests.blood` checks a zero-allocation borrowed File lookup and independent owned copy. |
| 9. Duplicate headers | `headers_tests.blood` covers raw order, empty values, guard filtering and independent snapshots. Loopback returned two separate `X-Test` and two `Set-Cookie` lines. |

## Verification scope

The portable suite ran with Blood 0.0.26 in native and release modes.
The original review passed 177 tests in each mode. Two separate negative compilation probes
confirmed that `append("file", .Text("hello"), .Some("greeting.txt"))`
and the analogous `set` fail argument checking.
An isolated supplement exercised the original WPT URL inputs and Unicode
18 data. These are fixture comparisons, not a full browser WPT run. A separate
Wasm executable ran Shift_JIS, Windows-1252, IDNA rejection, numeric JSON,
text stream locking and scoped cancellation. The combined workspace passed
offline checking, lint and the basic, proxy and KV example builds.

## Reproduce the IDNA differential

From the repository root, use the unmodified WPT JSON with the same empty-input
exclusion as the upstream harness. Blood's JSON reader replaces unpaired
surrogates as Web IDL USVString conversion requires. The base64 step only
embeds the fixture in a temporary test without adding filesystem capabilities.

```sh
scratch=$(mktemp -d "$TMPDIR/opencode/web-idna.XXXXXX")
cp -R pkg/web_sys "$scratch/web_sys"
curl -fsSL https://raw.githubusercontent.com/web-platform-tests/wpt/268d47fe/url/resources/IdnaTestV2.json -o "$scratch/idna.json"
base64 < "$scratch/idna.json" | awk 'NR==FNR{data=data $0;next} {sub(/FIXTURE_BASE64/,data);print}' - pkg/web_sys/fixtures/idna_tests.blood.in > "$scratch/web_sys/src/raw_idna_tests.blood"
cd "$scratch/web_sys"
blood test src --engine native
blood test src --engine native --release
```

The fixture SHA-256 is `84de621e5239676e59e5a3e68ef3e2b1acde9da5480a633d2ef446ef03238b76`.
The portable suite also exercises multipart byte replay, delimiter handling,
file metadata and readers without any external fixture.
