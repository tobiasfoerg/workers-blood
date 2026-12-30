# Outbound HTTP and typed continuations

Use `worker.Step<State>` when a request needs a result from the network or
cache. A handler that already returns `worker.Response` or `worker.CacheStep`
does not need to migrate. Both Fetch parameter lists still work.

The [proxy](../examples/proxy/src/main.blood) is a complete example. A single
outbound request uses the same interface:

```blood
namespace app

@derive(std.Json)
pub struct State {
    pub resource: str,
}

@derive(worker.Start)
pub fn start() {}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request) -> worker.Step<State> {
    let .Ok(request) = try worker.Request.new("http://127.0.0.1:18929/json")
        else { return .Reply(worker.Response.error()) }
    .Fetch(move request, State { resource: "greeting" })
}

pub fn fetch_resume(move event: worker.Event, state: State, ctx: worker.Context)
    -> worker.Step<State> needs { std.Log } {
    std.Log.info("received ${state.resource}")
    match move event {
        .Fetched(response) => .Reply(move response),
        .Failed(err) => {
            let reply = worker.Response.ok("Upstream unavailable")
            reply.inner.status = if err is .Timeout { 504 } else { 502 }
            .Reply(move reply)
        },
        .Cache(_) => .Reply(worker.Response.error()),
    }
}
```

In the Fetch namespace, declare a public `State` implementing `std.Json`.
The builder generates the encoder and decoder calls and checks the types at
build time. Use owned data that round-trips through JSON; keep bodies, streams,
and borrowed context out of state. For a handler named `fetch`, reserve
`fetch_resume` for the one continuation. A custom handler name uses the same
`_resume` suffix. The older `_cache` callback is mutually exclusive with it.

- `.Fetch(move request, state)` runs native HTTP Fetch. HTTP statuses,
  including 404 and 500, arrive as `.Fetched(response)`. `response` has a
  buffered body by default, immutable headers, URL, status, host response type and
  `redirected` when available (otherwise `Default` and `false`), and optional `cf`.
- `.Cache(operation, state)` resumes with `.Cache(result)` for any of the
  [cache operations](CACHE.md), including puts and deletes. Match the owned
  result with `match move result` to return a hit directly.
- `.Store(cache, url, move response)` attempts a cache put and then serves
  that same buffered response. This terminal shortcut waits for the write,
  ignores storage failures and skips the write when the operation budget is
  exhausted. Use `.Cache(cache.put(...), state)` to handle the result instead.
- `.Reply(move response)` completes the request, including existing streaming
  replies. No cache or network work is implied.

The host runs one synchronous Wasm turn per decision. Each wait releases
the Wasm stack, and the original handler runs once. `fetch_resume` borrows
the same invocation's `Context` for the duration of that turn. It can declare
`needs { worker.ExecutionContext }` for lifecycle methods or
`needs { worker.Environment }` for [scoped reads](ENV.md) via `ctx.env()`.
`wait_until` counts
against the same task budget across turns. Use `.Fetch` for work the response
depends on; `wait_until` is for independent background work.

## Transport and SDK limits

Outbound Fetch sends an absolute HTTP(S) URL, method, request headers and
an optional buffered or live body. Build a fresh request to a trusted destination.
Workers incoming headers are immutable. `worker.Request.new(incoming, init)`
creates an editable copy and retains `Cookie` across unrelated overrides.
As in workerd, `mode` does not install a browser no-CORS guard here.
Portable `web_api.Request.new` uses browser policy. The Worker transport omits
inherited `Cookie` and `Authorization`, including appends to inherited values.
Replacing a value with `set` or supplying fresh headers opts into sending it.
Explicit credentials can reach that first destination. The host rejects
embedded URL credentials, removes `Host`, framing and proxy authorization
headers, and never forwards incoming `cf` metadata as outbound options.
Browser policy fields remain local. Explicit `RequestInit.cf` and unsupported
cache modes fail with `.Invalid`; `.Default`, `.NoStore` and `.NoCache` use
the native cache policy. `.Follow` uses native redirect following, including
forwarding explicitly supplied headers across origins. Use `.Manual` for
requests carrying sensitive headers, and validate the next destination.
`.Error` rejects redirect statuses even without `Location`. `.Fetch` snapshots lexical signals at the
call site and tracks invocation-owned signals until command serialization.
An already aborted signal prevents sending. Read `signal.reason()` before
dispatch if needed; the continuation carries only `.Aborted` or `.Timeout`.
Later changes to a local
controller do not cross the host
wait. Pass `req.inner.signal` explicitly to follow client disconnects.
To set a deadline, use `web_api.AbortSignal.timeout(milliseconds)` with
`needs { web_api.AbortTimer }`. `AbortSignal.any` can combine the incoming
signal with timeouts. Host timers start at construction, including a separate
turn for zero, and cover both headers and response body. After a streamed
handoff the deadline or disconnect fails the body; it cannot replace the
already delivered `.Fetched` event. There is no implicit
10-second cutoff. `AbortController.new()` and `for_invocation()` keep the first reason
available after `close()` until host cleanup. Use `defer controller.close()`.
The runtime can only deliver disconnects it observes; a graceful TCP
half-close need not fire the request signal.

Set `worker.RequestInit { stream_response: true }` to receive headers
without collecting the upstream body. Move the response to `.Reply`, use its
stream in the next operation, or open a reader. Unclaimed bodies are
cancelled on the next unrelated operation or when the invocation ends.
Use `.Stream(move source)` with `duplex: .Some(.Half)` for live uploads.
`ResponseInit.manual_encoding` disables automatic compression when the
payload is already encoded. `source.with_length(n)` enforces a declared
output length during delivery; a mismatch can fail the stream after headers.

These are SDK limits, independent of platform quotas:

- 16 awaited operations per request. A further operation produces
  `LimitExceeded`; return a reply on that turn. Continuing again is an error.
- 64 KiB of serialized state. Over-limit state ends the request with 500
  because it cannot be handed back to the continuation.
- 4 MiB per buffered body, including typed incoming requests (413), outgoing
  requests, upstream or cache results, and buffered replies (500). Live
  bytes bypass the buffered cap. The limits are
  per body, not an aggregate memory guarantee.
- 128 KiB for the encoded incoming head plus `cf` (431), each operation's
  metadata and each buffered response's metadata. A used, streaming or
  oversized terminal `.Store` response is an application error (500).
- Transport failures are `.Failed` with `Invalid(message)`, `Network(message)`,
  `Aborted`, `Timeout`, `BodyUsed`, `UnsupportedStream` or `LimitExceeded`.
  Avoid returning raw host error messages to callers.
