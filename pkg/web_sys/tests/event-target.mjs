// Only this package, Blood and Node are needed. Compare the ordered trace,
// including Node's separate listener error report.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setImmediate } from "node:timers/promises"

export const fixture = readFileSync(
  new URL("../fixtures/event_target.blood.in", import.meta.url),
  "utf8",
)

export async function reference() {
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

if (import.meta.main) {
  const expected = await reference()
  const cwd = mkdtempSync(join(tmpdir(), "blood-event-native-"))
  try {
    for (const name of ["package.blood", "src"]) {
      cpSync(new URL(`../${name}`, import.meta.url), join(cwd, name), { recursive: true })
    }
    writeFileSync(
      join(cwd, "src/event_comparison_tests.blood"),
      `namespace web_api
${fixture}
test "native JavaScript event trace" {
    let expected: Vec<str> = ${JSON.stringify(expected)}
    assert event_trace()? == expected
}
`,
    )
    for (const args of [[], ["--release"]]) {
      execFileSync(
        "blood",
        ["test", "--offline", "--engine", "native", "-k", "native JavaScript event trace", ...args],
        { cwd, stdio: "inherit" },
      )
    }
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
}
