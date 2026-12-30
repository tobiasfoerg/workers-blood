# Opt-in request bodies

An ordinary Fetch handler receives a buffered request. Return
`worker.BodyPlan<State>` from a `@derive(worker.Fetch)` handler to decide
per request whether to reply immediately, buffer the body, or stream it.
`State` must derive `std.Json`. Existing handlers need no changes.

```blood
namespace app

@derive(Copy, std.Json)
pub struct State {
    pub total: u32,
}

@derive(worker.Start)
pub fn start() {}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request) -> worker.BodyPlan<State> {
    if req.inner.method != "POST" {
        return .Reply(worker.Response.ok("POST only"))
    }
    worker.BodyPlan.read(State { total: 0 }, 65536)
}

pub fn fetch_body(
    move event: worker.BodyEvent,
    state: State,
    env: worker.Env,
    ctx: worker.Context,
) -> worker.BodyStep<State> {
    match move event {
        .Chunk(bytes) => .Continue(State { total: state.total + bytes.len().to_u32() }),
        .End => .Reply(worker.Response.ok("received ${state.total} bytes")),
        .Cancelled => .Reply(worker.Response.error()),
        .Buffered(req) => .Reply(worker.Response.ok(req.inner.url)),
    }
}
```

The plan applies to every request, including bodyless ones.

- `.Reply(move response)` finishes without a body callback. It can transfer a
  live upload, for example `worker.Response.new(.Stream(req.stream()?))?`
  inside a `try` block.
- `worker.BodyPlan.buffer(move state, 1048576)` reads the whole body
  and calls `fetch_body` once with `.Buffered(request)`. The request has its
  complete body and can use ordinary readers such as `req.json<T>()?`.
- `worker.BodyPlan.read(move state, 1048576)` calls `fetch_body`
  repeatedly with nonempty `.Chunk(bytes)` events of at most 64 KiB, then
  `.End`. Return `.Continue(move next_state)` to receive the next chunk;
  `Continue` is valid only on `Chunk`. Return `.Reply(response)` to stop early.
  `.Cancelled` reports a disconnect or abort on a best-effort basis.
- `.Async(move step)` hands the next decision to `worker.Step<State>` through
  the sibling `fetch_resume` function, which must be declared.

`fetch_body` has exactly the four parameters above, runs synchronously once per
event, and borrows the invocation's `Env` and `Context`. Put round-trippable
data in `State`; do not carry requests, bodies, streams or borrows across turns.

The builder recognizes `<handler>_body`. No `--stream` is needed. Use either
this interface or the legacy `--stream` / `<handler>_stream` selector. Legacy
`CacheStep` remains available separately. In a body handler use `.Async`
with [typed steps](HTTP.md) for cache and outbound calls.

Both constructors default to 1 MiB. The effective limit is the smaller of the
requested byte count and the SDK maximum: 4 MiB for Buffer, 64 MiB for Read.
Ordinary buffered handlers, including legacy ones, now also have a 4 MiB
request limit. A larger declared length or an actual read over the limit
returns 413. Read counts whole host chunks before delivery; an oversize chunk
is rejected without delivering a prefix. A reply ends inspection: later bytes
are discarded in the background. Direct forwarding bypasses the read limits.
Chunks are bytes; character boundaries may cross chunks.

The isolate reserves up to 16 MiB for incoming buffer capacity, growing
geometrically as data arrives. Exhaustion returns 503. Space is released
after the synchronous handoff or on early exit. This budget excludes temporary
copies, runtime streams, Wasm, responses and outbound operations. A stalled
upload holds its reservation until completion or disconnect. A bodyless
Buffer gets the original bodyless request; a bodyless Read gets End directly.

The encoded head plus `cf` is limited to 128 KiB (431), serialized state to
64 KiB per turn (500), and buffered final replies to 4 MiB (500). These are
SDK limits independent of platform quotas. Disconnect notification is best
effort; do not rely on `Cancelled` for required cleanup.

## Independent readers

Use `worker.Step<State>` with `fetch_resume(move event: worker.ResourceEvent,
state: State, ctx: worker.Context)` for asynchronous reads. Compile with
`--stream` or select live input in `fetch_stream` to access the upload before
EOF. `req.stream()` transfers the body. `req.try_clone()` gives each copy
its own branch. The host owns the actual readers across turns; a `Branch`
refers only to the current invocation. No stream or buffer pointer goes into
serialized state.

| `Step.Stream` operation | Result in `.Stream(result)` |
|---|---|
| `.Open(move source)` | `.Ready`; use `.Source` |
| `.Tee` | `.Ready`; locks `.Source` and creates `.Left` and `.Right` |
| `.Split(branch)` | `.Split((left, right))`; split an unlocked branch again. Save the returned `.Child(id)` numbers in state to select those children. |
| `.Pair(source.tee())` or `.Pair((move a, move b))` from clones | `.Ready`; opens both related branches in one turn |
| `.Status(branch)` | `.Locked(bool)` |
| `.Acquire((branch, .Default))` or `.Acquire((branch, .Byob))` | `.Ready` |
| `.Read(branch)` or `worker.StreamOperation.read_into(branch, move buffer, min)` | `.Chunk(bytes)` or `.End` |
| `.Release(branch)` | `.Ready`; unread data stays available to a new reader |
| `.Cancel((branch, reason))` / `.CancelReader((branch, reason))` | `.Cancelling` or `.Cancelled` |
| `.Cancellation(branch)` | Check cancellation after advancing the sibling |

Return `.Stream(operation, move state)` for the next turn. A read waits for
data, error or EOF. Only one operation is outstanding per invocation.
The host uses a native byte stream and transfers the supplied byte view to
the BYOB reader. `min` defaults to 1; for larger values workerd's
`readAtLeast` can return a short final chunk before EOF. EOF and reader
cancellation leave the reader locked. Release explicitly to reacquire.
Stream cancellation while locked yields `.Error(.Locked)`. One branch's
cancel can remain pending while the other drains, so advance or cancel
the other branch before checking completion. Returning a response cleans
up outstanding readers.

Each invocation supports one active reader tree with up to 31 splits. Finish
or cancel every leaf and release its reader before opening the next tree.
Branch names refer to the current tree only. There are 65,536 reader operations
and up to 4 MiB per command buffer or returned chunk. Advance both branches:
when one has consumed at least 4 MiB more than its live peer, a further read
returns `.Error(.LimitExceeded)` before pulling. Drain the lagging branch or
cancel it, then retry. This is a delivery threshold, not an aggregate heap cap.
Native tee queues and transform expansion can use additional storage.
Pressure across different transforms counts upstream bytes. A transform
that drops all input can exhaust the budget during a single pull; in that
case the branch fails and must be released. Declare `source.with_length(n)`
after any transform. Readers validate the output count at EOF and reject
excess bytes. Live replies and uploads use workerd's fixed-length stream.

`text_stream()` decodes UTF-8 once, handles the initial BOM across chunks,
and flushes a truncated suffix on normal EOF. A null body is a closed stream.
For a generated stream or a stream already passed through a Blood transform,
decoding runs after the callback. Calling `text_stream()` before `pipe_through`
decodes the input instead. The byte-oriented Worker boundary encodes the
resulting text as UTF-8. A single response consumes only its selected branch;
use `.Pair` to read both.
