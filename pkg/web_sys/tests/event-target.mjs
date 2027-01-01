// Compare the native Node EventTarget with a Blood handler in local Wrangler.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setImmediate, setTimeout as wait } from "node:timers/promises"

async function reference() {
  const calls = []
  const target = new EventTarget()
  const event = new Event("x", { cancelable: true })
  const error = new Error("raised")
  const report = (reason) => {
    assert.equal(reason, error)
    calls.push(reason.message)
  }
  target.addEventListener(
    "x",
    () => {
      calls.push("outer")
      assert.throws(() => target.dispatchEvent(event), { code: "ERR_EVENT_RECURSION" })
      calls.push("busy")
      if (target.dispatchEvent(new Event("x"))) calls.push("accepted")
      throw error
    },
    { once: true },
  )
  function stop(e) {
    calls.push("stop")
    e.stopPropagation()
    e.preventDefault()
  }
  target.addEventListener("x", stop)
  target.addEventListener("x", stop)
  target.addEventListener("x", (e) => {
    calls.push("immediate")
    e.stopImmediatePropagation()
  })
  target.addEventListener("x", () => calls.push("last"))
  // Node reports thrown listener errors on the next tick.
  process.once("uncaughtException", report)
  try {
    if (!target.dispatchEvent(event) && event.defaultPrevented) calls.push("canceled")
    await setImmediate()
  } finally {
    process.off("uncaughtException", report)
  }
  assert.deepEqual(calls, [
    "outer",
    "busy",
    "stop",
    "immediate",
    "accepted",
    "stop",
    "immediate",
    "canceled",
    "raised",
  ])
  return calls
}

const expected = await reference()
const port = Number(process.env.EVENT_TARGET_PORT ?? 26318)
assert(Number.isInteger(port) && port > 0 && port < 65535)
const origin = `http://127.0.0.1:${port}`
const root = mkdtempSync(join(tmpdir(), "blood-event-target-"))
const app = join(root, "examples/basic")
let child
function stop(signal) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    if (error.code !== "ESRCH") throw error
  }
}
process.on("exit", () => stop("SIGKILL"))
process.on("SIGINT", () => process.exit(130))
process.on("SIGTERM", () => process.exit(143))
try {
  for (const path of [
    "workspace.blood",
    "worker",
    "worker_build",
    "pkg/router",
    "pkg/web_sys/package.blood",
    "pkg/web_sys/src",
    "examples/basic/package.blood",
  ]) {
    cpSync(path, join(root, path), { recursive: true })
  }
  cpSync("pkg/web_sys/fixtures/event_target.blood.in", join(app, "src/main.blood"))
  execFileSync("blood", ["run", "worker_build", "--", "app.fetch"], { cwd: app, stdio: "inherit" })
  writeFileSync(
    join(app, "wrangler.json"),
    JSON.stringify({
      name: "event-target-test",
      main: "build/entrypoint.mjs",
      compatibility_date: "2026-12-17",
    }),
  )
  child = spawn(
    resolve("examples/basic/node_modules/.bin/wrangler"),
    [
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(port + 1),
    ],
    {
      cwd: app,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: root,
        CI: "1",
        NO_COLOR: "1",
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_CHECK_FOR_UPDATES: "false",
        WRANGLER_WRITE_LOGS: "false",
      },
    },
  )
  let logs = ""
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      logs += chunk
    })
  const end = Date.now() + 30000
  while (!logs.includes(`Ready on ${origin}`)) {
    assert(child.exitCode === null && Date.now() < end, logs)
    await wait(50)
  }
  const response = await fetch(origin, { signal: AbortSignal.timeout(10000) })
  assert.equal(response.status, 200, logs)
  assert.deepEqual(await response.json(), expected)
  console.log("EventTarget: Blood in Wrangler matched native JavaScript", expected)
} finally {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit")
    stop("SIGTERM")
    const timer = setTimeout(() => stop("SIGKILL"), 3000)
    try {
      await exited
    } finally {
      clearTimeout(timer)
    }
  }
  rmSync(root, { force: true, recursive: true })
}
