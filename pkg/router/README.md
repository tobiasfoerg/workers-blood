# Fetch router

`router` dispatches a `web_api.Request` to a synchronous Blood handler and
returns a `web_api.Response`. It depends only on `web_api`. Add
`Dep { name: "router", caps: [] }` and `Dep { name: "web_api", caps: [] }`
to your application's `package.blood`.

This Worker also uses the `worker` dependency. `GET /hello/Ada` returns
`Hello, Ada!`. The Worker borrows its request, so it passes an independent
copy to the router. If you already own a Fetch request, move it directly.

```blood
namespace router_check

@derive(worker.Start)
pub fn start() {}

priv fn greet(move ctx: router.Context<str>) -> web_api.Response {
    let name = ctx.param_or("name", "world")
    web_api.Response.new(.Text("${ctx.state}, $name!")) ?? web_api.Response.error()
}

@derive(worker.Fetch)
pub fn fetch(req: worker.Request) -> worker.Response {
    let routes: router.Router<str> = router.Router.new()
    routes.get("/hello/:name", greet)
    let request = req.inner.try_clone() ?? return worker.Response.error()
    worker.Response { inner: routes.fetch(move request, "Hello") }
}
```

## Matching

Register routes with `get`, `head`, `post`, `put`, `patch`, `delete`,
`options`, `any`, or `route("PURGE", path, handler)`. Fetch uppercases DELETE,
GET, HEAD, OPTIONS, POST and PUT. Other method names are case-sensitive.
The router compares host constraints first, then path segments from left to right:

1. A literal like `/users/new` beats `/users/:id`.
2. `:id` captures one nonempty segment and beats `*path`.
3. A final `*path` captures the remaining path. `/files/*path` matches
   `/files/` with an empty capture and requires the slash after `files`.
   Use `*` to ignore the capture.

Ties keep registration order. For HEAD, an equally specific HEAD or ANY
route wins over a GET fallback. The router removes the body after middleware.
An unmatched pathname returns 404. A matching path with no eligible method
returns 405 with an `Allow` header, including HEAD when GET is registered.

Path matching is case-sensitive and preserves trailing slashes. Segments are
split before percent decoding, so `a%2Fb` captures `a/b` in one parameter.
`+` stays literal. Read query values with `ctx.url.params.get("q")`.

### Optional groups

Parentheses make part of the path optional. A route registered as
`/docs(/v:version(/:slug))` matches all three paths below:

| Request path | `ctx.param("version")` | `ctx.param("slug")` |
| --- | --- | --- |
| `/docs` | `.None` | `.None` |
| `/docs/v2` | `.Some("2")` | `.None` |
| `/docs/v2/start` | `.Some("2")` | `.Some("start")` |

A segment can contain one parameter with a literal prefix or dot suffix.
For `/blog/:slug(.html)`, both `/blog/hello` and `/blog/hello.html` capture
`hello`. The most specific matching branch determines the captures. Use
`%28` and `%29` for literal parentheses.

Registration expands up to 64 path variants per route. Empty groups,
unbalanced parentheses and patterns exceeding this limit never match.
Each registration counts once in `routes.len()`.

### Hosts and query strings

`https://:tenant.example.test/docs/:slug?preview` requires HTTPS, one tenant
label and a `preview` query key. Both `tenant` and `slug` are available to
middleware and the handler. Use `//api.example.test/docs` to leave the
scheme open, or `/docs` to leave the host open too.

Host labels match ASCII case-insensitively. A leading `*sub` captures one
or more labels: `//*sub.example.test/` captures `a.b` for `a.b.example.test`.
Use ASCII Punycode for internationalized labels and brackets for IPv6.
Host patterns without a port require the default port. Specify a port to
match it explicitly, as in `//localhost:8080/`. If a path and host use
the same parameter name, the host capture wins.

`?q` requires the key, `?q=` requires an empty value, and `?q=a+b` requires
the value `a b`. Combine requirements with `&`. Any occurrence of a repeated
key can satisfy a requirement. Extra keys are allowed. For otherwise equal
routes, more constraints win, then more exact values. A host or query
mismatch excludes the route from the `Allow` header.

## Middleware and state

`Router<C>` passes the state supplied to `fetch` into `Context<C>`. Use
`Router<()>` and `()` when no state is needed. Stored handlers and middleware
must be noncapturing functions that handle their own failures.

Register middleware with `routes.use(require_client)` before dispatch.
Middleware runs in registration order after route selection, including on
404 and 405. It can inspect `ctx.param("name")`, change state, return early,
or call `next.call(move ctx)` and modify the returned response.

```blood
priv fn require_client(move ctx: router.Context<str>, move next: router.Next<str>) -> web_api.Response {
    if ctx.header("x-client").is_none() {
        return web_api.Response.new(.Text("Missing x-client"), web_api.ResponseInit { status: 400 }) ?? web_api.Response.error()
    }
    next.call(move ctx)
}
```
