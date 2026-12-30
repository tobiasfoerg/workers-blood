# Portable Web APIs in Blood

`web_api` contains the shared Fetch values. `worker` adds Cloudflare `cf`, the
handler derives and `worker.Response.ok(text)`. Both packages use the same
header lists and body readers. A Worker can read `req.inner.method`,
`req.inner.url`, `req.inner.headers.get("content-type")?` and `req.bytes()?`
from a borrowed request. Use a `try` block or handle failures inside the
handler. The Fetch derive accepts either `(req)` or `(req, env, ctx)`.

## Coverage

| Surface | Blood API and behavior |
|---|---|
| [Request](https://fetch.spec.whatwg.org/#request-class) | `Request.new(input, init)` accepts an absolute URL or request. `RequestInit` uses options for overrides, including method, headers, mode, credentials, cache, redirect, integrity, referrer, policy, keepalive, priority, duplex and signal. A replacement body uses `BodyInit`. Inheriting a non-null body consumes the original. `try_clone()` instead produces an independent copy. |
| [Response](https://fetch.spec.whatwg.org/#response-class) | `new`, typed `json`, `redirect` and `error`. `ResponseInit` has `status`, `status_text` and `headers`; Worker responses also accept `cf`. Read `is_ok()` for the 200–299 range. Use `new` with a 4xx/5xx status for HTTP errors. `error()` represents a network error, which workerd rejects as a handler return value. |
| [Headers](https://fetch.spec.whatwg.org/#headers-class) | `Headers.new()` or an ordered sequence of pairs; `append`, `set`, `delete`, `get`, `has`, `get_set_cookie`, `keys`, `values`, `entries`, `for_each`. Iteration sorts names and combines repeated values except `Set-Cookie`. Incoming requests, redirects and network errors have immutable lists. A clone preserves the guard. Use `Request.new(req)` for an editable copy. Server responses allow `Set-Cookie`; the [Workers](https://developers.cloudflare.com/workers/runtime-apis/headers/) `get_all` extension accepts only that name. |
| [Body](https://fetch.spec.whatwg.org/#body-mixin) | `bytes`, `array_buffer` (both `Vec<u8>`), `text`, `blob`, `form_data`, `read_json` (JSON value) and `Request.json<T>()` (typed). `body_used()` and `try_clone()` track consumption, including failed decoding. `.Empty` can be read repeatedly; `.Bytes([])` is single-use. Blood reserves `.clone()` for structural copies and the `Response.json` name for the constructor. |
| Body inputs | `.Empty`, `.Text`, `.Bytes`, `.Blob`, `.File`, `.FormData`, `.URLSearchParams`, `.Stream`. Binary data stays binary. Text defaults to `text/plain;charset=UTF-8`, JSON to `application/json`. Explicit content types win. The HTTP adapter suppresses the payload on HEAD. |
| Related values | [Blob/File](https://w3c.github.io/FileAPI/) support bytes, text, size and slicing. [FormData](https://xhr.spec.whatwg.org/#interface-formdata) supports ordered repeated text and file fields, multipart encoding and parsing, and URL-encoded input. [URLSearchParams](https://url.spec.whatwg.org/#urlsearchparams) supports query parsing, mutation, stable UTF-16 sorting and form serialization. |

## URLs

[`URL`](https://url.spec.whatwg.org/#url-class) wraps `std.url.Url` for
parsing, relative resolution and normalization. `URL.new` fails with
`std.Malformed`; `URL.parse` returns an option and `URL.can_parse` returns a
boolean. All three take an optional base URL string.
Internationalized host handling adds UTS #46 joiner and bidirectional
checks to the pinned Blood `std.url` parser.

```blood
let url = web_api.URL.new("../search?q=one+two", .Some("https://example.org/a/"))?
url.params.append("tag", "a")
url.params.append("tag", "b")
url.params.set("q", "hello world")
// url.search() == "?q=hello+world&tag=a&tag=b"
url.set_search("?page=2")
let page = url.search_params().get("page") // .Some("2")
url.set_pathname("/results")
let request = web_api.Request.new(url)?
```

`href()` and `to_string()` return the canonical URL. Read components with
`origin()`, `protocol()`, `username()`, `password()`, `host()`, `hostname()`,
`port()`, `pathname()`, `search()` and `hash()`. `host()` includes a
non-default port. `search()` and `hash()` include their delimiters for
nonempty values. Use `url.href()` with SDKs that take string input,
including `worker.Request.new`.

`set_href(value)?` parses an absolute URL, replacing every component and
the parameter list together. A failed parse leaves the old URL intact.
`set_protocol`, `set_username`, `set_password`, `set_host`, `set_hostname`,
`set_port`, `set_pathname`, `set_search` and `set_hash` take strings and
follow the URL Standard's component rules. For example, default ports
disappear, `set_hostname` preserves the port, and assigning a pathname to
an opaque URL has no effect. Component setters are infallible. Invalid
input may be ignored or partially accepted (a port can have a numeric
prefix). Check the resulting components when validating untrusted input.

`url.params` is the live `URLSearchParams` list. `append`, `set`, `delete`
and `sort` immediately affect `search()` and `href()`. `set_search` and
`set_href` replace the list, so subsequent reads see the new pairs.
Reading preserves the query's spelling. Even a no-op `sort()` switches
to form encoding (`%20` becomes `+`, `~` becomes `%7E`) and an empty
list removes the query delimiter. `set_search("?")` and `set_hash("#")`
retain bare delimiters in `href()`; `""` removes them.

**Migration:** `search_params()` now returns a borrowed read view. Use
`url.params` for edits, or `url.search_params().to_owned()` for an
independent copy. Blood's borrow rules prevent retaining a view across a
mutation; read it again afterward. Cloning the URL also copies its list.
Standalone `URLSearchParams.new()` values work as before.

## Text encoding and decoding

[`TextEncoder`](https://encoding.spec.whatwg.org/#interface-textencoder)
returns owned UTF-8 bytes with `encode()`. Use `encode_into()` for a
caller-owned buffer. It writes only complete scalars and leaves the rest
of the buffer untouched.

```blood
let encoder = web_api.TextEncoder.new()
let buffer: [u8; 5] = [0; 5]
let progress = encoder.encode_into("A🌍!", mut buffer)
// progress.read == 3 UTF-16 code units; progress.written == 5 bytes
```

`read` follows the Web API's UTF-16 convention. Blood strings use byte
offsets, so continue encoding at `progress.written` in the input string.

[`TextDecoder`](https://encoding.spec.whatwg.org/#interface-textdecoder)
accepts WHATWG labels including UTF-8, UTF-16LE/BE and Windows-1252
(`latin1` and `ascii`). Pass `true` for intermediate chunks, then call
`decode()` to finish. The decoder owns any pending bytes.

```blood
let decoder = web_api.TextDecoder.new()?
let text = decoder.decode([65, 0xe2], true)?
text.push(decoder.decode([0x82, 0xac], true)?)
text.push(decoder.decode()?)
// text == "A€"
```

By default the decoder removes one leading BOM and replaces malformed
sequences with U+FFFD. Passing `web_api.TextDecoderOptions { fatal: true,
ignore_bom: true }` after the label preserves the BOM and fails with
`TextDecoderError.InvalidData` on malformed input, including a truncated
scalar at flush. Flushing or failing resets the decoder for the next
message. Unknown and replacement labels fail with `UnsupportedEncoding`. Decoder state is
local to the Blood value; copying it gives an independent decoding position.

## Base64 binary strings

HTML's [`btoa` and `atob`](https://html.spec.whatwg.org/multipage/webappapis.html#atob)
map each byte to a character in U+0000–U+00FF. `btoa` rejects larger
code points. `atob` accepts missing padding, ASCII whitespace and nonzero
discarded bits per [Infra](https://infra.spec.whatwg.org/#forgiving-base64-decode).
Invalid characters, lengths or padding fail with `Base64Error.InvalidCharacter`.

```blood
assert web_api.btoa("é")? == "6Q=="
assert web_api.atob("6Q")? == "é"
assert web_api.atob("w6k=")? == "\u{C3}\u{A9}"
```

For Base64 of UTF-8 bytes use `std.enc.base64_str` with the standard
alphabet directly. `btoa("é")` encodes one byte (E9), while UTF-8 uses
two bytes (C3 A9).

## Reading buffered bytes

`blob.stream()` and `file.stream()` each create an independent `ReadableByteStream`
that borrows the owner's bytes. `req.body()` and `res.body()` borrow the existing
body directly. Both support synchronous [byte stream readers](https://streams.spec.whatwg.org/#readable-streams)
when the bytes are already in memory.

```blood
let blob = web_api.Blob.new([65, 66, 67])
let stream = blob.stream()
let reader = stream.get_reader()?
defer reader.release_lock()
assert reader.read() == .Some([65, 66, 67])
assert reader.read().is_none()
```

The default reader yields owned chunks of up to 64 KiB. A UTF-8 scalar
can span chunks, so use `TextDecoder` in streaming mode. To reuse storage,
acquire a bring-your-own-buffer reader instead:

```blood
let reader = req.body().get_byob_reader()?
defer reader.release_lock()
let buffer: [u8; 4096] = [0; 4096]
loop {
    let n = reader.read(mut buffer)?
    if n == 0 { break }
    // Process buffer[0..n] before reusing it.
}
```

`read(mut buffer, min)` fills the available space or returns the remaining
bytes at EOF. `min` defaults to 1. An empty view or a minimum outside
`1..=buffer.len()` fails with `BYOBError.EmptyView` or `InvalidMinimum`
before consuming anything. Blood retains the caller's buffer and returns
a count; there is no buffer detachment or asynchronous I/O.

Acquiring a reader sets `locked()` while leaving `body_used()` unchanged.
Another reader (even BYOB on a proxy) or direct `body.cancel()` fails with
`BodyError.Locked` until release. Whole-body reads and `try_clone()` report
`Locked` before the first read and `Used` once disturbed. `Request.new(req)` reports
`BodyUsed` if it would transfer a locked body. A reader is linear: release
it once, preferably with `defer`. Releasing preserves unread bytes for
the next reader. The first read (even EOF) or cancellation marks the body
used. `reader.cancel()` discards the remainder and keeps the lock until
release. A previously cloned request or response has its own cursor.

Whole-body reads keep their internal reader lock, even on decoding failure.
Transferring a body locks the original. The receiving proxy and its clones
accept default readers only. For two readers over the same buffered data,
use `let branches = stream.tee()?` and read `branches.0` and `branches.1`
independently. Cancelling one branch leaves the other readable.

Null bodies reject byte reader acquisition with `UnsupportedStream`. Live host
sources return `LiveBody`; use the Worker streaming path below. The
existing `req.stream()` and `res.stream()` transfer host sources only.

## Constructing Fetch values

- **JSON numbers:** `web_api.Response.json` follows `JSON.stringify`.
  An `i64` of `9007199254740993` becomes `9007199254740992` and `1.0`
  becomes `1`. `worker.Response.json` uses `web_api.Response.json_worker`,
  which now sends the validated `std.Json` bytes directly. It preserves
  64-bit integers, the writer's float spelling (`1.0`), object order,
  whitespace and escapes. Both paths reject invalid UTF-8 or a writer that
  emits anything other than one JSON document. Clients that parse all numbers
  as binary64 can still lose precision; use strings for IDs on those contracts.
- For [HeadersInit](https://fetch.spec.whatwg.org/#headers-class), use
  `Headers.new([("X-Tag", "one"), ("X-Tag", "two")])` for repeated names
  or `Headers.from_record(fields)` for a `Map<str, str>`. Record keys are
  appended in map order, so case variants combine. `Headers.new(h.raw_entries())?`
  makes an editable copy preserving the stored field lines; `h.clone()` keeps
  the guard. `entries()` combines ordinary repeated fields in sorted name
  order. `raw_entries()` retains insertion order and empty values. It cannot
  recover field lines that an upstream runtime already combined.
  Header values follow Fetch ByteString rules. A host may impose additional
  restrictions when sending them over HTTP. Portable `Response.new` and
  `Response.json` filter `Set-Cookie` and `Set-Cookie2`; the Worker wrappers
  use `Response.new_worker` and `Response.json_worker` for mutable server headers.
- `Request.new(input, init)` starts a fresh request with an empty destination.
  Browser-style requests reapply the request guard on nonempty init.
  `Request.new_worker` and copies of incoming Worker requests allow `Cookie`
  edits and ignore browser mode restrictions. A separate outbound policy omits
  inherited credentials. Replace a credential with `set` or supply fresh
  headers to opt in; appending to an inherited value keeps it inherited. Rejected
  construction leaves the original body untouched. `try_clone()` preserves
  incoming metadata and guards, including immutable headers on cached responses.
  An explicit referrer with an opaque origin becomes `about:client`. For
  other URLs the portable constructor has no client origin to compare against.
- `URLSearchParams.new(query)` parses form escapes and strips one leading `?`.
  `URLSearchParams.from_entries(pairs)` and `URLSearchParams.from_record(fields)`
  take literal strings. Records enumerate array indices first, in numeric order.
  A URL-encoded `form_data()` body keeps a leading `?`
  and percent-decodes bytes before decoding UTF-8.
- `Blob.new(bytes)` and `File.new(bytes, name)` take owned byte vectors.
  `Blob.from_parts([.Text("hello"), .Bytes([0, 255])])` and
  `File.from_parts(parts, name)` also accept `.Blob` and `.File` parts.
  [Blob parts](https://w3c.github.io/FileAPI/#process-blob-parts) contribute
  only their bytes. Text uses UTF-8 with transparent line endings unless
  `endings` is `.Native`. Read metadata through `type_()`, `name()` and
  `last_modified()`. File constructors use `FileClock.now_ms()` for omitted
  timestamps; pass `.Some(0)` for the Unix epoch. Use `append_blob`,
  `append_file`, `set_blob` or `set_file` to supply a filename in FormData.
  `append_text`, `set_text`, `append_file` and `set_file` are clock-free.
  The general `append`/`set`, Blob conversions and Request/Response
  `form_data()` need `FileClock` because they can create a new File.
  `form.get_view(name)` borrows the first value without copying its bytes.
  Use `form.get(name)` for an owned copy or `for_each` to visit repeated files.
- `blob()` extracts the [MIME type](https://fetch.spec.whatwg.org/#concept-header-extract-mime-type)
  from Content-Type, including quoted parameters and charset inheritance.
  `text()` always decodes UTF-8. Multipart form readers accept a preamble
  before the first boundary and ignore the epilogue after the closing boundary.
  Boundary values are case-sensitive and must follow
  [RFC 2046 §5.1.1](https://www.rfc-editor.org/rfc/rfc2046#section-5.1.1).
  Unlike workerd's native FormData serializer, this HTML serializer keeps
  backslashes literally, including a final backslash in a name or filename.
  Use CRLF multipart framing for interoperability.

## Forwarding buffered messages

When forwarding to an upstream URL, choose the method, redirect policy and
headers explicitly. Reusing the incoming request's headers can forward
credentials. Keep `Set-Cookie` lines separate: `entries()` and
`get_set_cookie()` preserve them, including commas in `Expires` dates.

Check `body.is_null()` before reading. Reading both a null body and an empty
upload yields zero bytes, but only the empty upload becomes used. To preserve
that distinction when forwarding, use `.Empty` for null and `.Bytes(req.bytes()?)`
for a buffered body. Use `try_clone()` before consuming a separate branch
for inspection or caching. A text read can strip a UTF-8 BOM and replace
malformed bytes.

`Response.try_clone()` retains URL, redirect history, type, status and
header guard. `Response.new` builds a fresh response with editable headers
from `ResponseInit`; it has no upstream URL or redirect history.

## Cancellation

Use a linear [AbortController](https://dom.spec.whatwg.org/#interface-abortcontroller)
for each independent source of cancellation. For example, inside a fallible
scope with an incoming `web_api.Request` named `req`:

```blood
let scope = web_api.AbortScope.new()
defer scope.close()
let local = scope.controller()
defer local.close()
let signal = web_api.AbortSignal.any([req.signal.clone(), local.signal.clone()])
signal.throw_if_aborted()?
local.abort("no longer needed")
```

`aborted()` checks the current state. `reason()` returns `.None` until
cancellation; `throw_if_aborted()` then fails with `AbortError { reason }`.
Reasons are strings. Omitting the reason gives `"AbortError"`; an empty
string is preserved. Later calls to `abort` have no effect.
`AbortSignal.abort(reason)` creates a settled signal without a controller.

[`AbortSignal.any`](https://dom.spec.whatwg.org/#dom-abortsignal-any)
chooses the first already-aborted input in list order. Otherwise the first
controller to abort wins, even if several abort before the first read.
Nested combinations follow the same sources and leave siblings alone.
`any([])` never aborts. Use `.Some(AbortSignal.any([]))` in `RequestInit.signal`
to replace an inherited signal with an independent, inactive one.

Use `AbortScope.new()` and `scope.controller()` when a signal can outlive
its controller. Keep the scope on its creating thread and close it after all
linked requests. `AbortController.new()` and its explicit alias
`AbortController.for_invocation()` use the `AbortTimer` service to register
the source for Worker cleanup. All preserve the first reason after controller
close. To keep an owned snapshot beyond scope or invocation cleanup,
call `AbortSignal.any([signal.clone()])` after abort and before cleanup.

`signal.subscribe()?` registers a one-shot event. Read it with `take()` and
close the subscription. `scope.listen` accepts a named callback; `scope.abort`
dispatches synchronously. Call `scope.dispatch()` after host events. Callbacks
cannot cross a Wasm return. `AbortSignal.timeout(ms)` uses the host `AbortTimer`
service. `timed_out()` distinguishes a timer from a user reason of `"TimeoutError"`.
Aborting a signal alone does not interrupt standalone buffered reads.

## Streaming HTTP

When constructing a browser-style `Request` with a new `.Stream` body, set
`duplex: .Some(.Half)` and leave keepalive off. Both new and inherited
stream bodies require `.Cors` or `.SameOrigin` mode. This includes a local
text stream materialized into bytes and later cloned or transferred.
An ordinary byte body remains eligible for `.NoCors` after transfer.
Workers ignore these
browser options. See the [Worker reader protocol](../../worker/STREAMING.md)
for host-side limits, pressure and cancellation.

### Deciding from the request head

The Worker `BodyPlan` entry receives a live source when an upload is present.
The portable request still distinguishes a null body from an empty upload.
Inspect metadata before choosing how to handle the body:

- For an early reply, return a response directly. To forward an upload,
  transfer `req.stream()?` into a `.Stream` response. This consumes the
  request's transfer choice immediately.
- For a bounded buffer, leave the live source untouched. Read `text()`,
  `bytes()` or `json<T>()` on the **buffered request** delivered to the body
  callback. The Worker enforces the byte limit before handing off that value.
- For incremental reads, handle owned byte chunks and the terminal event.
  Chunk boundaries can split a UTF-8 scalar. Decoding each chunk as a separate
  string can introduce replacement characters.

`Request.new(req)` transfers an inherited body without branching it.
`try_clone()` tees a live source instead. A failed whole-body read on a live
upload leaves it available for forwarding, as does a rejected request
constructor. After transfer, reads and clones fail with `BodyError.Used`.

### Existing stream selector

For handlers using `fetch_stream`, declare a public function alongside `fetch`:

```blood
pub fn fetch_stream(req: worker.Request) -> bool {
    let .Ok(url) = try std.url.parse(req.inner.url) else { return false }
    req.inner.method == "POST" && url.path == "/upload"
}
```

For requests with a body, the host calls this selector once before reading
any bytes. Inspect method, URL, headers or `cf` only. The selector takes
no services and declares no failures. `true` lets Fetch forward the live
upload immediately. `false` (also the default without a selector) buffers
the upload first, so Fetch can use `req.json<T>()?`, `req.text()?` or
`req.bytes()?`. Requests without a body go directly to Fetch.

Blood 0.0.26 runs Wasm tasks inline. A synchronous reader cannot wait for
host I/O midway through Fetch. The selector makes the decision up front
so the handler runs once. Keep the selector and handler routing consistent.
For buffered uploads, budget for the host buffer, Wasm input, owned bytes
and any reads or clones. Wasm memory can stay at its high-water mark.

Inside a fallible block, `worker.Response.new(.Stream(req.stream()?))?`
forwards the incoming bytes. `req.text_stream()?` incrementally decodes
UTF-8 and produces UTF-8 bytes, including replacement characters for malformed
input. Both transfer the source and mark the original body used. Whole-body
readers on a live source fail with `BodyError.LiveBody` without consuming it.
Null and buffered bodies retain their normal readers; `stream()` on those
bodies fails with `UnsupportedStream`.

`text_stream()` on a null body returns a closed stream. Buffered text readers
yield UTF-8 strings, consume one initial BOM and replace malformed input.
`try_clone()` and `source.tee()` produce independent branches. Use the Worker
`Step.Stream` path to open a live pair together, read on demand and cancel
branches independently. When only one branch is forwarded, the host cancels
the unused sibling.
To transform once, call `pipe_through` before `tee`. Attaching transforms
separately after `tee` creates independent callbacks even with identical state.

`source.with_length(n)` declares the byte count for a live producer. Set it
**after** the last transform or `text_stream()` call: either operation can
change the byte count and clears an earlier declaration. `source.length()`
reports the declaration, or the actual remaining output size for local streams.
`body.stream_length()` distinguishes null (`.None`) from zero bytes (`.Some(0)`).
Clones and tee branches keep the declaration. For a fixed-length Worker reply,
the host checks the count and fails the stream on a short or long write.
Use a length representable as a JavaScript safe integer. A stream ID belongs
to one invocation; `native_source(invocation)` only identifies unmodified
sources eligible for direct handoff. The host owns and consumes the handle.

### Pull and transform

The normal build also links an optional public `fetch_pull` function:
`pub fn fetch_pull(mut state: Vec<u8>, input: [u8], done: bool, signal: web_api.AbortSignal) -> Option<Vec<u8>>`
with optional `needs { std.Log }`. Declare `web_api` as a direct dependency
when naming its types. A callback source without a linked function fails
at the HTTP boundary.

The builder discovers the exact `<handler>_stream` and `<handler>_pull`
names in the handler's namespace with `blood map` and generates direct
calls. For compatibility, `--stream [pull]` still forces all incoming
bodies to stream and can specify a different pull function.

- `web_api.ReadableStream.new(move state)` produces a response on demand.
  Return `.Some(nonempty_bytes)` for a chunk or `.None` to close.
- `req.text_stream()?.pipe_through(move state)?` transforms decoded **live**
  input. Select a live body before reading it. Buffered and null text streams
  have local readers and return `UnsupportedStream` from `pipe_through`.
  Use `req.stream()?` instead for binary data. Return `.Some([])` to skip
  output, `.None` to end early, or bytes to emit. The last call receives
  empty input and `done=true` for flushing. Text decoding precedes the
  transform. Calling `text_stream()` on a generated or transformed body
  decodes the callback's output.
- HEAD, downstream cancellation and input failure can trigger a terminal
  call with `done=true` and an aborted signal. Its output is discarded.
  The host follows the request signal for the lifetime of the response.
  [Workers request signals](https://developers.cloudflare.com/workers/runtime-apis/request/)
  require `enable_request_signal` for the example's compatibility date.

One module instance runs `start` once. The host starts one input read on
transfer, then pulls on demand. It splits host chunks into at most 64 KiB
before decoding. Decoded output can expand. State crosses the boundary on
each pull; keep state and output small. No Wasm allocations for pending
replies or borrowed slices survive an await. Synchronous callbacks cannot
be interrupted. The host reports cancellation between calls; it cannot
guarantee a final callback if the runtime destroys the invocation.

## Runtime limits

- `web_api` constructs values. The Worker adapter handles outbound I/O and
  cache operations. The portable package has no browser environment, window,
  navigation or CORS engine.
  Incoming method, URL, headers, body, redirect and `cf` come from the host;
  browser-only properties use defaults. Blood fields are ordinary values;
  direct assignment can bypass constructor checks. Use constructors and
  header methods for validation.
- FormData uses a
  deterministic boundary checked against the parts, requires CRLF multipart
  framing and has no DOM form constructor.
  These are server-side value APIs;
  Web Platform Test conformance has not been established.

Run the package tests from the workspace root with
`blood test pkg/web_sys --engine native`.

## Console

Add `needs { std.Log }` to `start` or `fetch` and use `std.Log.info("ready")`.
The generated entry provides the logger. `trace`, `debug`, `info`, `warn` and
`error` map to console `log`, `debug`, `info`, `warn` and `error`. A target
and structured fields are rendered as text. No request data is logged
automatically. There is no span collector. The Wasm linker removes the
`env.blood_console_write` import when logging is unused.
