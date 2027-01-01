// node pkg/web_sys/tests/fetchers.mjs — real Wasm, controlled host failures.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const root = mkdtempSync(join(tmpdir(), "blood-fetchers-"))
const app = join(root, "examples/dispatch")
const original = globalThis.fetch
try {
  for (const path of ["workspace.blood", "worker", "worker_build", "pkg/router", "pkg/web_sys/package.blood", "pkg/web_sys/src"]) {
    cpSync(path, join(root, path), { recursive: true })
  }
  mkdirSync(join(app, "src"), { recursive: true })
  cpSync("pkg/web_sys/fixtures/fetchers.blood.in", join(app, "src/main.blood"))
  writeFileSync(join(app, "package.blood"), `Package {
    name: "dispatch_test"
    deps: [Dep { name: "worker", caps: [] }, Dep { name: "web_api", caps: [] }]
    caps: []
    src: "src"
}`)
  writeFileSync(join(app, "wrangler.json"), JSON.stringify({
    services: [{ binding: "API", service: "test" }], assets: { directory: "./public", binding: "FILES" },
  }))
  for (const args of [["types"], ["dispatch_test.fetch", "--typed"]]) {
    execFileSync("blood", ["run", "worker_build", "--", ...args], { cwd: app, stdio: "inherit" })
  }
  const entry = join(app, "build/test.mjs")
  const js = readFileSync(join(app, "build/entrypoint.mjs"), "utf8")
  writeFileSync(entry, js.replace('import module from "./worker.wasm";', `
    import { readFileSync } from "node:fs"
    const module = new WebAssembly.Module(readFileSync(new URL("./worker.wasm", import.meta.url)))
  `))
  const worker = (await import(pathToFileURL(entry))).default
  const call = (path, env, init) => worker.fetch(new Request(`https://test.invalid/${path}`, init), env, { waitUntil() {} })
  const text = async (path, env, init) => (await call(path, env, init)).text()
  const calls = []
  globalThis.fetch = () => { calls.push("global"); return new Response("public") }
  const api = { fetch() { calls.push("service"); return new Response("private") } }
  const env = { API: api, FILES: { fetch() { calls.push("assets"); return new Response("file") } }, OTHER: api }
  const guarded = {
    get API() { calls.push("lookup API"); return api },
    get FILES() { calls.push("lookup FILES"); return env.FILES },
  }
  for (const target of ["global", "assets", "service", "clone"]) {
    assert.equal(await text(`integrity/${target}`, guarded), "integrity")
  }
  assert.equal(await text("space/service", guarded, { method: "POST", body: "payload" }), "integrity")
  assert.deepEqual(calls, [])
  assert.equal(await text("empty/global", env), "public")
  assert.equal(await text("empty/assets", env), "file")
  assert.equal(await text("empty/service", env), "private")
  assert.deepEqual(calls, ["global", "assets", "service"])
  calls.length = 0
  for (const bad of [{}, Object.create(env), { API: {} }, { API: "text" }]) {
    assert.equal(await text("service", bad), "invalid")
  }
  assert.equal(await text("wrong", env), "invalid")
  assert.equal(await text("undeclared", env), "invalid")
  assert.equal(await text("abort", env), "aborted")
  assert.deepEqual(calls, [])
  assert.equal(await text("global", env), "public")
  assert.equal(await text("assets", env), "file")
  assert.equal(await text("service", env), "private")
  assert.deepEqual(calls, ["global", "assets", "service"])
  const response = await call("post", { API: { async fetch(req) {
    return new Response(await req.text(), { status: 409, headers: { "x-method": req.method } })
  } } }, { method: "POST", body: "payload" })
  assert.equal(response.status, 409)
  assert.equal(response.headers.get("x-method"), "POST")
  assert.equal(await response.text(), "payload")
  assert.equal(await text("error", { API: { async fetch() { throw Error("private diagnostic") } } }), "HTTP request failed")
  assert.equal(await text("timeout", { API: { fetch(req) {
    return new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason)))
  } } }), "timeout")
  let cancelled = 0
  const source = { API: { fetch: () => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(4194305)) },
    cancel() { cancelled++ },
  })) } }
  assert.equal(await text("large", source), "limit")
  await (await call("stream", source)).body.cancel()
  assert.equal(cancelled, 2)
  calls.length = 0
  assert.equal(await text("budget", env), "limit")
  assert.deepEqual(calls, ["service", ...Array(15).fill("assets")])
  await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const local = { API: { async fetch() { return new Response(String(i)) } } }
    assert.equal(await text("service", local), String(i))
  }))
  console.log("Fetch binding isolation, errors, deadline, cancellation and limits passed")
} finally {
  globalThis.fetch = original
  rmSync(root, { recursive: true, force: true })
}
