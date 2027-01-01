// From the repository root: node pkg/web_sys/tests/background-cache.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const root = mkdtempSync(join(tmpdir(), "blood-background-"))
const app = join(root, "examples/background")
const { caches, scheduler } = globalThis
const info = console.info
try {
  for (const path of ["workspace.blood", "worker", "worker_build", "pkg/tracing", "pkg/router", "pkg/web_sys/package.blood", "pkg/web_sys/src"]) {
    cpSync(path, join(root, path), { recursive: true })
  }
  mkdirSync(join(app, "src"), { recursive: true })
  cpSync("pkg/web_sys/fixtures/background_cache.blood.in", join(app, "src/main.blood"))
  writeFileSync(join(app, "package.blood"), `Package {
    name: "background_cache"
    deps: [Dep { name: "worker", caps: [] }]
    caps: []
    src: "src"
}`)
  execFileSync("blood", ["run", "worker_build", "--", "background_cache.fetch"], { cwd: app, stdio: "inherit" })
  const entry = join(app, "build/test.mjs")
  const js = readFileSync(join(app, "build/entrypoint.mjs"), "utf8")
  writeFileSync(entry, js.replace('import module from "./worker.wasm";', `
    import { readFileSync } from "node:fs"
    const module = new WebAssembly.Module(readFileSync(new URL("./worker.wasm", import.meta.url)))
  `))
  const worker = (await import(pathToFileURL(entry))).default
  const pending = []
  const call = (path, context) => worker.fetch(new Request(`https://test.invalid/${path}`), {}, {
    ...context,
    waitUntil(task) { pending.push(task) },
  })

  // Keep the callbacks pending while another invocation reuses the Wasm memory.
  const gate = Promise.withResolvers()
  globalThis.scheduler = { wait: () => gate.promise }
  const messages = []
  console.info = message => messages.push(message)
  const expected = []
  for (const [path, letter] of [["first", "x"], ["second", "y"]]) {
    const response = await call(path)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), "done")
    expected.push(letter, ...Array.from({ length: 15 }, (_, i) => JSON.stringify(`/${path}:${i + 1}`)))
    assert.equal(pending.length, expected.length)
  }
  assert.deepEqual(messages, [])
  gate.resolve()
  await Promise.all(pending.splice(0))
  assert.deepEqual(messages.sort(), expected.sort())
  console.info = info

  const stored = new Map()
  globalThis.caches = {
    async open(name) {
      assert.equal(name, "background-test")
      return {
        async put(key, response) { stored.set(key.url, await response.arrayBuffer()) },
        async match(key) {
          if (stored.has(key.url)) return new Response(stored.get(key.url))
        },
      }
    },
  }
  assert.equal((await call("buffered")).status, 404)
  // Both invocations suspend on the same cache key with different metadata.
  const contexts = [{ props: '"α\n'.repeat(256), version: "one" }, { props: "β", version: null }]
  await Promise.all(contexts.map(async context => {
    const response = await call("identity", context)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), context)
  }))
  const bytes = Buffer.alloc(1048576, 120)
  for (const path of ["store", "buffered", "stream"]) {
    const response = await call(path)
    assert.equal(response.status, 200, path)
    assert.ok(bytes.equals(Buffer.from(await response.arrayBuffer())), path)
    await Promise.all(pending.splice(0))
  }
  console.log("Background task limits, payload ownership and cache round trips passed")
} finally {
  console.info = info
  globalThis.caches = caches
  globalThis.scheduler = scheduler
  rmSync(root, { recursive: true, force: true })
}
