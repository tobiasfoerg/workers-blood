# Local D1 example

A small Worker that exercises a local-only D1 binding named `DB`. It takes
the database from `env.DB()`, returns `.D1(operation, state)` steps for
prepared statements and batches, and handles `.D1(.Success(response))` and
`.D1(.Error(error))` in `fetch_resume`.

The binding uses `remote: false` with an intentionally invalid placeholder
database ID, so it cannot target a real Cloudflare database. No Cloudflare
account, real database ID or secrets are needed. Use disposable data:
Wrangler logs request URLs, and native D1 spans can include SQL text and
bookmarks. See [D1 limits and tracing](../../worker/D1.md).

## Run

From the workspace root with the pinned tools installed:

```sh
pnpm install
vp run d1#dev --port 18935 --inspector-port 18936
```

Wrangler runs only on loopback at `http://127.0.0.1:18935`. Its build command
runs:

```sh
blood run worker_build -- d1_demo.fetch --tracing --typed
```

Wrangler persists local D1 state under `examples/d1/.wrangler/state`; stop
Wrangler and remove that directory to start fresh. The batch and session
routes use fixed names, so a fresh database is the easiest way to rerun them.

In another terminal:

```sh
BASE=http://127.0.0.1:18935
```

## Routes

| Route | Methods | D1 operation |
|---|---|---|
| `/d1/init` | `POST` | Idempotently creates the `demo_items` table and quantity index in one batch using `CREATE TABLE/INDEX IF NOT EXISTS`. |
| `/d1/items` | `POST`, `PUT` | Inserts one item from JSON `{name, qty, score, note, payload}` using one fixed prepared `INSERT` with typed bound parameters. |
| `/d1/items` | `GET` | Reads up to 100 typed rows ordered by `id`. |
| `/d1/item` | `GET` | Reads one row by the bound text parameter `name` (default `alpha`). Missing rows return `404`. |
| `/d1/raw` | `GET` | Runs `raw_with_column_names` with duplicate column alias `item` and returns the positional `raw` columns and rows. |
| `/d1/first` | `GET` | Runs native `first_column("name")` and returns the selected `first` value without materializing the result set. |
| `/d1/index` | `POST` | Runs a database `exec` creating the quantity index idempotently and returns its `exec` count and duration. |
| `/d1/batch` | `POST` | Runs one atomic batch of two prepared inserts (`batch-a`, `batch-b`). |
| `/d1/rollback` | `POST` | Runs a batch that inserts `rollback-temp` and then duplicates it. The unique constraint returns `409` and rolls the first insert back. |
| `/d1/session` | `POST`, `PUT` | Upserts `session-demo` in a session anchored at `first-primary` and returns its bookmark. |
| `/d1/session?bookmark=...` | `GET` | Reads `session-demo` in a new session anchored at that bookmark and returns the row plus the updated bookmark. |

Standard `.all()`, `.run()` and `.batch()` routes return:

```json
{
  "items": [],
  "metadata": [
    {
      "duration": 0.1,
      "size_after": 12288,
      "rows_read": 0,
      "rows_written": 1,
      "last_row_id": 1,
      "changed_db": true,
      "changes": 1,
      "served_by": null,
      "served_by_region": null,
      "served_by_colo": null,
      "served_by_primary": null,
      "timings": null,
      "total_attempts": null
    }
  ],
  "bookmark": null
}
```

`items` contains decoded rows from `D1Row` getters: `id` and `qty` are
integers, `name` and `note` are text or `null`, `score` is a number or `null`,
and `payload` is an array of byte values or `null`. For example,
`[0,255,16,65,66]` is returned as the same five bytes. `metadata` has one
native D1 metadata object per statement, and `bookmark` is the opaque session
token when a session was used.

The raw, first and exec routes return the full `D1Response` fields instead of
the summarized item list: `raw` has `columns` and positional `rows` (duplicate
names stay separate), `first` has the optional selected `value` or `row`, and
`exec` has `count` and `duration`. The other response fields stay empty.

Writes and schema changes also return an empty `items` array. Invalid JSON,
URLs, names and SQL errors return `400`; missing rows and routes return `404`;
wrong methods return `405`; constraint errors return `409`; oversized request
inputs return `413`; a completed query whose rows are too large or unsafe
returns `500` JSON with `{executed: true, results_available: false, partial}`
where `partial` carries safe metadata and any session bookmark; an unknown
outcome or a missing selected column returns `500`; unavailable or
misconfigured bindings return `500` or `503`. Do not retry `ResultUnavailable`,
`OutcomeUnknown` or `MissingColumn` automatically. Every request value is
passed to SQL as a typed parameter; SQL text is fixed in the Worker source.

## Try it

Initialize the local schema. Running it twice is idempotent:

```sh
curl -i -X POST "$BASE/d1/init"
curl -i -X POST "$BASE/d1/init"
```

Insert typed rows: one with SQL `NULL` score, note and BLOB, and one with a
real score, text note and five-byte BLOB:

```sh
curl -i -X POST --data \
  '{"name":"alpha","qty":3,"score":null,"note":null,"payload":null}' \
  "$BASE/d1/items"
curl -i -X POST --data \
  '{"name":"blob-demo","qty":7,"score":1.5,"note":"has blob","payload":[0,255,16,65,66]}' \
  "$BASE/d1/items"
```

Read the typed rows and their metadata, then query the positional raw and
native first-column views:

```sh
curl -i "$BASE/d1/items"
curl -i "$BASE/d1/raw"
curl -i "$BASE/d1/first"
```

Run database-level `exec` for the idempotent index statement and inspect its
statement count and duration:

```sh
curl -i -X POST "$BASE/d1/index"
```

Read one row through the bound text parameter, then try an injection-shaped
name. The second request returns `404` rather than all rows because the SQL
text is fixed and the value is bound separately:

```sh
curl -i "$BASE/d1/item?name=alpha"
curl -i -G "$BASE/d1/item" --data-urlencode "name=x' OR 1=1 --"
```

Run a successful two-statement batch and inspect its per-statement metadata:

```sh
curl -i -X POST "$BASE/d1/batch"
```

Trigger a duplicate constraint inside a batch. The request returns `409`
with `Constraint failed; batch rolled back`; the first insert must not be
present:

```sh
curl -i -X POST "$BASE/d1/rollback"
curl -i "$BASE/d1/item?name=rollback-temp"
```

Write through a `first-primary` session and capture the returned bookmark
with `jq`, then read through a new session anchored at that bookmark:

```sh
BOOKMARK=$(curl -fsS -X POST "$BASE/d1/session" | jq -er .bookmark)
curl -i -G "$BASE/d1/session" --data-urlencode "bookmark=$BOOKMARK"
```

The local run returned a `bookmark` on both requests. Only use disposable
values: request URLs and native traces can include bookmarks, and native
spans include SQL text. See [D1 limits and tracing](../../worker/D1.md).
When forwarding the consistency guarantee, copy the updated token from
each response into the next request. Local execution does not verify
replica behavior.

The Worker implementation is [src/main.blood](src/main.blood).
