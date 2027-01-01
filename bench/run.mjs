import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { appendFileSync, cpSync, mkdtempSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { bloodToolchain, build, command, populate, runtimeEnv, wrangler } from "./build.mjs"
import { cases, read, sample, verify } from "./workload.mjs"

const mode = process.argv[2]
const check = mode === "check"
const pr = mode === "pr"
const pairs = Number(process.env.BENCH_PAIRS ?? 8)
const selected = [...new Set(process.env.BENCH_CASES?.split(",") ?? (check ? ["get-64-c8"] : cases.keys()))]
if (!Number.isInteger(pairs) || pairs < 2 || selected.some(id => !cases.has(id))) {
  throw new Error(`Expected BENCH_PAIRS >= 2 and BENCH_CASES from ${[...cases.keys()]}`)
}
const base = pr ? command("git", ["rev-parse", "--verify", "--end-of-options", `${process.env.BENCH_BASE || "origin/main"}^{commit}`]) : null
// CI keeps the driver, fixture and dependencies at the base revision.
const revision = pr && process.env.BENCH_HEAD
  ? command("git", ["rev-parse", "--verify", "--end-of-options", `${process.env.BENCH_HEAD}^{commit}`])
  : null
const names = pr ? ["blood", "base"] : ["blood", "rust", "ts"]
const strobe = resolve("node_modules/.bin/strobe")
const require = createRequire(import.meta.resolve("../examples/kv/node_modules/wrangler/package.json"))
const versions = {
  mode, baseCommit: base, head: revision ?? command("git", ["rev-parse", "HEAD"]), status: command("git", ["status", "--short"]),
  node: process.version, strobe: command(strobe, ["--version"]), wrangler: require("./package.json").version,
  workerd: require("workerd/package.json").version, selected, pairs: check ? null : pairs,
}
mkdirSync("bench/out", { recursive: true })
const output = mkdtempSync(resolve("bench/out", `${mode}-${Date.now()}-`))
console.log(`Results: ${output}`)
const root = mkdtempSync(join(tmpdir(), "workers-bench-"))
const servers = []
function stop() {
  for (const { child } of servers) {
    try { process.kill(-child.pid, "SIGTERM") } catch (e) { if (e.code !== "ESRCH") throw e }
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
process.on("SIGINT", () => process.exit(130))
process.on("SIGTERM", () => process.exit(143))
process.on("exit", stop)

async function start(name, dir) {
  const port = Number(process.env.BENCH_PORT ?? 19700) + servers.length * 2
  for (const candidate of [port, port + 1]) {
    await new Promise((ok, fail) => {
      const probe = createServer().on("error", fail)
      probe.listen(candidate, "127.0.0.1", () => probe.close(ok))
    })
  }
  const db = join(root, `db-${name}`)
  cpSync(join(root, "seed"), db, { recursive: true })
  const fd = openSync(join(output, `${name}.log`), "w")
  const child = spawn(wrangler, ["dev", "--local", "--config", "bench.json", "--ip", "127.0.0.1",
    "--port", String(port), "--inspector-port", String(port + 1), "--persist-to", db, "--log-level", "error"],
    { cwd: dir, detached: true, env: runtimeEnv, stdio: ["ignore", fd, fd] })
  closeSync(fd)
  child.unref()
  servers.push({ name, child, port })
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    await wait(125)
    try {
      await read(port, "/get/missing", undefined, Buffer.alloc(0), 404)
      return
    } catch (e) { if (e.code !== "ECONNREFUSED") throw e }
  }
  throw new Error(`Cannot start ${name}; see ${output}/${name}.log`)
}

function compare(id, control, head) {
  const client = s => `node bench/client.mjs ${s.name} ${s.port} ${id} ${mode}`
  const label = `${control.name}-${id}`
  const raw = command(strobe, ["run", "--base", client(control), "--head", client(head),
    "--primary", "metric.rps", "--metrics", "metric.p50_ms,metric.p95_ms,metric.errors,metric.correct",
    "--power", "keep", "--reserve-cpus", "off", "--json",
    ...(check ? ["--check"] : ["--pairs", String(pairs), "--runs", "1"])], {
    env: { ...runtimeEnv, BENCH_RAW: join(output, `${label}.jsonl`) },
    stdio: ["ignore", "pipe", "inherit"], maxBuffer: 32 << 20,
  })
  writeFileSync(join(output, `${label}.json`), raw)
  const samples = readFileSync(join(output, `${label}.jsonl`), "utf8").trim().split("\n").map(line => JSON.parse(line))
  if (samples.some(s => s.errors || !s.correct) || ![control, head].every(s => samples.some(row => row.name === s.name))) {
    throw new Error(`Missing or invalid responses: ${label}`)
  }
  const report = JSON.parse(raw)
  if (check) {
    if (!report.passed) throw new Error(`Failed Strobe check: ${label}`)
    return
  }
  const { primary, secondaries } = report.series[0]
  if (primary?.metric !== "metric.rps" || !primary.n) throw new Error(`No throughput pairs: ${label}`)
  const row = { id, base: control.name, head: head.name, primary, secondaries }
  appendFileSync(join(output, "summary.jsonl"), JSON.stringify(row) + "\n")
  console.log(`${label}: ${primary.base.toFixed(1)} → ${primary.head.toFixed(1)} correct/s (${primary.verdict})`)
}

// Wrangler also starts a proxy. Only attribute RSS to the workerd holding this private KV database.
async function memory({ name, port, child }) {
  const id = "get-2097152-c8"
  let pid
  try {
    const processes = command("ps", ["-axo", "pid=,pgid=,comm="]).split("\n")
    const matches = processes.map(line => line.trim().split(/\s+/)).filter(([, group, exe]) =>
      Number(group) === child.pid && exe.endsWith("workerd")).filter(([p]) =>
      command("lsof", ["-nP", "-p", p, "-Fn"]).split("\n").some(line =>
        line.includes(`/db-${name}/v3/kv/`) && line.endsWith(".sqlite")))
    if (matches.length !== 1) throw new Error("ambiguous workerd PID")
    pid = matches[0][0]
  } catch (error) {
    console.warn(`${name}: RSS unavailable: ${error.message}`)
    return { name, unavailable: true }
  }
  const rss = () => Number(command("ps", ["-p", pid, "-o", "rss="]))
  const before = rss()
  let peak = before
  const timer = setInterval(() => { peak = Math.max(peak, rss()) }, 20)
  try { await sample(port, id) } finally { clearInterval(timer) }
  peak = Math.max(peak, rss())
  await wait(2000)
  return { name, id, pid, before, peak, retained: rss() }
}

const builds = {}
const toolchain = bloodToolchain()
for (const name of names) builds[name] = build(root, name, name === "base" ? base : revision, toolchain)
versions.seed = populate(root, builds.blood.dir)
for (const name of names) {
  const { dir, ...info } = builds[name]
  versions[name] = info
  await start(name, dir)
}
writeFileSync(join(output, "versions.json"), JSON.stringify(versions, null, 2))
for (const server of servers) {
  await verify(server)
  console.log(`${server.name}: verified all routes and limits`)
}
const [head, ...controls] = servers
for (const id of selected) {
  for (const control of controls) compare(id, control, head)
  controls.reverse()
}
if (!check) {
  for (const server of servers) {
    const result = await memory(server)
    appendFileSync(join(output, "rss-kib.jsonl"), JSON.stringify(result) + "\n")
  }
}
