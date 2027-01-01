import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { strict as assert } from "node:assert"
import { affected } from "./scope.mjs"

const { BENCH_BASE: base, BENCH_HEAD: head, GITHUB_OUTPUT, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, PR } = process.env
const identity = { base, head, run: Number(GITHUB_RUN_ID), attempt: Number(GITHUB_RUN_ATTEMPT), pr: Number(PR) }
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 << 20 })
assert.equal(git("rev-parse", "HEAD").trim(), base)
const save = data => writeFileSync("benchmark.json", JSON.stringify({ ...identity, ...data }))

if (process.argv[2] === "plan") {
  const paths = git("diff", "--no-renames", "--name-only", "-z", `${base}...${head}`).split("\0").filter(Boolean)
  const selected = affected(paths)
  if (!selected.length) save({ status: "skipped" })
  else if (git("ls-tree", "-r", "-z", head).split("\0").some(entry => /^(120000|160000) /.test(entry))) {
    save({ status: "unsupported" })
  } else {
    appendFileSync(GITHUB_OUTPUT, `cases=${selected.join(",")}\n`)
  }
} else {
  const dirs = readdirSync("bench/out").filter(name => name.startsWith("pr-"))
  assert.equal(dirs.length, 1)
  const read = file => readFileSync(`bench/out/${dirs[0]}/${file}`, "utf8").trim()
  const versions = JSON.parse(read("versions.json"))
  assert.equal(versions.baseCommit, base)
  assert.equal(versions.head, head)
  assert.deepEqual(versions.selected, process.env.BENCH_CASES.split(","))
  const rows = read("summary.jsonl").split("\n").map(line => {
    const { id, primary } = JSON.parse(line)
    assert.equal(primary.metric, "metric.rps")
    assert.equal(primary.relative, true)
    const { base, head, estimate, lo, hi, n, decided } = primary
    return { id, base, head, estimate, lo, hi, n, decided }
  })
  save({ status: "ok", aligned: versions.blood.pins.aligned || versions.base.pins.aligned, rows })
}
