// Test tooling only. Production builds resolve package.lock directly with Blood.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const origin = "https://github.com/tobiasfoerg/bloods.git"
const env = { ...process.env, BLOOD_DB: undefined, BLOOD_OFFLINE: "1" }
const blood = (args, cwd = ".") => execFileSync("blood", args, { cwd, env, encoding: "utf8" })

function info(name) {
  const pkg = JSON.parse(blood(["pkg", "info", "--json", name]))
  assert.equal(pkg.source.kind, "git")
  assert.equal(pkg.source.url, origin)
  assert.equal(pkg.source.path, `pkg/${name}`)
  assert.match(pkg.source.commit, /^[a-f0-9]{40}$/)
  assert.equal(pkg.source.rev, pkg.source.commit)
  assert.deepEqual(pkg.caps, [])
  assert.equal(pkg.allow_ffi, false)
  assert.equal(pkg.cached, true, "Run blood pkg fetch first")
  return pkg
}

const web = info("web_sys")
const router = info("router")
assert.equal(web.source.commit, router.source.commit)
assert.deepEqual(web.deps, [])
assert.deepEqual(router.deps, ["web_sys"])
export const webPath = web.cache_path
export function dependency(name) {
  return `Dep { name: "${name}", source: .Git { url: "${origin}", rev: "${web.source.commit}", path: "pkg/${name}" }, caps: [] }`
}

if (import.meta.main) {
  const mode = process.argv[2]
  if (mode === "path") console.log(webPath)
  else {
    assert.equal(mode, "test")
    const lock = readFileSync("package.lock")
    blood(["pkg", "fetch", "--offline"])
    blood(["check", "--frozen"])
    assert.deepEqual(readFileSync("package.lock"), lock)
    // Blood does not discover dependency tests as workspace tests. Give the
    // unmodified packages a disposable workspace for their own native suites.
    const cwd = mkdtempSync(join(tmpdir(), "bloods-native-"))
    try {
      const pin = readFileSync("workspace.blood", "utf8").match(/toolchain:\s*"([\d.]+)"/)[1]
      writeFileSync(
        join(cwd, "workspace.blood"),
        `Workspace { toolchain: "${pin}", members: ["web_sys", "router"] }\n`,
      )
      for (const pkg of [web, router])
        cpSync(pkg.cache_path, join(cwd, pkg.name), { recursive: true })
      for (const pkg of [web, router]) {
        console.log(pkg.name, pkg.source.commit, pkg.source.hash)
        for (const flags of [[], ["--release"]]) {
          execFileSync("blood", ["test", pkg.name, "--engine", "native", "--offline", ...flags], {
            cwd,
            env,
            stdio: "inherit",
          })
        }
      }
    } finally {
      rmSync(cwd, { force: true, recursive: true })
    }
  }
}
