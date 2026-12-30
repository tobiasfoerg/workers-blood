# Environment bindings

`worker.Env` is the borrowed, invocation-scoped environment passed to a Fetch handler.
Every access names one binding explicitly at the call site. The SDK exposes no raw
environment object, enumeration, cloning or serialization, and no generic binding or
operation dispatcher. Synchronous data reads require `needs { worker.Environment }`.
For asynchronous resources, `env.kv("STORE")`, `env.r2("FILES")` and
`env.d1("DB")` create scoped handles. Return a [KV step](KV.md),
[R2 step](R2.md) or [D1 step](D1.md) to perform the operation.

Use the `env` parameter in the three-argument Fetch handler or `fetch_body`.
In `fetch_resume`, borrow `ctx.env()` to read the same invocation's bindings
without changing the continuation signature. The environment is unavailable
in startup, pull callbacks and detached `wait_until` payloads. Never pass a
request-controlled name to a binding accessor.

```blood
namespace worker

// Declared in worker/src/events.blood:
@derive(Copy)
pub enum EnvError {
    Missing,
    WrongType,
    InvalidJson,
    LimitExceeded,
    Unavailable,
}

pub service Environment {
    fn read(env: Env, name: str, kind: u32) -> str fails { EnvError }
}

// Provided in worker/src/env.blood:
pub fn Env.text(env: Env, name: str) -> str
    needs { Environment } fails { EnvError }

pub fn Env.json<T: std.Json>(env: Env, name: str) -> T
    needs { Environment } fails { EnvError }

pub fn Env.with_secret<T>(env: Env, name: str,
    body: |std.Redacted<str>| -> T from { body } fails E) -> T
    needs { Environment } fails { EnvError, E }
```

`Environment` is the generated runtime bridge, not an application API. Its `kind`
parameter is fixed and private to the SDK: `0` explicit text, `1` JSON object or array,
`2` secret text. Application code uses the three `Env` methods above. There is no
public `Env.read`, raw value lookup, environment map or dynamic operation dispatcher.

## Failures

| Variant | Meaning |
|---|---|
| `Missing` | The name is empty or no own property with that name exists on `env`. |
| `WrongType` | The own property has the wrong kind: a non-string for text/secret, or a scalar, `null`, function or non-JSON binding object (KV, R2, service, ...) for JSON. |
| `InvalidJson` | A JSON object/array could not be serialized or decoded into `T`. Decode errors are collapsed so field names and values are not echoed. |
| `LimitExceeded` | The name exceeds 256 UTF-8 bytes, or the encoded value exceeds 64 KiB (65,536 bytes). |
| `Unavailable` | The invocation environment is not available. |

The empty string is a valid present text/secret value and is distinct from `Missing`.
Errors carry no host message or value, so an error cannot contain a binding value or
secret. Empty names fail `Missing`; names over 256 bytes fail `LimitExceeded` in the
Blood API before the host call.

## Text variables

```blood
let greeting: str = env.text("GREETING")?
```

`text` returns an owned copy of one explicit text value. `name` is a UTF-8 binding name
of 1..256 bytes. The property must be an own string property; inherited names such as
`toString`, `constructor` or `__proto__` are `Missing` unless defined as own properties.

**Plain text and traditional secrets are indistinguishable to workerd.** Both are
delivered as string own properties on `env`, with no tag saying which was configured as
a variable or a secret. `Env.text` therefore cannot reject a secret binding: calling
`text("API_KEY")` returns the credential unredacted as an ordinary `str`. Use
`Env.with_secret` for every credential name and never introduce a fallback from
`with_secret` to `text`.

## Typed JSON

```blood
@derive(std.Json)
pub struct Limits {
    pub max_requests: u64,
}

let limits: Limits = env.json("LIMITS")?
let raw: std.json.Value = env.json("RAW_CONFIG")?
```

`json<T>` accepts only bindings that are JSON objects or arrays. Wrangler's `vars`
schema also permits string, number, boolean and `null` JSON values, but this API
rejects those scalar values as `WrongType`; use `text` for string variables. The host
serializes the object/array to JSON text of at most 64 KiB (65,536 UTF-8 bytes) and
`Env.json` decodes it into any `T: std.Json`. A serialization or type-shape failure is
`InvalidJson`; an oversized serialized value is `LimitExceeded`. A JSON binding is for
configuration data, not secrets.

## Scoped secrets

```blood
let .Ok(reply) = try env.with_secret("API_KEY", { secret => {
    let key = secret.expose()
    // Use key only for this operation, then let it go out of scope.
    worker.Response.ok(if !key.is_empty() { "configured" } else { "empty" })
}}) else { return worker.Response.error() }
```

`with_secret` is the only SDK path for secret text. It reads the named binding, wraps
the string in `std.Redacted<str>`, and lends it to the callback for the duration of that
call. Interpolating `secret`, passing it to `std.Show`/`std.text.show`/`dbg`, or
encoding it as `std.Json` renders `<REDACTED>`. `secret.expose()` is the explicit,
borrowing read for the point of use. Do not log, clone, serialize, persist or return the
exposed text, and never put real credentials in source, tests, examples or errors.

The callback may fail; its failure `E` propagates alongside `EnvError`. Missing, wrong
type and size errors happen before the callback runs. The SDK prevents accidental
display and hides secret access behind a scoped callback; it cannot prevent a callback
that deliberately calls `.expose()` and leaks the result.

## Host contract for `Environment.read`

The generated runtime layer supplies `Environment.read` and enforces the same boundary
before returning any text to Blood:

- Validate `kind` (`0`, `1`, `2`; any other value fails `WrongType` without touching `env`).
- Validate the name as 1..256 UTF-8 bytes: empty is `Missing`, over 256 bytes is
  `LimitExceeded`. Do not read or serialize `env` before this check.
- Read own properties only (`Object.hasOwn(env, name)`, never `name in env` and never
  the prototype chain). Absent own property is `Missing`.
- Kind `0` and kind `2` require `typeof value == "string"`; otherwise `WrongType`. Count
  UTF-8 bytes of the value and fail `LimitExceeded` above 65,536. Return the string.
  Workerd cannot distinguish a classic secret from a plain variable here; only the
  Blood API wrapper differs (kind `2` is wrapped in `Redacted`).
- Kind `1` accepts only plain JSON objects and arrays, not scalars, `null`, functions,
  or other binding objects; reject those as `WrongType`. Serialize with `JSON.stringify`,
  reject serialization errors as `InvalidJson`, and reject serialized UTF-8 output over
  65,536 bytes as `LimitExceeded`. Return the JSON text.
- Never log, echo or include a value or secret in an error, and never enumerate or
  serialize the environment as a whole.

## Explicit typed declarations for applications

Keep each application's binding names and types in one explicit declaration layer. It is
plain Blood data, not a new runtime binding system:

```blood
namespace app

@derive(std.Json)
pub struct Limits {
    pub max_requests: u64,
}

/// The bindings this application intentionally uses. Names and types live here only.
pub struct Bindings {
    pub greeting: str,
    pub limits: Limits,
}

pub fn Bindings.load(env: worker.Env) -> Bindings
    needs { worker.Environment } fails { worker.EnvError } {
    Bindings {
        greeting: env.text("GREETING")?,
        limits: env.json("LIMITS")?,
    }
}

/// Secret use stays scoped to the operation that needs it.
pub fn respond(env: worker.Env, req: worker.Request) -> worker.Response
    needs { worker.Environment } {
    let .Ok(bindings) = try Bindings.load(env) else {
        return worker.Response.error()
    }
    let .Ok(reply) = try env.with_secret("API_KEY", { secret => {
        let key = secret.expose()
        worker.Response.ok(if req.inner.method == "POST" && !key.is_empty() && !bindings.greeting.is_empty() {
            "ready"
        } else {
            "denied"
        })
    } }) else { return worker.Response.error() }
    reply
}
```

Future resource families can follow [KV](KV.md): use the private `BindingRef`
inside a typed handle, carry the target into an owned operation, validate its
invocation before suspension and generate only the declared family's host calls.

## Offline source check

- Local workers-rs snapshot `rs/worker/src/env.rs`: `Env::var` and `Env::secret` both
  return `StringBinding` (JS strings; `Secret` is a type alias of the same string
  binding), `Env::object_var<T>` deserializes arbitrary JS objects, and `get_binding<T>`
  exposes any binding through a dynamic cast. This design narrows those to named text,
  object/array JSON and a scoped redacted secret, without generic binding access.
- Original validation used `workerd@1.20260312.1`, `wrangler@4.73.0` config schema, and the local
  `@cloudflare/workers-types` declarations (`4.20260312.1` generation): `vars` accepts
  strings or any JSON value (including scalar/null, which this API rejects), the Workers
  `Env` type is an extensible empty interface with no per-binding kind metadata, and
  workerd delivers bindings as an `env` object. No remote sources were consulted.
