import { appendFileSync } from "node:fs"
import { sample } from "./workload.mjs"

// Each Strobe command is a fresh client. Servers stay up across blocks.
const [name, port, id, mode] = process.argv.slice(2)
const metrics = await sample(Number(port), id, mode === "check").catch(error => {
  appendFileSync(process.env.BENCH_RAW, JSON.stringify({ name, id, errors: 1, failure: error.message }) + "\n")
  throw error
})
appendFileSync(process.env.BENCH_RAW, JSON.stringify({ name, id, ...metrics }) + "\n")
for (const [key, value] of Object.entries(metrics)) {
  const direction = key === "rps" || key === "correct" ? "higher" : "lower"
  console.log(`strobe:metric ${key}=${value} ${direction}`)
}
