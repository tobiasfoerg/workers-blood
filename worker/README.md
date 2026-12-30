# Fetch execution context

For structured events and scoped spans, see [tracing](../pkg/tracing/README.md).

For typed resource bindings, see [Workers KV](KV.md), [R2](R2.md) and [D1](D1.md).
Generate [app-local accessors](TYPES.md) with `worker_build types`.
Run the local [KV](../examples/kv/README.md), [R2](../examples/r2/README.md)
or [D1](../examples/d1/README.md) example.

For the [Worker integration ledger](CONFORMANCE.md), see the linked
standards and runtime observations. File creation and `req.form_data()` /
`response.form_data()` use `needs { web_api.FileClock }`. The generated
Worker layer supplies current epoch milliseconds from the runtime; pass
`.Some(0)` to `File.new` for an explicit Unix epoch timestamp. Call
`form_data()` on a concrete request or response: Blood trait methods
cannot declare the clock effect.

See [typed environment access](ENV.md) for variables, JSON and secret text,
and [request body decisions](STREAMING.md) for early responses, live forwarding
and bounded reads. Ordinary buffered requests now have a 4 MiB limit.

For outbound HTTP and caching, see [typed Fetch steps](HTTP.md) and the
[runnable proxy](../examples/proxy/README.md). Existing
[CacheStep](CACHE.md) handlers continue to work.

## Porting existing handlers

- `worker.Response.json` validates and preserves the exact `std.Json` bytes,
  including large signed/unsigned integers and `1.0`. Browser-compatible
  `web_api.Response.json` keeps JavaScript number formatting (`1`). A JS
  client that parses large integers into `Number` can still lose precision;
  for those clients use decimal strings.
- Select `.Manual` explicitly if a Fetch caller expects to inspect redirects.
  The Worker now honors `.Follow`. Check [HTTP](HTTP.md) before forwarding
  any credentials. Live response streams are opt-in.
- Update exhaustive matches for new storage results and errors. In particular,
  [D1](D1.md) can report successful execution with unreadable rows; a failure
  to return those rows is not evidence that a write rolled back.
- Ordinary typed failures keep the current instance. A Wasm runtime trap
  retires it; the next request starts a new instance and runs `start` again.
  Pending callbacks from the retired instance fail rather than replaying
  work or transferring their handles to the replacement.

The three-argument Fetch handler borrows Cloudflare's execution context for
one call. Declare `worker.ExecutionContext` for lifecycle effects. Reading
props and version metadata needs no effect. The one-argument handler is unchanged.

```blood
namespace app

@derive(worker.Start)
pub fn start() {}

pub fn fetch_wait_until(payload: str) needs { std.Log } {
    std.Log.info("background: $payload")
}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request, env: worker.Env, ctx: worker.Context) -> worker.Response
    needs { std.Log, worker.ExecutionContext } {
    ctx.pass_through_on_exception()
    let props = try ctx.props<std.json.Value>()
    let version = try ctx.version<std.json.Value>()
    std.Log.info("props decoded: ${props.is_ok()}, version decoded: ${version.is_ok()}")
    let .Ok(_) = try ctx.wait_until(req.inner.url, 250) else {
        return worker.Response.ok("Background work unavailable")
    }
    worker.Response.ok("Accepted")
}
```

`wait_until(value, delay_ms = 0)` copies a JSON-encoded value into an owned
task. Each call registers a separate native `ctx.waitUntil` promise covering
`scheduler.wait` and one synchronous call to `<handler>_wait_until` in the
same namespace. The callback receives JSON text (including quotes for a JSON
string); use `std.json.decode<T>` to recover your type. It may use `std.Log`.
No context, request, borrowed memory or suspended Blood frame survives the
handler. This supports deferred Blood work, not arbitrary futures. CPU-heavy
callbacks still occupy the isolate. A callback trap rejects its promise.

`MissingHandler` means the sibling function was absent at build time.
`LimitExceeded` means more than 16 tasks per invocation, more than 64 KiB
of encoded JSON per task, or a delay above 30,000 ms. Cloudflare's
[shared background deadline](https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil)
still applies; scheduling does not guarantee completion.

`pass_through_on_exception()` immediately asks workerd to fail open on an
uncaught exception. It requires an origin. Returning an HTTP error response
doesn't trigger it. Already-consumed uploads, including buffered Fetch bodies,
cannot be sent again.

`props<T>()` and `version<T>()` decode JSON snapshots and can fail with
`std.json.Bad`. Version returns `None` when unavailable. JSON serialization can
omit non-data properties; RPC capabilities, `ctx.exports`, tracing and
experimental abort are outside this HTTP adapter.
