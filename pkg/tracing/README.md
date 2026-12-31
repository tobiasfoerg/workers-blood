# Tracing

`tracing` is a portable Blood package with no dependencies or capabilities.
Add `Dep { name: "tracing", caps: [] }` to the application's `package.blood`.
Functions declare `needs { std.Log }`. The caller chooses the layer. The same
instrumentation runs under `std.Log.Null` or the Worker subscriber.

```blood
namespace app

@derive(tracing.Instrumented)
pub fn double(n: u64) -> u64 { n * 2 }

@derive(worker.Start)
pub fn start() {}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request) -> worker.Response needs { std.Log } {
    let count = Instrumented_for_double(3)
    tracing.with_span(.Info, "demo", .None, "render", []) { parent =>
        tracing.with_span(.Info, "demo", parent, "format", []) { child =>
            tracing.info("demo", child, "ready", [
                tracing.field_uint("count", count),
                tracing.field_bool("cached", false),
            ])
            worker.Response.ok("count: $count")
        }
    }
}
```

In a Worker using the same build layout as `examples/basic`, set the build
script to `blood run worker_build -- app.fetch --tracing`. Run `vp run dev`
from the application directory, then request `/`. The example returns
`count: 6`. Look for `app.double`, `render`, `format` and the `ready` event.
No application-side provider or Cloudflare import is needed.

## What the derive does

`@derive(tracing.Instrumented)` generates a sibling in the function's
namespace. Call `Instrumented_for_double(3)` to open a span. `double(3)`
still calls the original directly. Blood 0.0.28 does not rewrite the
annotated function body. The wrapper captures the qualified function name
only. It forwards read, `mut` and `move` parameters, return values, required
services and failures. Supply all arguments explicitly, including defaults.
Use ordinary non-generic functions without `@export` or a parameter named
`_tracing_span`.

The wrapper ends the span on return and marks a propagated failure `error`.
Successful scopes keep `std.Log`'s `unset` status. A returned `Result.Err`
is a normal return. Use `with_span` for explicit nesting: pass the callback's
`Option<std.log.SpanContext>` to child spans and events. A wrapper cannot
infer a surrounding Blood parent; it uses the host turn's parent. Disabled
spans run the callback once with `.None`. Guard expensive field construction
with `std.Log.enabled(level, target)` because arguments evaluate before a call.

`event(level, target, context, message, fields)` also has `trace`, `debug`,
`info`, `warn` and `error` shorthands. `field_str`, `field_int`, `field_uint`,
`field_float` and `field_bool` construct standard scalar fields. Use static
names and allowlisted values. `redacted("credential")` inserts a fixed marker
without taking a value. Never supply secrets, raw failures, request data or
personal identifiers. Explicit messages and fields are logged as supplied.

## Worker subscriber

The build flag selects the `std.Log` layer in the existing Worker entrypoint.
Without it, the plain console layer still logs messages and ignores spans.
With it, each event or span boundary produces one structured console object.
Correlate `span_start` and `span_end` by `trace_id` and `span_id`; `parent_id`
identifies nesting. Events reference their containing `span_id`. Host durations
use the runtime clock; synchronous work can report zero milliseconds.
Integer fields outside JavaScript's safe integer range may lose precision.

One invocation owns the trace across body reads, cache and HTTP operations
and continuation callbacks. The handler span ends when it returns a response.
A response stream and each `wait_until` task retain their own child context
and can finish later. Pulls share a stream span. Cancellation is best effort
when the runtime terminates an invocation. No request headers, URLs, arguments,
environment values, error messages or payloads are added automatically.
Platform invocation logs and native spans have separate settings. They can
record URLs, KV keys and prefixes, R2 object names and upload IDs, and D1
SQL text and bookmarks. Bind SQL values separately and restrict trace access.

### Cloudflare native spans

`observability.traces.enabled` in Wrangler controls platform recording.
It is independent of the Blood `--tracing` switch. With both enabled and the
runtime API available, `ctx.tracing.enterSpan` scopes `blood.handler` and
`blood.wait_until`. `blood.stream` uses manual completion on EOF, cancellation
or error. The `blood.trace_id` attribute correlates these with console records.
Console IDs are local correlation IDs, separate from Cloudflare trace IDs.
No trace context is imported from clients or forwarded to upstream servers.

Cloudflare assigns parents from JavaScript callback scope. Explicit Blood
child spans remain structured console records. The adapter leaves native
Fetch and Cache instrumentation to the platform. Local span calls do not
establish hosted collection, sampling, retention or dashboard visibility.
