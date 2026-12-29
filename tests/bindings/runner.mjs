import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { run as kv } from "./kv.mjs";

const suites = { kv };
const [state, cli] = process.argv.slice(2);
const cwd = join(state, "tests/bindings");
const token = randomUUID();
const pkg = JSON.parse(readFileSync(join(dirname(cli), "../package.json")));
if (pkg.version !== "4.73.0") throw new Error(`Unexpected Wrangler ${pkg.version}`);
const installed = createRequire(realpathSync(cli));
for (const [name, expected] of [["workerd", "1.20260312.1"], ["miniflare", "4.20260312.0"]]) {
  const { version } = installed(`${name}/package.json`);
  if (version !== expected) throw new Error(`Unexpected ${name} ${version}; review the KV ledger`);
}
const local = (store) => ["--local", "--persist-to", join(state, store)];
const command = (store, ...args) => execFileSync(process.execPath, [cli, ...args, ...local(store)], {
  cwd, timeout: 20000, maxBuffer: 1024 * 1024,
});

let server;
function terminate() {
  if (!server?.pid) return;
  try { process.kill(-server.pid, "SIGTERM"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { terminate(); process.exit(1); });
}

async function serve(store, suite, fn) {
  if (server) throw new Error("Overlapping local servers");
  server = spawn(process.execPath, [cli, "dev", ...local(store),
    "--ip", "127.0.0.1", "--port", "8797", "--inspector-ip", "127.0.0.1",
    "--inspector-port", "0", "--no-show-interactive-dev-session", "--var", `LOCAL_RUN:${token}`],
    { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(server, "close");
  const base = "http://127.0.0.1:8797";
  try {
    await new Promise((resolve, reject) => {
      let output = "";
      const deadline = setTimeout(() => reject(new Error(`Wrangler startup timeout: ${output}`)), 20000);
      function receive(chunk) {
        output = (output + chunk).slice(-4096);
        if (output.includes(`Ready on ${base}`)) {
          clearTimeout(deadline);
          resolve();
        }
      }
      server.stdout.on("data", receive);
      server.stderr.on("data", receive);
      closed.then(() => {
        clearTimeout(deadline);
        reject(new Error(`Wrangler stopped: ${output}`));
      });
    });
    await fn(async (name, cursor) => {
      const url = new URL(`/${suite}/${name}`, base);
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await fetch(url, {
        method: "POST", headers: { "x-local-run": token, accept: "text/plain" }, redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      const body = await response.text();
      if (response.status !== 200) throw new Error(`${suite}/${name}: ${response.status} ${body.slice(0, 500)}`);
      return body;
    });
  } finally {
    terminate();
    await closed;
    server = undefined;
  }
}

for (const [suite, run] of Object.entries(suites)) {
  await run({ state, token, command, serve: (store, fn) => serve(store, suite, fn) });
  console.log(`${suite}: passed`);
}
