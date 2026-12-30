# Worker integration ledger

These observations cover the Worker boundary under Wrangler 4.177.0,
workerd 1.20261217.1 and compatibility date 2026-12-29. The
[portable ledger](../pkg/web_sys/CONFORMANCE.md) covers the standard
algorithms, native tests, encoding fixtures and URL/WPT corpora.

| Area | Authority and expected behavior | Observed in Wasm on loopback |
|---|---|---|
| 1. MIME | [Fetch body packaging](https://fetch.spec.whatwg.org/#concept-body-package-data) preserves parameter values; [Blob construction](https://w3c.github.io/FileAPI/#constructorBlob) has separate normalization. | Exact `charset=UTF-8`; multipart Blob reuse parsed successfully. |
| 2. Forms | [HTML multipart](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data), [FormData append](https://xhr.spec.whatwg.org/#dom-formdata-append): preserve backslashes and binary parts; reject invalid filename overload; false closing delimiter must not truncate. | `dir\` and `reports\march.csv` and bytes `00 ff 01` survived. `--b --` remained in the field and the next part parsed. Filename overloads restricted to Blob/File in portable API. |
| 3. Headers | [Fetch guards](https://fetch.spec.whatwg.org/#concept-headers-guard); [workerd Request](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/http.c%2B%2B#L395-L456), [mode](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/http.h#L567-L599). Incoming immutable; editable Worker copies inherit cookies under init overrides; browser no-CORS differs. | Immutable source, editable override copy, set and delete verified. Loopback origin received only explicitly replaced credentials. |
| 4. URL | [URL host parsing](https://url.spec.whatwg.org/#concept-host-parser), [redirect](https://fetch.spec.whatwg.org/#dom-response-redirect): IDNA bidi/joiners, normalized LF and error ordering. | Both original malformed hosts rejected as in Node; trailing LF returned 302 with normalized Location. Portable ledger covers parser/setter corpus. |
| 5. Consumption | [Fetch consumption](https://fetch.spec.whatwg.org/#concept-body-consume-body), [Streams read all](https://streams.spec.whatwg.org/#readablestreamdefaultreader-read-all-bytes): check locks, disturbance, EOF and release even on decode failure. | Failed JSON read locked and disturbed in both Node and Wasm; native default reader retained lock at EOF, then BYOB read EOF after explicit release. |
| 6. Streams | [Byte tee](https://streams.spec.whatwg.org/#readable-byte-stream-tee), [BYOB](https://streams.spec.whatwg.org/#byob-reader-read), [decoder stream](https://encoding.spec.whatwg.org/#interface-textdecoderstream): independent reads, cancel, locks, pressure, flush. | 36 overlapping uploads, nested tee, one/both cancellations, mixed raw/text, divergent cursors, null, buffered, generated and transformed sources passed. After lag pressure both branches delivered 5,300,000 bytes. |
| 7. Abort | [DOM](https://dom.spec.whatwg.org/#interface-abortsignal), [Workers request signal](https://developers.cloudflare.com/workers/runtime-apis/request/): first reason, listeners, real timeout, explicit disconnect propagation; standalone body consumption independent. | First reason survived controller close. Timed-out reads cancelled the origin. A user reason named `TimeoutError` classified as aborted. Direct workerd TCP resets fired native listeners and cancelled before headers and mid-body; a graceful half-close did not signal in that run. |
| 8. File | [File constructor](https://w3c.github.io/FileAPI/#file-constructor): immutable, current epoch milliseconds when omitted, zero preserved. | Runtime clock supplied epoch milliseconds, explicit zero stayed zero. Portable suite covers borrowed immutable storage. |
| 9. Encodings | [Encoding labels](https://encoding.spec.whatwg.org/#names-and-labels): label-aware decoding, split units, BOM, flush and fatal handling. | Windows-1252 + split UTF-16LE + UTF-16BE produced `€🙂A` as in Node. Slow upload with split BOM, scalar and truncated suffix produced `41 f0 9f 99 82 ef bf bd` before and after a transform. |
| 10. JSON | [Fetch JSON](https://fetch.spec.whatwg.org/#dom-response-json), [ECMAScript](https://tc39.es/ecma262/#sec-json.stringify): JSON number serialization including integral floats. | Portable `web_api.Response.json(1.0)` returns `1`. The typed Worker writer preserves `std.Json` bytes: `worker.Response.json(1.0)` returns `1.0`, and `/ids` preserves signed and unsigned integers beyond JS safe range. |

**Response guard addendum.** The [Fetch response guard](https://fetch.spec.whatwg.org/#forbidden-response-header-name)
excludes `Set-Cookie` and `Set-Cookie2` on portable responses. Direct workerd
returned two distinct `Set-Cookie` headers and the replacement `Set-Cookie2`
value from both `worker.Response.new` and `worker.Response.json`. The Worker
constructors select the server policy explicitly.

Worker readers use the [scoped continuation protocol](STREAMING.md) and
documented SDK limits. The host can only respond to disconnects signalled
by the runtime. These are local results, not a hosted-runtime certification.
